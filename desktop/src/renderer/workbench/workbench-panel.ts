import { createDockview, type DockviewComponentOptions, type IDockviewPanel } from "dockview";
import { element } from "./elements";
import { entryWindowControls, entryWindowUrl, mountEntryWindows } from "./entry-windows";

type Bounds = { x: number; y: number; width: number; height: number };
declare global {
  interface Window {
    drawbridgePanels: {
      bounds(name: string): Bounds | null;
      changeBounds(name: string, bounds: Bounds): void;
      focus(name: string): void;
    };
  }
}

export const toolPanelComponent = "workbench-tool";
const workbenches = new WeakMap<Element, ReturnType<typeof mountWorkbenchDock>>();
type DockOptions = Pick<DockviewComponentOptions, "createComponent" | "createWatermarkComponent" | "getAnnouncement"> & {
  onManualExpand?: Parameters<typeof mountEntryWindows>[4];
};

export function mountWorkbenchDock(workspace: HTMLElement, viewport: HTMLElement, rail: HTMLElement,
  { createComponent, onManualExpand, ...options }: Partial<DockOptions> = {}, save = () => {}, report = console.warn) {
  const tools = new Map<string, { element: HTMLElement; onShow?(): void; dispose(): void }>();
  const surface = element("div", "wb-dock-surface");
  viewport.append(surface);
  const dock = createDockview(surface, {
    theme: { name: "drawbridge", className: "wb-dock-theme" },
    proportionalLayout: true, disableFloatingGroups: true, disableAutoResizing: true,
    scrollbars: "native", disableTabsOverflowList: true,
    popoutUrl: entryWindowUrl,
    groupIdGenerator: () => crypto.randomUUID(),
    createRightHeaderActionComponent: group => entryWindowControls(group, () => dock, group => windows.collapse(group), report),
    ...options,
    createComponent(panel) {
      if (panel.name === toolPanelComponent) {
        const tool = tools.get(panel.id)!;
        let location: { dispose(): void } | undefined;
        function onShow() { queueMicrotask(() => { if (tools.has(panel.id)) tool.onShow?.(); }); }
        return { element: tool.element, onShow, init({ api }) {
          if (tool.onShow) location = api.onDidLocationChange(onShow);
        }, dispose() { location?.dispose(); tool.dispose(); } };
      }
      return createComponent!(panel);
    },
  });
  const windows = mountEntryWindows(dock, rail, save, host => {
    workbenches.set(host, controller);
    return () => workbenches.delete(host);
  }, onManualExpand);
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
  const observer = new ResizeObserver(resize);
  observer.observe(viewport);
  window.addEventListener("resize", resize);
  resize();
  const controller = {
    dock, windows, tools, report,
    dispose() {
      observer.disconnect();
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

export function focusWorkbenchPanel(panel: IDockviewPanel, content: HTMLElement) {
  if (panel.group.api.location.type === "popout") window.drawbridgePanels.focus(panel.group.api.getWindow().name);
  panel.api.setActive();
  content.focus({ preventScroll: true });
}

export function workbenchPanel(trigger: HTMLElement,
  { title, className, placement, relativeTo, onShow, onClose }:
  { title: string; className?: string; placement?: "tab" | "right"; relativeTo?: { id: string }; onShow?(): void; onClose?(): void }) {
  const workspace = trigger.closest(".db-workbench")!;
  const { dock, windows, tools, report } = workbenches.get(workspace)!;
  const content = element("div", "wb-tool-panel" + (className ? " " + className : ""));
  content.tabIndex = -1;
  const id = crypto.randomUUID();
  let previous: Element | null;
  function close() { dock.getPanel(id)?.api.close(); }
  content.addEventListener("keydown", event => {
    const owner = content.ownerDocument;
    if (event.key !== "Escape" || event.defaultPrevented || owner.querySelector("dialog:modal, [popover]:popover-open")) return;
    event.preventDefault();
    if (owner.fullscreenElement) void owner.exitFullscreen();
    else close();
  });
  return { id, content, close, show() {
    const existing = dock.getPanel(id);
    if (existing) {
      windows.expand(existing.group);
      focusWorkbenchPanel(existing, content);
      onShow?.();
      return;
    }
    const owner = trigger.ownerDocument;
    previous = owner.activeElement;
    tools.set(id, { element: content, onShow, dispose() {
      tools.delete(id);
      onClose?.();
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus({ preventScroll: true });
    } });
    const active = (relativeTo && dock.getPanel(relativeTo.id)) || dock.activePanel;
    const reference = active?.group.api.location.type === "grid" ? active : dock.panels.find(panel => panel.group.api.location.type === "grid");
    const panel = dock.addPanel({
      id, component: toolPanelComponent, title, minimumWidth: 120, minimumHeight: 80,
      initialWidth: 360, position: placement === "tab" && reference ? { referencePanel: reference.id }
        : placement === "right" && reference ? { direction: "right", referencePanel: reference.id } : { direction: "right" },
    });
    if (placement) {
      windows.expand(panel.group);
      focusWorkbenchPanel(panel, content);
      onShow?.();
      return;
    }
    const source = owner.defaultView!;
    const width = 680;
    const height = 540;
    void dock.addPopoutGroup(panel.group, { position: {
      left: source.screenX + Math.max(24, (source.outerWidth - width) / 2),
      top: source.screenY + Math.max(24, (source.outerHeight - height) / 2),
      width, height,
    } }).then(() => { if (dock.getPanel(id)) focusWorkbenchPanel(panel, content); }).catch(error => report(String(error)));
  } };
}
