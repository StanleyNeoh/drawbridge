import type { DockviewApi, DockviewGroupPanel } from "dockview";
import { button, iconButton, labelIconButton, setButtonIcon } from "./elements";
import { mountIconTooltips } from "./icon-tooltip";
import { dockableTitleBar } from "./window-heading";

export const entryWindowUrl = new URL("popout.html", document.baseURI).href;

export function entryWindowControls(group: DockviewGroupPanel, api: () => DockviewApi,
  collapseDocked: (group: DockviewGroupPanel) => void, report: (message: string) => void) {
  let collapsedBounds: ReturnType<Window["drawbridgePanels"]["bounds"]> = null;
  const collapse = iconButton("Collapse panel", "arrow-up", () => {
    if (group.element.ownerDocument.fullscreenElement === group.element) return;
    if (group.api.location.type !== "popout") { collapseDocked(group); return; }
    if (collapsedBounds) { expandDetached(); return; }
    const name = group.api.getWindow().name;
    collapsedBounds = window.drawbridgePanels.bounds(name);
    if (!collapsedBounds) return;
    group.element.setAttribute("data-window-collapsed", "");
    window.drawbridgePanels.changeBounds(name, { ...collapsedBounds, height: 150 });
    update();
  });
  function expandDetached() {
    if (!collapsedBounds) return;
    window.drawbridgePanels.changeBounds(group.api.getWindow().name, collapsedBounds);
    collapsedBounds = null;
    group.element.removeAttribute("data-window-collapsed");
    update();
  }
  const location = iconButton("Detach panel", "detach", async () => {
    const owner = group.element.ownerDocument;
    const focused = owner.activeElement;
    const restoreFocus = () => {
      if (focused instanceof HTMLElement && focused.isConnected && focused.ownerDocument !== owner) focused.focus({ preventScroll: true });
    };
    if (owner.fullscreenElement) await owner.exitFullscreen();
    if (group.api.location.type === "popout") {
      expandDetached();
      group.api.getWindow().close();
      queueMicrotask(restoreFocus);
      return;
    }
    location.disabled = true;
    const before = group.element.getBoundingClientRect();
    try {
      const opened = await api().addPopoutGroup(group, { position: {
        left: window.screenX + before.left, top: window.screenY + before.top,
        width: Math.max(460, before.width), height: Math.max(360, before.height),
      } });
      if (!opened) report("Could not detach the window.");
      else restoreFocus();
    } catch (error) { report(String(error)); }
    finally { location.disabled = false; }
  });
  location.addEventListener("mousedown", event => event.preventDefault());
  function close() {
    const owner = group.element.ownerDocument;
    if (owner.fullscreenElement) void owner.exitFullscreen().catch(() => {});
    group.api.close();
  }
  const titleBar = dockableTitleBar(group.element, { close, collapse, location, report });
  function update() {
    const detached = group.api.location.type === "popout";
    labelIconButton(location, detached ? "Dock panel" : "Detach panel");
    setButtonIcon(location, detached ? "dock" : "detach");
    labelIconButton(collapse, collapsedBounds ? "Expand panel" : "Collapse panel");
    setButtonIcon(collapse, collapsedBounds ? "arrow-down" : "arrow-up");
    collapse.setAttribute("aria-expanded", String(!collapsedBounds));
    titleBar.fullscreen.disabled = !!collapsedBounds;
  }
  let releaseTabs: (() => void) | undefined;
  let disposed = false;
  const subscription = group.api.onDidLocationChange(update);
  return { element: titleBar.controls, init() {
    update();
    queueMicrotask(() => {
      if (disposed) return;
      const header = group.element.querySelector<HTMLElement>(".dv-tabs-and-actions-container");
      const tabs = header?.querySelector<HTMLElement>(".dv-tabs-container");
      if (header && tabs) releaseTabs = titleBar.bindTabs(header, tabs);
    });
  }, dispose() {
    disposed = true;
    releaseTabs?.();
    subscription.dispose();
  } };
}

export function mountEntryWindows(api: DockviewApi, rail: HTMLElement, save: () => void, mountWorkbench: (host: HTMLElement) => () => void,
  onManualExpand?: (group: DockviewGroupPanel) => void) {
  const mounted = new Map<string, () => void>();
  const added = api.onDidAddPopoutGroup(({ id, window: child }) => {
    const doc = child.document;
    doc.body.classList.add("wb-entry-window-body");
    const host = doc.getElementById("dv-popout-window")!;
    host.classList.add("db-workbench", "wb-entry-window", "wb-dock-theme");
    const syncTheme = () => { doc.documentElement.dataset.theme = document.documentElement.dataset.theme; };
    syncTheme();
    const theme = new MutationObserver(syncTheme);
    theme.observe(document.documentElement, { attributeFilter: ["data-theme"] });
    const releaseTooltips = mountIconTooltips(doc);
    const releaseWorkbench = mountWorkbench(host);
    mounted.set(id, () => { releaseTooltips(); releaseWorkbench(); theme.disconnect(); });
  });
  const removed = api.onDidRemovePopoutGroup(({ id }) => { mounted.get(id)?.(); mounted.delete(id); });
  const collapsed = new Map<DockviewGroupPanel, HTMLButtonElement>();
  const groupRemoved = api.onDidRemoveGroup(group => removeCollapsed(group));
  function removeCollapsed(group: DockviewGroupPanel) {
    const restore = collapsed.get(group);
    if (!restore) return false;
    restore.remove();
    group.element.hidden = false;
    collapsed.delete(group);
    rail.hidden = !collapsed.size;
    return true;
  }
  function expand(group: DockviewGroupPanel, focus = false) {
    if (!removeCollapsed(group)) return;
    group.api.setVisible(true);
    if (focus) {
      onManualExpand?.(group);
      group.activePanel?.api.setActive();
      group.activePanel?.focus();
    }
    save();
  }
  function collapse(group: DockviewGroupPanel, focus = true) {
    if (collapsed.has(group)) return;
    const hadFocus = group.element.contains(group.element.ownerDocument.activeElement);
    const restore = button("", () => expand(group, true), "wb-button wb-collapsed-window");
    restore.setAttribute("aria-expanded", "false");
    rail.append(restore);
    rail.hidden = false;
    collapsed.set(group, restore);
    refreshTitles();
    if (group.api.isVisible) group.api.setVisible(false);
    group.element.hidden = true;
    if (focus || hadFocus) restore.focus();
    if (focus) save();
  }
  function refreshTitles() {
    for (const [group, restore] of collapsed) {
      const title = group.activePanel?.title ?? group.panels[0]?.title ?? "Window";
      restore.textContent = title;
      restore.setAttribute("aria-label", "Expand " + title);
    }
  }
  return {
    collapse, expand, refreshTitles,
    collapsedIds: () => [...collapsed.keys()].map(group => group.id),
    restore(ids?: string[]) {
      if (!Array.isArray(ids)) return;
      for (const group of api.groups) if (ids.includes(group.id) && group.api.location.type === "grid") collapse(group, false);
    },
    dispose() {
      added.dispose();
      removed.dispose();
      groupRemoved.dispose();
      for (const release of mounted.values()) release();
      mounted.clear();
    },
  };
}
