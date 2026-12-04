import {
  createDockview,
  type AddPanelPositionOptions,
  type DockviewApi,
  type IContentRenderer,
  type SerializedDockview,
} from "dockview";
import "dockview/dist/styles/dockview.css";
import "./workbench.css";
import { button, element, iconButton, labelIconButton } from "./elements";
import { forestNodes, nodeById, openingChatId, paperId, type ForestNode } from "./forest";
import { createGraphPanel } from "./graph";
import { createChatPanel, createMarkdownPanel, createPaperPanel } from "./panels";

const mapId = "mind-map";
const panelComponent = "forest-panel";

export type WorkbenchLayout = {
  version: 1;
  explorerOpen: boolean;
  dock: SerializedDockview;
};

type WorkbenchOptions = {
  savedLayout?: unknown;
  restoreFailed?: boolean;
  saveLayout?: (layout: WorkbenchLayout) => void | Promise<void>;
};

function readLayout(value: unknown): WorkbenchLayout | undefined {
  if (typeof value !== "object" || value === null) return;
  const snapshot = value as Partial<WorkbenchLayout>;
  const dock = snapshot.dock;
  if (snapshot.version !== 1 || typeof snapshot.explorerOpen !== "boolean" || !dock?.grid || !dock.panels) return;
  if (dock.floatingGroups?.length || dock.popoutGroups?.length || dock.edgeGroups) return;
  for (const [id, panel] of Object.entries(dock.panels)) {
    if ((!nodeById.has(id) && id !== mapId) || panel?.id !== id || panel.contentComponent !== panelComponent) return;
  }
  return snapshot as WorkbenchLayout;
}

function basename(node: ForestNode) {
  return node.kind === "chat" ? node.title : node.id.slice(node.id.lastIndexOf("/") + 1);
}

