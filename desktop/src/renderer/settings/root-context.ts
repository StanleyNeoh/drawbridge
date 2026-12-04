import { nodeDefinitions, type NodeKind, type RootSourceContext } from "../../shared/nodes";
import { chatTitle, type ForestSession } from "../chat/conversation";
import { element, iconButton } from "../workbench/elements";

type Root = { kind: NodeKind; id: string; title: string; scope?: RootSourceContext };
type Host = Pick<Window["drawbridge"], "pdfPageCount" | "setPdfSourceContext" | "researchSettings">;

function roots(session: ForestSession): Root[] {
  const fileTrees = new Map(session.forest.trees.flatMap(tree => tree.root.kind === "chat" ? [] : [[tree.root.resourceId, tree] as const]));
  const chats = new Map(session.chats.map(chat => [chat.id, chat]));
  return [
    ...session.forest.resources.filter(file => !file.deleted).map(file => ({
      id: file.resourceId, kind: file.kind, title: file.relativePath, scope: fileTrees.get(file.resourceId)?.overrides.sourceContext,
    })),
    ...session.forest.trees.flatMap(tree => {
      if (tree.root.kind !== "chat") return [];
      const chat = chats.get(tree.root.chatId);
      return [{ id: tree.id, kind: tree.root.kind, title: chat ? chatTitle(chat) : tree.title, scope: tree.overrides.sourceContext }];
    }),
  ];
}

function field(label: string, input: HTMLElement) {
  const wrapper = element("div", "root-source-field");
  const caption = element("label", undefined, label);
  input.id = "root-source-" + crypto.randomUUID();
  caption.htmlFor = input.id;
  wrapper.append(caption, input);
  return wrapper;
}

export function mountRootContextSettings(area: HTMLElement, kind: Exclude<NodeKind, "markdown">, host: Host) {
  const select = element("select");
  const details = element("div", "root-source-details");
  const status = element("output");
  status.setAttribute("role", "status");
  area.classList.add("root-source-settings");
  area.append(element("h4", undefined, "Root overrides"), field("Root node", select), details, status);
  let sessionId: string | undefined;
  let entries: Root[] = [];
  let generation = 0;
  let defaults: ForestSession["forest"]["settings"];

  function display() {
    const root = entries.find(item => item.id === select.value);
    const session = sessionId;
    const request = ++generation;
    details.replaceChildren();
    status.value = "";
    if (!root || !session) return;
    const scope = element("select");
    const type = nodeDefinitions[root.kind].sourceContext;
    const effective = type.resolve(root.scope, defaults);
    details.append(field("Scope", scope));
    if (effective.kind === "markdown") {
      scope.add(new Option(type.label, "whole-file"));
      scope.disabled = true;
      return;
    }
    const save = iconButton("Save root scope", "save", () => form.requestSubmit());
    const form = element("form", "root-source-form");
    form.append(save);
    details.append(form);
    function onSave(update: () => Promise<void>) {
      form.addEventListener("submit", async event => {
        event.preventDefault();
        save.disabled = true;
        status.value = "";
        try {
          await update();
          if (request === generation) status.value = "Root scope saved.";
        } catch (error) {
          if (request === generation) status.value = error instanceof Error ? error.message : String(error);
        } finally { save.disabled = false; }
      });
    }
    if (effective.kind === "chat") {
      scope.add(new Option("Use forest default", "default"));
      scope.add(new Option("Selected chat bubble", "selected-message"));
      scope.add(new Option("Full conversation history", "full-history"));
      scope.value = root.scope ? effective.mode : "default";
      onSave(async () => {
        const mode = scope.value === "selected-message" ? "selected-message" : "full-history";
        const sourceContext = scope.value === "default" ? undefined : { kind: "chat", mode } as const;
        await host.researchSettings(session, root.id, { sourceContext });
        root.scope = sourceContext;
      });
      return;
    }
    scope.add(new Option("Use forest default", "page-window"));
    scope.add(new Option(type.label, "range"));
    const explicit = "from" in effective;
    scope.value = explicit ? "range" : "page-window";
    const range = element("fieldset", "root-page-range");
    range.append(element("legend", undefined, "Inclusive PDF pages"));
    const start = element("input");
    const end = element("input");
    for (const input of [start, end]) { input.type = "number"; input.min = "1"; input.required = true; }
    start.value = String(explicit ? effective.from : 1);
    if (explicit) end.value = String(effective.to);
    range.append(field("Start page", start), field("End page", end));
    form.prepend(range);
    let count: number | undefined;
    function showRange() {
      range.hidden = range.disabled = scope.value !== "range";
      save.disabled = !range.hidden && count === undefined;
    }
    showRange();
    scope.addEventListener("change", showRange);
    void host.pdfPageCount(session, root.id).then(pages => {
      if (request !== generation) return;
      count = pages;
      start.max = end.max = String(pages);
      if (!end.value) end.value = String(pages);
      showRange();
    }).catch(() => { if (request === generation) status.value = "Could not read the PDF page count."; });
    onSave(async () => {
      const sourceContext = scope.value === "range" ? { kind: "pdf", from: start.valueAsNumber, to: end.valueAsNumber } as const : null;
      if (sourceContext && sourceContext.from > sourceContext.to) throw new Error("Start page must be at or before the end page.");
      await host.setPdfSourceContext(session, root.id, sourceContext);
      root.scope = sourceContext ?? undefined;
    });
  }

  select.addEventListener("change", display);
  return (session: ForestSession) => {
    const selected = sessionId === session.sessionId ? select.value : "";
    const next = roots(session).filter(entry => entry.kind === kind);
    const unchanged = sessionId === session.sessionId && JSON.stringify(next) === JSON.stringify(entries) &&
      defaults?.conversationContextMode === session.forest.settings.conversationContextMode;
    defaults = session.forest.settings;
    if (unchanged) return;
    sessionId = session.sessionId;
    entries = next;
    select.replaceChildren(new Option("Choose a root", ""));
    for (const entry of entries) select.add(new Option(entry.title, entry.id));
    if (entries.some(entry => entry.id === selected)) select.value = selected;
    display();
  };
}
