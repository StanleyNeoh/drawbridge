import { createDockview, type DockviewComponentOptions, type DockviewGroupPanel, type IDockviewPanel } from "dockview";
import { element, isHtmlElement } from "./elements";
import { entryWindowControls, entryWindowUrl, expandDetachedGroup, mountEntryWindows } from "./entry-windows";
import { notify } from "../components/fluent/toasts";
import { contextKey, contextMenu, contextPoint } from "./context-menu";
import { eventElement } from "./selection";
import { mobile, native } from "../../platform/runtime";

export const toolPanelComponent = "workbench-tool";
export const inlineTools = () => mobile || window.matchMedia("(max-width: 640px)").matches;
const workbenches = new WeakMap<Element, ReturnType<typeof mountWorkbenchDock>>();
type DockOptions = Pick<DockviewComponentOptions, "createComponent" | "createTabComponent" | "defaultTabComponent" | "createWatermarkComponent" | "getAnnouncement"> & {
  beforeClose?(panels: IDockviewPanel[]): Promise<boolean>;
  dirtyQuestions?(panels: readonly IDockviewPanel[]): number;
  unsaved?(panels: readonly IDockviewPanel[]): boolean;
  onManualExpand?: Parameters<typeof mountEntryWindows>[4];
};
type ToolPanel = { element: HTMLElement; onShow?(): void; dispose(): void; isDirty(): boolean;
  closePanel?(): void; requestClose(): void; redock?(): boolean };

