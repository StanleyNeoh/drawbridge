import { button, element, iconButton, labelIconButton, setButtonIcon } from "./elements";
import { mountIconTooltips } from "./icon-tooltip";
import { dockableTitleBar } from "./window-heading";
import "./workbench-panel.css";

type Edge = "left" | "right" | "top" | "bottom";
type Point = { x: number; y: number };
type Bounds = Point & { width: number; height: number };
type PanelDrag = {
  id: number;
  start: Point;
  grip: number;
  workspace: Bounds;
  detached: Bounds | null;
  startEdge?: Edge;
  outside: boolean;
  drop?: { cursor: Point; edge?: Edge };
};
type Options = {
  title: string;
  className?: string;
  defaultEdge?: Edge;
  onClose?(): void;
};

declare global {
  interface Window {
    drawbridgePanels: {
      bounds(name?: string): Bounds | null;
      changeBounds(name: string, bounds: Bounds): void;
      focus(name: string): void;
    };
  }
}

const edges: Edge[] = ["left", "right", "top", "bottom"];
const collapseIcon: Record<Edge, string> = { left: "arrow-left", right: "arrow-right", top: "arrow-up", bottom: "arrow-down" };
const layouts = new WeakMap<HTMLElement, ReturnType<typeof mountWorkbenchPanels>>();
const panelOwners = new WeakMap<HTMLElement, HTMLElement>();
const windowOwners = new WeakMap<Document, HTMLElement>();

export function registerWorkbenchWindow(doc: Document, workspace: HTMLElement) {
  windowOwners.set(doc, workspace);
  return () => windowOwners.delete(doc);
}

function side(edge: Edge) {
  return edge === "left" || edge === "right";
}

export function mountWorkbenchPanels(workspace: HTMLElement, center: HTMLElement) {
  const area = element("div", "wb-panel-layout");
  const slots = new Map(edges.map(edge => {
    const slot = element("div", "wb-panel-slot");
    slot.dataset.edge = edge;
    area.append(slot);
    return [edge, slot] as const;
  }));
  area.append(center);
  center.classList.add("wb-panel-center");
  const releases = new Set<() => void>();

  function screenBounds(): Bounds {
    const bounds = area.getBoundingClientRect();
    const origin = window.drawbridgePanels.bounds();
    return { x: (origin?.x ?? window.screenX) + bounds.left, y: (origin?.y ?? window.screenY) + bounds.top,
      width: bounds.width, height: bounds.height };
  }

  const result = {
    area, slots, screenBounds, releases,
    dispose() {
      for (const close of releases) close();
      layouts.delete(workspace);
    },
  };
  layouts.set(workspace, result);
  return result;
}

function dockingTarget({ x, y }: Point, bounds: Bounds) {
  if (!bounds.width || !bounds.height) return;
  const horizontal = (x - bounds.x) / bounds.width;
  const vertical = (y - bounds.y) / bounds.height;
  if (horizontal < 0 || horizontal >= 1 || vertical < 0 || vertical >= 1) return;
  const distances = { left: horizontal, right: 1 - horizontal, top: vertical, bottom: 1 - vertical };
  const edge = edges.reduce((nearer, edge) => distances[edge] < distances[nearer] ? edge : nearer);
  return { edge, nearEdge: distances[edge] <= .2 };
}

