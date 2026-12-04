import { enabledTools, isNodeKind, nodeDefinitions, type NodeKind } from "../../shared/nodes";
import type { ForestSettings } from "../../shared/forest-contracts";
import { toolDefinitions, type ToolName } from "../../shared/tools";
import type { ForestSession } from "../chat/conversation";
import { element, iconButton, setButtonIcon } from "../workbench/elements";
import { mountRootContextSettings } from "./root-context";

export function mountNodeSettings(appearance: HTMLElement, host: Pick<Window["drawbridge"], "researchSettings" | "pdfPageCount" | "setPdfSourceContext">,
  openToolDocumentation: (name: ToolName) => void) {
  const navigation = appearance.querySelector<HTMLElement>("#settings-node-navigation")!;
  const pages = appearance.querySelector<HTMLElement>(".settings-pages")!;
  let sessionId: string | undefined;
  const refresh: Array<(session: ForestSession) => void> = [];

  for (const kind of Object.keys(nodeDefinitions).filter(isNodeKind)) {
    const definition = nodeDefinitions[kind];
    const page = element("section", "settings-page");
    page.id = `settings-node-${kind}`;
    page.hidden = true;
    const heading = element("h2", undefined, definition.label);
    heading.id = `${page.id}-heading`;
    page.setAttribute("aria-labelledby", heading.id);
    const link = element("button", undefined, definition.label);
    link.type = "button";
    link.dataset.settingsPage = page.id;
    link.setAttribute("aria-controls", page.id);
    navigation.append(link);

    const rows = element("div", "settings-tool-rows");
    const status = element("output");
    status.setAttribute("role", "status");
    const controls = new Map<ToolName, HTMLInputElement>();
    for (const tool of definition.tools) {
      const { label } = toolDefinitions[tool];
      const row = element("div", "settings-tool-row");
      const toggle = element("input");
      toggle.type = "checkbox";
      toggle.id = `${page.id}-${tool}`;
      const caption = element("label", undefined, label);
      caption.htmlFor = toggle.id;
      const info = iconButton(`About ${label}`, "info", () => openToolDocumentation(tool), "app-icon settings-tool-info");
      toggle.addEventListener("change", async () => {
        const id = sessionId;
        if (!id) return;
        const checked = toggle.checked;
        toggle.disabled = true;
        status.value = "";
        try {
          await host.researchSettings(id, null, { toolPreferences: { [kind]: { [tool]: checked } } });
          if (id === sessionId) status.value = "Tool preference saved.";
        } catch (error) {
          if (id === sessionId) { toggle.checked = !checked; status.value = String(error); }
        } finally { if (id === sessionId) toggle.disabled = false; }
      });
      row.append(toggle, caption, info);
      rows.append(row);
      controls.set(tool, toggle);
    }
    const source = element("section", "settings-node-context");
    const defaults = mountContextDefaults(source, kind, patch => sessionId
      ? host.researchSettings(sessionId, null, patch) : Promise.reject(new Error("Open a forest to save defaults.")));
    const overrides = element("div");
    const showOverrides = kind === "markdown" ? undefined : mountRootContextSettings(overrides, kind, host);
    if (showOverrides) source.append(overrides);
    page.append(heading, element("h3", undefined, "Tools"), rows, status, source);
    pages.append(page);
    refresh.push(session => {
      const enabled = new Set(enabledTools(kind, session.forest.settings.toolPreferences));
      for (const [tool, input] of controls) { input.checked = enabled.has(tool); input.disabled = false; }
      status.value = "";
      defaults(session);
      showOverrides?.(session);
    });
  }

  return (session: ForestSession) => {
    sessionId = session.sessionId;
    navigation.hidden = false;
    for (const apply of refresh) apply(session);
  };
}

function mountContextDefaults(section: HTMLElement, kind: NodeKind, save: (patch: Partial<ForestSettings>) => Promise<void>) {
  section.append(element("h3", undefined, "Source Context"));
  if (kind === "markdown") {
    section.append(element("p", undefined, "The whole Markdown file will be sent as context for Markdown roots."));
    return (_session: ForestSession) => {};
  }
  const form = element("form", "node-context-defaults");
  const fields = element("fieldset");
  fields.append(element("legend", undefined, "Forest root default"));
  form.append(fields);
  function label(text: string, input: HTMLElement) {
    const field = element("div", "root-source-field");
    const caption = element("label", undefined, text);
    input.id = `node-context-${kind}-${text.toLowerCase().replaceAll(" ", "-")}`;
    caption.htmlFor = input.id;
    field.append(caption, input);
    fields.append(field);
  }
  const all = element("input");
  all.type = "checkbox";
  const before = element("input"), after = element("input");
  const mode = element("select");
  function syncPages() { before.disabled = after.disabled = all.checked; }
  if (kind === "pdf") {
    label("All pages", all);
    for (const [text, input] of [["Pages before", before], ["Pages after", after]] as const) {
      input.type = "number";
      input.min = "0";
      input.required = true;
      label(text, input);
    }
    all.addEventListener("change", syncPages);
  } else {
    mode.add(new Option("Full conversation history", "full-history"));
    mode.add(new Option("Selected chat bubble", "selected-message"));
    label("Scope", mode);
  }
  const button = element("button", "app-icon");
  button.type = "submit";
  button.setAttribute("aria-label", "Save source context");
  button.dataset.iconTooltip = "Save source context";
  setButtonIcon(button, "save");
  const status = element("output");
  status.setAttribute("role", "status");
  form.append(button, status);
  section.append(form);
  let sessionId: string | undefined;
  form.addEventListener("submit", async event => {
    event.preventDefault();
    const id = sessionId;
    const pageCount = (input: HTMLInputElement) => {
      const count = input.valueAsNumber;
      return Number.isSafeInteger(count) && count >= 0 ? count : 0;
    };
    const patch: Partial<ForestSettings> = kind === "pdf"
      ? { pageWindow: { before: pageCount(before), after: pageCount(after), allPages: all.checked } }
      : { conversationContextMode: mode.value === "selected-message" ? "selected-message" : "full-history" };
    fields.disabled = button.disabled = true;
    try { await save(patch); if (id === sessionId) status.value = "Source context saved."; }
    catch (error) { if (id === sessionId) status.value = String(error); }
    finally { if (id === sessionId) fields.disabled = button.disabled = false; }
  });
  return (session: ForestSession) => {
    sessionId = session.sessionId;
    const { pageWindow, conversationContextMode } = session.forest.settings;
    all.checked = pageWindow?.allPages ?? false;
    before.value = String(pageWindow?.before ?? 0);
    after.value = String(pageWindow?.after ?? 0);
    mode.value = conversationContextMode ?? "full-history";
    syncPages();
    status.value = "";
    fields.disabled = button.disabled = false;
  };
}
