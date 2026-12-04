import type { DockviewApi, DockviewGroupPanel, SerializedDockview, SerializedDockviewGroup } from "dockview";
import type { mountEntryWindows } from "./entry-windows";

export const explorerId = "file-explorer";
export const explorerMinimumWidth = 120;
type Grid = SerializedDockview["grid"];
type ExplorerSpace = { minimum: number; containsExplorer: boolean; beside: boolean; shape: unknown[] };

export function trackExplorerLayout(dock: DockviewApi, viewport: HTMLElement, workspace: HTMLElement,
  windows: ReturnType<typeof mountEntryWindows>, ready: () => boolean, save: () => void) {
  let preferredWidth = 240;
  let automaticGroup: DockviewGroupPanel | undefined;
  let manualExpansion: string | undefined;
  let drag: { pointerId: number; startWidth?: number } | undefined;
  let frame = 0;
  let lastSizeRequest: string | undefined;

  function standalone() {
    const group = dock.getPanel(explorerId)?.group;
    if (group?.panels.length === 1 && group.api.location.type === "grid") return group;
  }

  function spaceFor(group: DockviewGroupPanel) {
    const { root, orientation } = dock.toJSON().grid;
    // Horizontal splits add up their minimum widths. Vertical splits share their width.
    function measure(node: Grid["root"], horizontal: boolean): ExplorerSpace {
      if (node.type === "leaf") {
        const leaf = node.data as SerializedDockviewGroup["group"];
        const containsExplorer = leaf.id === group.id;
        const minimum = containsExplorer ? preferredWidth : node.visible === false ? 0 : (dock.getGroup(leaf.id)?.minimumWidth ?? 0);
        return { minimum, containsExplorer, beside: false, shape: [leaf.id, node.visible, leaf.views, minimum] };
      }
      const children = (node.data as Grid["root"][]).map(child => measure(child, !horizontal));
      const containsExplorer = children.some(child => child.containsExplorer);
      return {
        minimum: horizontal ? children.reduce((total, child) => total + child.minimum, 0) : Math.max(0, ...children.map(child => child.minimum)),
        containsExplorer,
        beside: children.some(child => child.beside) || (horizontal && containsExplorer && children.some(child => !child.containsExplorer && child.minimum > 0)),
        shape: [horizontal, ...children.map(child => child.shape)],
      };
    }
    const { minimum, beside, shape } = measure(root, orientation === "HORIZONTAL");
    return { minimum, beside, signature: JSON.stringify([viewport.clientWidth, workspace.clientHeight, shape]) };
  }

  function reconcile() {
    frame = 0;
    if (!ready() || !viewport.clientWidth || !viewport.clientHeight || drag || document.fullscreenElement ||
      workspace.querySelector("[data-fullscreen-pending]")) return;
    const group = standalone();
    if (automaticGroup && automaticGroup !== group) {
      windows.expand(automaticGroup);
      automaticGroup = undefined;
    }
    if (!group || (!group.api.isVisible && !automaticGroup)) return;
    const { minimum, beside, signature } = spaceFor(group);
    const fits = !beside || minimum <= viewport.clientWidth;
    if (manualExpansion !== signature) manualExpansion = undefined;
    if (!fits && !manualExpansion) {
      if (!automaticGroup) {
        automaticGroup = group;
        windows.collapse(group, false);
        save();
      }
      lastSizeRequest = undefined;
      return;
    }
    if (automaticGroup) {
      automaticGroup = undefined;
      windows.expand(group);
    }
    if (!beside || Math.abs(group.api.width - preferredWidth) <= 1) {
      lastSizeRequest = undefined;
      return;
    }
    const request = JSON.stringify([signature, group.api.width]);
    if (request === lastSizeRequest) return;
    lastSizeRequest = request;
    group.api.setSize({ width: preferredWidth });
  }

  function update() {
    if (!frame) frame = requestAnimationFrame(reconcile);
  }
  function manualExpand(group: DockviewGroupPanel) {
    if (group !== standalone()) return;
    automaticGroup = undefined;
    manualExpansion = spaceFor(group).signature;
    update();
  }
  function pointerDown(event: PointerEvent) {
    if (event.button !== 0 || !(event.target instanceof HTMLElement) || !event.target.matches(".dv-sash:not(.dv-disabled)")) return;
    drag = { pointerId: event.pointerId };
    const group = standalone();
    if (!group?.api.isVisible || !event.target.matches(".dv-horizontal > .dv-sash-container > .dv-sash")) return;
    const { left, right, top, bottom } = group.element.getBoundingClientRect();
    if (event.clientY >= top && event.clientY <= bottom &&
      Math.min(Math.abs(event.clientX - left), Math.abs(event.clientX - right)) <= 4) drag.startWidth = group.api.width;
  }
  function manualResize(group: DockviewGroupPanel, previousWidth: number, previousHeight: number) {
    if (group.api.width === previousWidth && group.api.height === previousHeight) return;
    if (group === standalone() && group.api.width !== previousWidth && group.api.width >= explorerMinimumWidth) preferredWidth = group.api.width;
    manualExpansion = undefined;
    update();
  }
  function finishDrag(event: PointerEvent) {
    if (drag?.pointerId !== event.pointerId) return;
    const group = standalone();
    if (group && drag.startWidth !== undefined) manualResize(group, drag.startWidth, group.api.height);
    drag = undefined;
    manualExpansion = undefined;
    update();
    save();
  }
  const observer = new ResizeObserver(update);
  observer.observe(viewport);
  viewport.addEventListener("pointerdown", pointerDown, true);
  window.addEventListener("pointerup", finishDrag, true);
  window.addEventListener("pointercancel", finishDrag, true);
  return {
    get preferredWidth() { return preferredWidth; },
    get automaticallyCollapsed() { return !!automaticGroup; },
    restore(width?: number, wasAutomaticallyCollapsed?: boolean) {
      if (typeof width === "number" && Number.isFinite(width) && width >= explorerMinimumWidth) preferredWidth = width;
      if (wasAutomaticallyCollapsed) automaticGroup = standalone();
    },
    manualExpand, manualResize, update,
    dispose() {
      cancelAnimationFrame(frame);
      observer.disconnect();
      viewport.removeEventListener("pointerdown", pointerDown, true);
      window.removeEventListener("pointerup", finishDrag, true);
      window.removeEventListener("pointercancel", finishDrag, true);
    },
  };
}