/** The content element stays mounted as it moves between the workbench and a desktop window. */
export function workbenchPanel(trigger: HTMLElement, { title, className, defaultEdge, onClose }: Options) {
  const parent = trigger.closest<HTMLElement>(".wb-workbench-panel");
  const workspace = parent && panelOwners.get(parent) ||
    windowOwners.get(trigger.ownerDocument) || trigger.closest<HTMLElement>(".db-workbench");
  const layout = workspace && layouts.get(workspace);
  if (!workspace || !layout) throw new Error("The workbench panel layout is unavailable.");
  const { slots, area, screenBounds, releases } = layout;
  const panel = element("section", ["wb-workbench-panel", className].filter(Boolean).join(" "));
  panel.setAttribute("role", "dialog");
  panel.setAttribute("aria-label", title);
  panel.tabIndex = -1;
  panelOwners.set(panel, workspace);
  const location = iconButton("Dock panel", "dock", async () => {
    const owner = panel.ownerDocument;
    if (owner.fullscreenElement === panel) await owner.exitFullscreen();
    if (popup) dock(edge ?? defaultEdge ?? "right");
    else detach();
  });
  const collapse = iconButton("Collapse " + title, "arrow-left", collapsePanel);
  collapse.hidden = true;
  collapse.setAttribute("aria-expanded", "true");
  const heading = dockableTitleBar(panel, { close, collapse, location }).heading(title);
  const content = element("div", "wb-panel-content");
  content.id = "panel-content-" + crypto.randomUUID();
  collapse.setAttribute("aria-controls", content.id);
  const tab = button(title, focus, "wb-panel-tab");
  tab.hidden = true;
  tab.setAttribute("aria-label", "Expand " + title);
  tab.setAttribute("aria-expanded", "false");
  tab.setAttribute("aria-controls", content.id);
  const resize = element("div", "wb-panel-resize");
  resize.setAttribute("aria-hidden", "true");
  panel.append(heading, content, resize, tab);
  let popup: Window | undefined;
  let popupName: string | undefined;
  let previous: Element | null = null;
  let edge: Edge | undefined;
  let open = false;
  let width = 680;
  let height = 540;
  let restoreCollapsedScroll: (() => void) | undefined;
  let drag: PanelDrag | undefined;
  let sizing: { id: number; start: Point; detached: Bounds | null; docked: number } | undefined;

  function rememberScroll() {
    const scrolled = [panel, ...panel.querySelectorAll<HTMLElement>("*")].flatMap(node =>
      node.scrollLeft || node.scrollTop ? [{ node, left: node.scrollLeft, top: node.scrollTop }] : []);
    return () => {
      for (const { node, left, top } of scrolled) { node.scrollLeft = left; node.scrollTop = top; }
    };
  }

  function setCollapsed(collapsed: boolean) {
    panel.toggleAttribute("data-collapsed", collapsed);
    heading.hidden = content.hidden = resize.hidden = collapsed;
    tab.hidden = !collapsed;
  }

  function collapsePanel() {
    if (!edge || popup || restoreCollapsedScroll || panel.ownerDocument.fullscreenElement === panel) return;
    restoreCollapsedScroll = rememberScroll();
    setCollapsed(true);
    tab.focus({ preventScroll: true });
  }

  function expandPanel() {
    if (!restoreCollapsedScroll) return;
    setCollapsed(false);
    restoreCollapsedScroll();
    restoreCollapsedScroll = undefined;
  }

  function transfer(destination: HTMLElement, focusPanel = true) {
    const focused = panel.ownerDocument.activeElement;
    const restore = focused instanceof HTMLElement && panel.contains(focused) ? focused : panel;
    const restoreScroll = rememberScroll();
    destination.append(panel);
    if (focusPanel || restore !== panel) restore.focus({ preventScroll: true });
    restoreScroll();
  }

  function dock(target: Edge, focusPanel = true) {
    const detached = popup;
    const bounds = popupName && window.drawbridgePanels.bounds(popupName);
    if (bounds) {
      width = bounds.width;
      height = bounds.height;
    }
    popup = undefined;
    popupName = undefined;
    edge = target;
    panel.dataset.edge = target;
    setButtonIcon(collapse, collapseIcon[target]);
    collapse.hidden = false;
    setButtonIcon(location, "detach");
    labelIconButton(location, "Detach panel");
    transfer(slots.get(target)!, focusPanel);
    if (detached) {
      detached.close();
      window.focus();
    }
  }

  function detach(point?: Point) {
    const left = point?.x ?? window.screenX + Math.max(24, (window.outerWidth - width) / 2);
    const top = point?.y ?? window.screenY + Math.max(24, (window.outerHeight - height) / 2);
    const name = "drawbridge-panel-" + crypto.randomUUID();
    const child = window.open("about:blank", name,
      `popup,width=${width},height=${height},left=${Math.round(left)},top=${Math.round(top)}`);
    if (!child) {
      if (!edge) dock(defaultEdge ?? "right");
      return;
    }
    popup = child;
    popupName = name;
    const doc = child.document;
    doc.title = title + " · Drawbridge";
    doc.documentElement.lang = document.documentElement.lang;
    doc.documentElement.dataset.theme = document.documentElement.dataset.theme;
    for (const stylesheet of document.querySelectorAll<HTMLLinkElement>("link[rel='stylesheet']")) {
      const link = doc.importNode(stylesheet, true);
      link.href = stylesheet.href;
      doc.head.append(link);
    }
    const theme = new MutationObserver(() => { doc.documentElement.dataset.theme = document.documentElement.dataset.theme; });
    theme.observe(document.documentElement, { attributeFilter: ["data-theme"] });
    const host = doc.createElement("div");
    host.className = "db-workbench wb-panel-window";
    doc.body.classList.add("wb-panel-window-body");
    doc.body.append(host);
    const unmountTooltips = mountIconTooltips(doc);
    delete panel.dataset.edge;
    collapse.hidden = true;
    setButtonIcon(location, "dock");
    labelIconButton(location, "Dock panel");
    transfer(host);
    child.addEventListener("pagehide", () => {
      unmountTooltips();
      theme.disconnect();
      if (popup === child) {
        popup = undefined;
        popupName = undefined;
        close();
      }
    }, { once: true });
    child.focus();
  }

  function show({ focus: focusPanel = true } = {}) {
    if (open) { if (focusPanel) focus(); return; }
    previous = focusPanel ? trigger.ownerDocument.activeElement : null;
    open = true;
    releases.add(close);
    if (defaultEdge) dock(defaultEdge, focusPanel);
    else detach();
  }

  function close() {
    if (!open) return;
    open = false;
    releases.delete(close);
    const detached = popup;
    popup = undefined;
    popupName = undefined;
    delete area.dataset.dropEdge;
    expandPanel();
    panel.remove();
    detached?.close();
    onClose?.();
    if (previous instanceof HTMLElement && previous.isConnected) previous.focus({ preventScroll: true });
  }

  function focus() {
    expandPanel();
    if (popupName) window.drawbridgePanels.focus(popupName);
    panel.focus({ preventScroll: true });
  }

  function point(event: PointerEvent): Point {
    return { x: Math.round(event.screenX), y: Math.round(event.screenY) };
  }

  function dropEdge(cursor: Point, movement: PanelDrag) {
    const target = dockingTarget(cursor, movement.workspace);
    if (!target) { movement.outside = true; return; }
    if (!popup || movement.outside || target.nearEdge && target.edge !== movement.startEdge) return target.edge;
  }

  heading.addEventListener("pointerdown", event => {
    if (event.button !== 0 || panel.ownerDocument.fullscreenElement === panel || (event.target as Element).closest("button")) return;
    event.preventDefault();
    const start = point(event);
    const workspace = screenBounds();
    const target = dockingTarget(start, workspace);
    drag = { id: event.pointerId, start, workspace, detached: popupName ? window.drawbridgePanels.bounds(popupName) : null,
      grip: Math.min(event.clientX - heading.getBoundingClientRect().left, 200),
      startEdge: target?.nearEdge ? target.edge : undefined, outside: !target };
    heading.setPointerCapture(event.pointerId);
  });
  heading.addEventListener("pointermove", event => {
    if (drag?.id !== event.pointerId) return;
    const cursor = point(event);
    if (!drag.drop && Math.hypot(cursor.x - drag.start.x, cursor.y - drag.start.y) < 6) return;
    const target = dropEdge(cursor, drag);
    drag.drop = { cursor, edge: target };
    if (target) area.dataset.dropEdge = target;
    else delete area.dataset.dropEdge;
    if (popupName && drag.detached) {
      const { x, y, width, height } = drag.detached;
      window.drawbridgePanels.changeBounds(popupName,
        { x: x + cursor.x - drag.start.x, y: y + cursor.y - drag.start.y, width, height });
    }
  });
  heading.addEventListener("pointerup", event => {
    if (drag?.id !== event.pointerId || !drag.drop) return;
    const { cursor, edge: target } = drag.drop;
    if (target) dock(target);
    else if (!popup) detach({ x: cursor.x - drag.grip, y: cursor.y - 12 });
    delete area.dataset.dropEdge;
  });
  heading.addEventListener("lostpointercapture", () => { drag = undefined; delete area.dataset.dropEdge; });

  resize.addEventListener("pointerdown", event => {
    if (event.button !== 0 || panel.ownerDocument.fullscreenElement === panel) return;
    event.preventDefault();
    const bounds = panel.getBoundingClientRect();
    sizing = { id: event.pointerId, start: point(event), detached: popupName ? window.drawbridgePanels.bounds(popupName) : null,
      docked: edge && side(edge) ? bounds.width : bounds.height };
    resize.setPointerCapture(event.pointerId);
  });
  resize.addEventListener("pointermove", event => {
    if (sizing?.id !== event.pointerId) return;
    const cursor = point(event);
    const x = cursor.x - sizing.start.x, y = cursor.y - sizing.start.y;
    if (popupName && sizing.detached) {
      const { width, height } = sizing.detached;
      window.drawbridgePanels.changeBounds(popupName, { ...sizing.detached, width: Math.max(260, width + x), height: Math.max(150, height + y) });
    }
    else if (edge) {
      const delta = side(edge) ? x : y;
      const dockedSize = Math.max(110, sizing.docked + (edge === "right" || edge === "bottom" ? -delta : delta));
      panel.style.setProperty("--wb-panel-size", dockedSize + "px");
    }
  });
  resize.addEventListener("lostpointercapture", () => { sizing = undefined; });
  panel.addEventListener("keydown", event => {
    if (event.key !== "Escape" || event.defaultPrevented || panel.ownerDocument.querySelector("dialog:modal, [role='menu'][data-state='open']")) return;
    event.preventDefault();
    if (panel.ownerDocument.fullscreenElement === panel) {
      void panel.ownerDocument.exitFullscreen();
      return;
    }
    close();
  });

  return { content, show, close, focus, isOpen: () => open };
}