export function mountWorkbenchDock(workspace: HTMLElement, viewport: HTMLElement, rail: HTMLElement,
  { createComponent, onManualExpand, beforeClose, dirtyQuestions, unsaved, ...options }: Partial<DockOptions> = {}, save = () => {}, report = notify) {
  const tools = new Map<string, ToolPanel>();
  const surface = element("div", "wb-dock-surface");
  viewport.append(surface);
  const dock = createDockview(surface, {
    theme: { name: "drawbridge", className: "wb-dock-theme" },
    proportionalLayout: true, disableFloatingGroups: true, disableAutoResizing: true,
    scrollbars: "native", disableTabsOverflowList: true,
    popoutUrl: entryWindowUrl,
    getTabContextMenuItems: ({ panel, event }) => { showTabActions(panel, event); return []; },
    groupIdGenerator: () => crypto.randomUUID(),
    createRightHeaderActionComponent: group => entryWindowControls(group, () => dock, group => windows.collapse(group), report,
      () => void closeGroups([group]).catch(error => report(String(error))), () => {
        const panel = group.panels.length === 1 && group.panels[0];
        return !!panel && tools.get(panel.id)?.redock?.() === true;
      }),
    ...options,
    createComponent(panel) {
      if (panel.name === toolPanelComponent) {
        const tool = tools.get(panel.id)!;
        let location: { dispose(): void } | undefined;
        function onShow() { queueMicrotask(() => { if (tools.has(panel.id)) tool.onShow?.(); }); }
        return { element: tool.element, onShow, init({ api }) {
          if (tool.onShow) location = api.onDidLocationChange(onShow);
          tool.closePanel = api.close.bind(api);
          api.close = tool.requestClose;
        }, dispose() { location?.dispose(); tool.dispose(); } };
      }
      return createComponent!(panel);
    },
  });
  let pendingClose = false;
  let disposed = false;
  const removedPanels = new Map<IDockviewPanel, "queued" | "retained">();
  function closeRemovedPanels() {
    if (disposed || pendingClose) return;
    const batch: IDockviewPanel[] = [];
    for (const [panel, state] of removedPanels) {
      if (dock.getPanel(panel.id) !== panel) { removedPanels.delete(panel); continue; }
      if (state === "queued") {
        removedPanels.set(panel, "retained");
        batch.push(panel);
      }
    }
    if (batch.length) void closePanels(batch).catch(error => report(String(error)));
  }
  function reconcileRemoved(ids: Iterable<string>) {
    for (const id of ids) {
      const panel = dock.getPanel(id);
      if (panel && !removedPanels.has(panel)) removedPanels.set(panel, "queued");
    }
    closeRemovedPanels();
  }
  function retrySavedRemovals(saved: (id: string) => boolean) {
    for (const [panel, state] of removedPanels) {
      if (state === "retained" && saved(panel.id)) removedPanels.set(panel, "queued");
    }
    closeRemovedPanels();
  }
  async function closePanels(panels: IDockviewPanel[]) {
    if (disposed || pendingClose) return false;
    pendingClose = true;
    try {
      const dirty = panels.filter(panel => tools.get(panel.id)?.isDirty()).length;
      const questions = dirtyQuestions?.(panels) ?? 0;
      if ((dirty || questions) && !await window.drawbridgePanels.confirmDiscard(panels[0].group.api.getWindow().name, dirty, questions)) return false;
      if (beforeClose && !await beforeClose(panels)) return false;
      if (disposed) return false;
      for (const panel of panels) {
        if (dock.getPanel(panel.id) === panel) dock.removePanel(panel);
        removedPanels.delete(panel);
      }
      return true;
    } finally {
      // A concurrent reconciliation may have queued a tab the user chose to keep.
      for (const panel of panels) if (removedPanels.has(panel)) removedPanels.set(panel, "retained");
      pendingClose = false;
      closeRemovedPanels();
    }
  }
  async function closeGroups(groups: DockviewGroupPanel[]) {
    return closePanels(groups.flatMap(group => group.panels));
  }
  function showTabActions(panel: IDockviewPanel, event: MouseEvent | KeyboardEvent) {
    event.preventDefault();
    event.stopPropagation();
    const group = panel.group;
    const tab = group.element.querySelector<HTMLElement>(`[role="tab"][data-tab-panel-id="${CSS.escape(panel.id)}"]`);
    const bounds = tab?.getBoundingClientRect();
    const point = "clientX" in event ? contextPoint(event) : { x: bounds?.left ?? 0, y: bounds?.bottom ?? 0 };
    function run(select: (panels: IDockviewPanel[], index: number) => IDockviewPanel[]) {
      if (dock.getPanel(panel.id)?.group !== group) return;
      const panels = [...group.panels];
      const active = group.activePanel;
      void closePanels(select(panels, panels.indexOf(panel))).then(closed => {
        if (!closed) { tab?.focus({ preventScroll: true }); return; }
        const survivor = active && dock.getPanel(active.id) || group.activePanel || dock.activePanel;
        survivor?.focus();
      }).catch(error => report(String(error)));
    }
    contextMenu(group.element, point, "Tab actions", [
      { label: "Close Tab", run: () => run(() => [panel]) },
      { label: "Close All Tabs", run: () => run(panels => panels) },
      { label: "Close Tabs to the Right", run: () => run((panels, index) => panels.slice(index + 1)) },
      { label: "Close Other Tabs", run: () => run(panels => panels.filter(other => other !== panel)) },
    ], () => tab?.focus({ preventScroll: true }));
  }
  function mountTabKeys(host: HTMLElement) {
    function keydown(event: KeyboardEvent) {
      if (!contextKey(event)) return;
      const tab = eventElement(event.target)?.closest<HTMLElement>('[role="tab"][data-tab-panel-id]');
      const panel = tab?.dataset.tabPanelId && dock.getPanel(tab.dataset.tabPanelId);
      if (panel) showTabActions(panel, event);
    }
    host.addEventListener("keydown", keydown);
    return () => host.removeEventListener("keydown", keydown);
  }
  const releaseTabKeys = mountTabKeys(workspace);
  const windows = mountEntryWindows(dock, rail, save, host => {
    workbenches.set(host, controller);
    const releaseKeys = mountTabKeys(host);
    return () => { releaseKeys(); workbenches.delete(host); };
  }, onManualExpand, closeGroups, groups => {
    const panels = groups.flatMap(group => group.panels);
    return !!dirtyQuestions?.(panels) || !!unsaved?.(panels) || panels.some(panel => tools.get(panel.id)?.isDirty());
  });
  function resize() {
    if (document.fullscreenElement || workspace.querySelector("[data-fullscreen-pending]")) return;
    if (!viewport.clientWidth || !viewport.clientHeight) return;
    const minimumWidth = dock.minimumWidth;
    surface.style.minWidth = `${minimumWidth}px`;
    const width = surface.clientWidth;
    const height = viewport.clientHeight;
    surface.style.height = `${height}px`;
    if (width !== dock.width || height !== dock.height) dock.layout(width, height);
  }
  const layout = dock.onDidLayoutChange(resize);
  // Docking can resize the viewport and its children together. Finish
  // delivering the current measurements before changing the dock layout.
  let frame: number | undefined;
  const observer = new ResizeObserver(() => {
    frame ??= requestAnimationFrame(() => {
      frame = undefined;
      if (!disposed) resize();
    });
  });
  observer.observe(viewport);
  window.addEventListener("resize", resize);
  resize();
  const controller = {
    dock, windows, tools, report, closePanels, reconcileRemoved, retrySavedRemovals,
    dirtyForms: () => [...tools.values()].filter(tool => tool.isDirty()).length,
    dispose() {
      disposed = true;
      releaseTabKeys();
      removedPanels.clear();
      observer.disconnect();
      if (frame !== undefined) cancelAnimationFrame(frame);
      window.removeEventListener("resize", resize);
      layout.dispose();
      windows.dispose();
      dock.dispose();
      surface.remove();
      workbenches.delete(workspace);
    },
  };
  workbenches.set(workspace, controller);
  return controller;
}

