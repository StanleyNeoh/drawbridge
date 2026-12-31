import { MenuItem, MenuList } from "@fluentui/react-components";
import { flushSync } from "react-dom";
import { mountFluentSurface } from "../components/fluent/theme";
import { element } from "./elements";
import { eventElement } from "./selection";
import "./context-menu.css";

export interface ContextAction { label: string; run(): void; disabledReason?: string }

export function showContextMenu(root: HTMLElement, event: MouseEvent, label: string, actions: readonly ContextAction[], trigger?: HTMLElement) {
  event.preventDefault();
  event.stopPropagation();
  const restore = trigger ?? eventElement(event.currentTarget) ?? root.ownerDocument.activeElement;
  contextMenu(root, contextPoint(event), label, actions, () => {
    if (restore?.isConnected && "focus" in restore && typeof restore.focus === "function") restore.focus({ preventScroll: true });
  });
}

export function contextMenu(root: HTMLElement, point: { x: number; y: number }, label: string,
  actions: readonly ContextAction[], restoreFocus?: () => void, takeFocus = true) {
  if (!actions.length) return;
  const doc = root.ownerDocument;
  const open = doc.querySelector<HTMLElement>(".wb-context-menu:popover-open");
  // A selectionchange triggered by right-click can complete after the explicit menu opens.
  if (!takeFocus && open && !open.hasAttribute("data-automatic-selection")) return;
  open?.hidePopover();
  const menu = element("div", "wb-context-menu");
  // Firefox and WebKit can light-dismiss a fresh auto popover on the
  // pointerup that finishes a right-click. Explicit menus instead dismiss on
  // the next outside press. Passive selection menus keep native dismissal.
  menu.popover = takeFocus ? "manual" : "auto";
  if (!takeFocus) menu.dataset.automaticSelection = "";
  root.append(menu);
  const surface = mountFluentSurface(menu);
  flushSync(() => surface.render(<MenuList aria-label={label}>
    {actions.map((action, index) => <MenuItem key={index} disabled={!!action.disabledReason}
      title={action.disabledReason} aria-description={action.disabledReason}
      onClick={() => { menu.hidePopover(); action.run(); }}>{action.label}</MenuItem>)}
  </MenuList>));
  menu.addEventListener("toggle", event => {
    if (event.newState === "closed") { surface.dispose(); menu.remove(); }
  });
  bindMenuNavigation(menu, restoreFocus);
  menu.showPopover();
  placePopover(menu, point);
  if (takeFocus) {
    const outside = (event: Event) => {
      if (menu.contains(event.target as Node)) return;
      if (menu.matches(":popover-open")) menu.hidePopover();
      doc.removeEventListener("pointerdown", outside, true);
    };
    doc.addEventListener("pointerdown", outside, true);
    menu.addEventListener("beforetoggle", () => doc.removeEventListener("pointerdown", outside, true), { once: true });
    menu.querySelector<HTMLElement>('[role="menuitem"]')?.focus({ preventScroll: true });
  }
  else {
    const prior = doc.activeElement;
    const enter = (event: KeyboardEvent) => {
      if (!menu.matches(":popover-open") || doc.activeElement !== prior || event.defaultPrevented ||
          event.altKey || event.ctrlKey || event.metaKey || event.shiftKey ||
          (event.key !== "ArrowDown" && event.key !== "ArrowUp")) return;
      const items = menu.querySelectorAll<HTMLElement>('[role="menuitem"]');
      const item = event.key === "ArrowDown" ? items[0] : items[items.length - 1];
      if (item) { event.preventDefault(); event.stopPropagation(); item.focus(); }
    };
    doc.addEventListener("keydown", enter, true);
    menu.addEventListener("toggle", event => { if (event.newState === "closed") doc.removeEventListener("keydown", enter, true); });
  }
}

function bindMenuNavigation(menu: HTMLElement, restoreFocus?: () => void) {
  menu.addEventListener("keydown", event => {
    const items = [...menu.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')];
    const index = items.indexOf(menu.ownerDocument.activeElement as HTMLButtonElement);
    if (!items.length) return;
    let next: number;
    switch (event.key) {
      case "ArrowDown": next = (index + 1) % items.length; break;
      case "ArrowUp": next = index < 0 ? items.length - 1 : (index - 1 + items.length) % items.length; break;
      case "Home": next = 0; break;
      case "End": next = items.length - 1; break;
      case "Escape":
      case "Tab":
        if (event.key === "Escape") event.preventDefault();
        menu.hidePopover();
        restoreFocus?.();
        return;
      default: return;
    }
    event.preventDefault();
    event.stopPropagation();
    items[next].focus();
  });
}

export function contextPoint(event: MouseEvent) {
  if (event.clientX || event.clientY) return { x: event.clientX, y: event.clientY };
  const target = eventElement(event.target)?.getBoundingClientRect();
  return { x: target?.left ?? 0, y: target?.bottom ?? 0 };
}

export function contextKey(event: KeyboardEvent) {
  return event.key === "ContextMenu" || (event.shiftKey && event.key === "F10");
}

export function placePopover(node: HTMLElement, { x, y }: { x: number; y: number }) {
  const { width, height } = node.getBoundingClientRect();
  const { innerWidth, innerHeight } = node.ownerDocument.defaultView!;
  node.style.left = Math.max(4, Math.min(x, innerWidth - width - 4)) + "px";
  node.style.top = Math.max(4, Math.min(y, innerHeight - height - 4)) + "px";
}