export function mountWorkbench(root: HTMLElement, {
  savedLayout, restoreFailed, saveLayout,
}: WorkbenchOptions = {}) {
  const restored = readLayout(savedLayout);
  let api: DockviewApi;
  let lastSaveFailed = false;
  const panels = new Map<string, HTMLElement>();
  const explorerItems = new Map<string, HTMLButtonElement>();
  const workspace = element("section", "db-workbench");
  workspace.setAttribute("aria-label", "Forest workbench");
  const toolbar = element("header", "wb-toolbar");
  const explorerToggle = iconButton("Explorer", "explorer", () => {
    setExplorerOpen(Boolean(explorer.hidden));
    persistLayout();
  });
  explorerToggle.setAttribute("aria-controls", "workbench-explorer");
  const dockRight = iconButton("Dock right", "right", () => dockActiveTab("right"));
  const dockBelow = iconButton("Dock below", "below", () => dockActiveTab("bottom"));
  const toolbarActions = element("div", "wb-actions");
  toolbarActions.append(dockRight, dockBelow);
  toolbarActions.setAttribute("aria-label", "Move active tab");
  toolbarActions.setAttribute("role", "group");
  const status = element("div", "wb-layout-status");
  status.setAttribute("role", "status");
  status.hidden = true;
  toolbar.append(explorerToggle, toolbarActions);

  const explorer = element("aside", "wb-explorer");
  explorer.id = "workbench-explorer";
  explorer.setAttribute("aria-label", "Explorer");
  const tree = element("nav", "wb-tree");
  tree.setAttribute("aria-label", "Research forest");
  tree.append(element("h2", "wb-tree-title", "Reading drift forest"));
  const groups = [
    { kind: "pdf", name: "papers", badge: "PDF" },
    { kind: "markdown", name: "notes", badge: "MD" },
    { kind: "chat", name: "Conversations", badge: "Chat" },
  ];
  for (const { kind, name, badge } of groups) {
    const group = element("details", "wb-folder");
    group.open = true;
    group.append(element("summary", undefined, name));
    for (const node of forestNodes.filter((item) => item.kind === kind)) {
      const name = basename(node);
      const item = button(name, () => openNode(node.id), `wb-tree-item wb-${node.kind}`);
      item.setAttribute("aria-label", name);
      item.title = node.title;
      item.prepend(element("span", "wb-kind", badge));
      explorerItems.set(node.id, item);
      group.append(item);
    }
    tree.append(group);
  }
  const mapButton = button("Mind map", () => openNode(mapId), "wb-tree-item wb-map-button");
  const mapMark = element("span", "wb-map-mark", "◈");
  mapMark.setAttribute("aria-hidden", "true");
  mapButton.prepend(mapMark);
  explorerItems.set(mapId, mapButton);
  explorer.append(tree, mapButton);

  const body = element("div", "wb-body");
  const dock = element("div", "wb-dock");
  body.append(explorer, dock);
  workspace.append(toolbar, status, body);
  root.replaceChildren(workspace);
  setExplorerOpen(restored?.explorerOpen ?? true);

  api = createDockview(dock, {
    createComponent,
    disableFloatingGroups: true,
    proportionalLayout: true,
    theme: { name: "drawbridge", className: "wb-dock-theme" },
    createWatermarkComponent() {
      const empty = element("div", "wb-empty");
      empty.append(element("h2", undefined, "No open tabs"), button("Open sample PDF", () => openNode(paperId)));
      return { element: empty, init() {} };
    },
  });

  let didRestore = false;
  if (restored) {
    try {
      api.fromJSON(restored.dock);
      didRestore = true;
    } catch (error) {
      api.clear();
      console.warn("Could not restore the saved workbench layout", error);
    }
  }
  if (!didRestore) {
    setExplorerOpen(true);
    if (restoreFailed || savedLayout) {
      setStatus("The saved layout could not be restored. Drawbridge opened the default layout.");
    }
    const paper = addPanel(paperId);
    const narrow = dock.clientWidth < 630;
    addPanel(openingChatId, { referencePanel: paperId, direction: narrow ? "below" : "right" });
    paper.api.setActive();
  }

  const layoutListener = api.onDidLayoutChange(() => {
    updateControls();
    persistLayout();
  });
  const activeListener = api.onDidActivePanelChange(updateControls);
  updateControls();

  function setExplorerOpen(open: boolean) {
    explorer.hidden = !open;
    explorerToggle.setAttribute("aria-expanded", String(open));
    labelIconButton(explorerToggle, "Explorer", open ? "Hide Explorer" : "Show Explorer");
  }

  function setStatus(message: string) {
    status.textContent = message;
    status.hidden = !message;
  }

  function persistLayout() {
    if (!saveLayout || !dock.clientWidth || !dock.clientHeight) return;
    const snapshot: WorkbenchLayout = { version: 1, explorerOpen: !explorer.hidden, dock: api.toJSON() };
    function onError(error: unknown) {
      lastSaveFailed = true;
      setStatus("The layout could not be saved. Try changing the layout again.");
      console.error("Workbench layout save failed", error);
    }
    try {
      void Promise.resolve(saveLayout(snapshot)).then(() => {
        if (lastSaveFailed) {
          lastSaveFailed = false;
          setStatus("");
        }
      }, onError);
    } catch (error) {
      onError(error);
    }
  }

  function updateControls() {
    const active = api.activePanel?.id;
    for (const [id, item] of explorerItems) {
      if (id === active) item.setAttribute("aria-current", "page");
      else item.removeAttribute("aria-current");
    }
    dockRight.disabled = !active || api.totalPanels < 2 || dock.clientWidth < 450;
    dockBelow.disabled = !active || api.totalPanels < 2 || dock.clientHeight < 300;
  }

  function createComponent({ id }: { id: string }): IContentRenderer {
    const node = nodeById.get(id);
    const content = id === mapId ? createGraphPanel(openNode)
      : node?.kind === "pdf" ? createPaperPanel(node)
      : node?.kind === "chat" ? createChatPanel(node, openNode)
      : node?.kind === "markdown" ? createMarkdownPanel(node, openNode)
      : { element: element("p", "wb-missing", "This fixture is unavailable.") };
    const panel = content.element;
    panel.tabIndex = -1;
    panels.set(id, panel);
    return {
      element: panel,
      init() {},
      focus() {
        panel.focus({ preventScroll: true });
      },
      dispose() {
        if (panels.get(id) === panel) panels.delete(id);
        if ("dispose" in content) content.dispose?.();
      },
    };
  }

  function addPanel(id: string, position?: AddPanelPositionOptions) {
    const node = nodeById.get(id);
    return api.addPanel({
      id,
      title: node ? basename(node) : "Mind map",
      component: panelComponent,
      position,
      minimumWidth: 170,
      minimumHeight: 135,
      initialWidth: id === openingChatId ? 350 : undefined,
    });
  }

  function openNode(id: string) {
    const node = nodeById.get(id);
    if (!node && id !== mapId) return;
    let panel = api.getPanel(id);
    if (!panel) {
      const matchingPanel = api.panels.find((open) => {
        const chat = nodeById.get(open.id)?.kind === "chat";
        return chat === (node?.kind === "chat");
      });
      const paper = api.getPanel(paperId);
      const position: AddPanelPositionOptions | undefined = matchingPanel
        ? { referencePanel: matchingPanel.id }
        : node?.kind === "chat" && paper
          ? { referencePanel: paperId, direction: dock.clientWidth < 630 ? "below" : "right" }
          : undefined;
      panel = addPanel(id, position);
    }
    panel.api.setActive();
    panels.get(id)?.focus({ preventScroll: true });
  }

  function dockActiveTab(position: "right" | "bottom") {
    const panel = api.activePanel;
    if (!panel) return;
    const group = panel.group.panels.length > 1 ? panel.group : api.groups.find((item) => item !== panel.group);
    if (!group) return;
    panel.api.moveTo({ group, position });
    panels.get(panel.id)?.focus({ preventScroll: true });
  }

  return {
    focus() {
      explorerToggle.focus({ preventScroll: true });
    },
    dispose() {
      layoutListener.dispose();
      activeListener.dispose();
      api.dispose();
      workspace.remove();
    },
  };
}