export function focusWorkbenchPanel(panel: IDockviewPanel, content: HTMLElement, { preserveFocus = true } = {}) {
  if (panel.group.api.location.type === "popout") {
    expandDetachedGroup(panel.group);
    window.drawbridgePanels.focus(panel.group.api.getWindow().name);
  }
  panel.api.setActive();
  if (!preserveFocus || !content.contains(content.ownerDocument.activeElement)) content.focus({ preventScroll: true });
}

type PanelOptions = { title: string; className?: string; docked?: boolean; tabInBrowser?: boolean;
  dockTo?(): HTMLElement; onShow?(): void; onClose?(): void };

function controllerFor(origin: HTMLElement) {
  return workbenches.get(origin.closest(".db-workbench")!)!;
}

export function workbenchPanel(trigger: HTMLElement, { title, className, docked, tabInBrowser, dockTo, onShow, onClose }: PanelOptions) {
  // Some actions await data before showing a panel. A browser may have
  // already consumed the user gesture needed to open a new window.
  const tabbed = tabInBrowser && !native;
  let controller = controllerFor(trigger);
  const content = element("div", "wb-tool-panel" + (className ? " " + className : ""));
  content.tabIndex = -1;
  const id = crypto.randomUUID();
  let previous: Element | null;
  let dirty = false;
  let transferring = false;
  let confirming = false;
  function close() { controller.tools.get(id)?.closePanel?.(); }
  function requestClose() {
    if (!dirty) { close(); return; }
    if (confirming) return;
    confirming = true;
    void window.drawbridgePanels.confirmDiscard(content.ownerDocument.defaultView!.name, 1).then(accepted => {
      if (accepted) close();
    }).catch(error => controller.report(String(error))).finally(() => { confirming = false; });
  }
  content.addEventListener("keydown", event => {
    const owner = content.ownerDocument;
    if (event.key !== "Escape" || event.defaultPrevented || owner.querySelector("dialog:modal, [popover]:popover-open") ||
        content.querySelector('[role="combobox"][aria-expanded="true"]')) return;
    event.preventDefault();
    if (owner.fullscreenElement) void owner.exitFullscreen();
    else requestClose();
  });
  function add(owner: Document, detached: boolean) {
    const { dock, windows, tools, report } = controller;
    tools.set(id, { element: content, onShow, isDirty: () => dirty, requestClose, redock: dockTo && (() => {
      const target = controllerFor(dockTo());
      if (target === controller) return false;
      transfer(target, false);
      return true;
    }), dispose() {
      tools.delete(id);
      if (transferring) return;
      dirty = false;
      onClose?.();
      if (previous?.isConnected && !previous.closest("[hidden]") && "focus" in previous) {
        const target = previous as HTMLElement;
        const source = target.ownerDocument.defaultView;
        if (source && source !== window) window.drawbridgePanels.focus(source.name);
        else window.focus();
        target.focus({ preventScroll: true });
      }
    } });
    const active = dock.activePanel;
    const reference = active?.group.api.location.type === "grid" ? active : dock.panels.find(panel => panel.group.api.location.type === "grid");
    const panel = dock.addPanel({
      id, component: toolPanelComponent, title, minimumWidth: 120, minimumHeight: 80,
      initialWidth: detached && reference ? undefined : 360, inactive: detached && !!reference,
      position: (detached || tabbed || inlineTools()) && reference ? { referencePanel: reference.id }
        : reference ? { direction: "right", referencePanel: reference.id } : { direction: "right" },
    });
    if (!detached) {
      windows.expand(panel.group);
      focusWorkbenchPanel(panel, content);
      onShow?.();
      return;
    }
    const { x, y, width, height } = window.drawbridgePanels.initialBounds(owner.defaultView!.name, { width: 680, height: 540 });
    void dock.addPopoutGroup(panel, { position: {
      left: x, top: y, width, height,
    } }).then(opened => {
      if (!dock.getPanel(id)) return;
      if (!opened) report("Could not detach the window.");
      focusWorkbenchPanel(panel, content);
      onShow?.();
    }).catch(error => report(String(error)));
  }
  function transfer(target: ReturnType<typeof mountWorkbenchDock>, detached: boolean) {
    if (target === controller || !controller.dock.getPanel(id)) return;
    const owner = content.ownerDocument;
    const active = owner.activeElement;
    const focused = isHtmlElement(active) && content.contains(active) ? active : undefined;
    transferring = true;
    try {
      close();
      controller = target;
      add(owner, detached);
      focused?.focus({ preventScroll: true });
    } finally { transferring = false; }
  }
  return { id, content, close, requestClose, setDirty(value: boolean) { dirty = value; },
    moveTo(origin: HTMLElement) { transfer(controllerFor(origin), !inlineTools()); },
    show(returnFocus?: HTMLElement) {
      const owner = trigger.ownerDocument;
      const focused = returnFocus ?? owner.activeElement;
      if (focused && !content.contains(focused)) previous = focused;
      const existing = controller.dock.getPanel(id);
      if (existing) {
        if (dockTo && existing.group.api.location.type === "grid" && content.closest("[hidden]")) {
          const target = controllerFor(dockTo());
          if (target !== controller) { transfer(target, false); return; }
        }
        controller.windows.expand(existing.group);
        focusWorkbenchPanel(existing, content);
        onShow?.();
        return;
      }
      add(owner, !docked && !tabbed && !inlineTools());
    },
  };
}

