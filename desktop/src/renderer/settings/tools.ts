import { enabledTools, isNodeKind, nodeDefinitions, type NodeKind } from "../../shared/nodes";
import type { PageWindow } from "../../shared/forest-contracts";
import { toolDefinitions, type ToolName } from "../../shared/tools";
import type { ForestSession } from "../chat/conversation";
import { element, iconButton, setButtonIcon } from "../workbench/elements";

export function mountNodeSettings(appearance: HTMLElement, host: Pick<Window["drawbridge"], "researchSettings">,
  openToolDocumentation: (name: ToolName) => void) {
  const navigation = appearance.querySelector<HTMLElement>("#settings-node-navigation")!;
  const pages = appearance.querySelector<HTMLElement>(".settings-pages")!;
  let sessionId: string | undefined;
  const refresh: Array<(session: ForestSession) => void> = [];
  const sourceForms: Array<ReturnType<typeof mountSourceContext>> = [];
  const activeSession = () => sessionId;

  async function savePageWindow(pageWindow: PageWindow) {
    const id = sessionId;
    if (!id) throw new Error("Open a forest to save source context.");
    for (const form of sourceForms) form.setSaving(true);
    try {
      await host.researchSettings(id, null, { pageWindow });
      if (sessionId === id) for (const form of sourceForms) form.display(pageWindow);
    } finally {
      if (sessionId === id) for (const form of sourceForms) form.setSaving(false);
    }
  }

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
    sourceForms.push(mountSourceContext(source, kind, savePageWindow, activeSession));
    page.append(heading, element("h3", undefined, "Tools"), rows, status, source);
    pages.append(page);
    refresh.push(session => {
      const enabled = new Set(enabledTools(kind, session.forest.settings.toolPreferences));
      for (const [tool, input] of controls) { input.checked = enabled.has(tool); input.disabled = false; }
      status.value = "";
    });
  }

  return (session: ForestSession) => {
    sessionId = session.sessionId;
    navigation.hidden = false;
    for (const apply of refresh) apply(session);
    for (const form of sourceForms) {
      form.display(session.forest.settings.pageWindow);
      form.setSaving(false);
    }
  };
}

function mountSourceContext(section: HTMLElement, kind: NodeKind, save: (pageWindow: PageWindow) => Promise<void>, activeSession: () => string | undefined) {
  section.append(element("h3", undefined, "Source Context"));
  const form = element("form", "node-source-context");
  function label(text: string, input: HTMLElement) {
    const field = element("div", "settings-field");
    const caption = element("label", undefined, text);
    input.id = `node-context-${kind}-${text.toLowerCase().replaceAll(" ", "-")}`;
    caption.htmlFor = input.id;
    field.append(caption, input);
    form.append(field);
  }
  const all = element("input");
  all.type = "checkbox";
  const before = element("input"), after = element("input");
  label("All pages", all);
  for (const [text, input] of [["Pages before", before], ["Pages after", after]] as const) {
    input.type = "number";
    input.min = "0";
    input.max = String(Number.MAX_SAFE_INTEGER);
    input.required = true;
    label(text, input);
  }
  function syncPages() { before.disabled = after.disabled = all.checked || all.disabled; }
  all.addEventListener("change", syncPages);
  const button = element("button", "app-icon");
  button.type = "submit";
  button.setAttribute("aria-label", "Save source context");
  button.dataset.iconTooltip = "Save source context";
  setButtonIcon(button, "save");
  const status = element("output");
  status.setAttribute("role", "status");
  form.append(button, status);
  section.append(form);
  form.addEventListener("submit", async event => {
    event.preventDefault();
    if (button.disabled) return;
    const session = activeSession();
    const pageCount = (input: HTMLInputElement) => {
      const count = input.valueAsNumber;
      return Number.isSafeInteger(count) && count >= 0 ? count : 0;
    };
    try {
      await save({ before: pageCount(before), after: pageCount(after), ...(all.checked ? { allPages: true } : {}) });
      if (session === activeSession()) status.value = "Source context saved.";
    } catch (error) { if (session === activeSession()) status.value = String(error); }
    finally {
      if (session === activeSession() && button.isConnected && button.ownerDocument.activeElement === button.ownerDocument.body) button.focus();
    }
  });
  return {
    display(pageWindow: PageWindow | undefined) {
      all.checked = pageWindow?.allPages ?? false;
      before.value = String(pageWindow?.before ?? 0);
      after.value = String(pageWindow?.after ?? 0);
      syncPages();
      status.value = "";
    },
    setSaving(saving: boolean) {
      all.disabled = button.disabled = saving;
      syncPages();
    },
  };
}
