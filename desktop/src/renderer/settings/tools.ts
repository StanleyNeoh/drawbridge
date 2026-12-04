import { enabledTools, isNodeKind, nodeDefinitions } from "../../shared/nodes";
import { toolDefinitions, type ToolName } from "../../shared/tools";
import type { ForestSession } from "../chat/conversation";
import { element, iconButton } from "../workbench/elements";

export function mountToolSettings(appearance: HTMLElement, host: Pick<Window["drawbridge"], "researchSettings">,
  openToolDocumentation: (name: ToolName) => void) {
  const navigation = appearance.querySelector<HTMLElement>("#settings-tool-navigation")!;
  const pages = appearance.querySelector<HTMLElement>(".settings-pages")!;
  let sessionId: string | undefined;
  const refresh: Array<(session: ForestSession) => void> = [];

  for (const kind of Object.keys(nodeDefinitions).filter(isNodeKind)) {
    const definition = nodeDefinitions[kind];
    const page = element("section", "settings-page");
    page.id = `settings-tools-${kind}`;
    page.hidden = true;
    const heading = element("h2", undefined, `${definition.label} tools`);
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
    page.append(heading, rows, status);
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
  };
}