type MountedTaskForm = { refresh(): void; dispose(): void };
type TaskFormOptions = { title: string; key?: string;
  mount(content: HTMLElement, controls: { close(): void; focus(): void; setDirty(value: boolean): void }):
    void | (() => void) | MountedTaskForm };
const taskForms = new WeakMap<ReturnType<typeof mountWorkbenchDock>, Map<string, ReturnType<typeof workbenchPanel>>>();

export function openTaskForm(origin: HTMLElement, { title, key, mount }: TaskFormOptions) {
  const controller = controllerFor(origin);
  const forms = taskForms.get(controller) ?? new Map();
  taskForms.set(controller, forms);
  const focus = origin.ownerDocument.activeElement;
  const returnFocus = focus && "focus" in focus && focus !== origin.ownerDocument.body ? focus as HTMLElement : origin;
  const existing = key ? forms.get(key) : undefined;
  if (existing) { existing.show(returnFocus); return; }

  const panel = workbenchPanel(origin, {
    title,
    onShow() { if (mounted && typeof mounted !== "function") mounted.refresh(); },
    onClose() {
      if (key) forms.delete(key);
      if (typeof mounted === "function") mounted();
      else mounted?.dispose();
    },
  });
  const mounted = mount(panel.content, { close: panel.requestClose, focus: () => panel.show(panel.content), setDirty: panel.setDirty });
  if (key) forms.set(key, panel);
  panel.show(returnFocus);
}
