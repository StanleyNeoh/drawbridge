import { button, element } from "./elements";
import "./context-menu.css";

export interface ContextAction { label: string; run(): void }

export function contextMenu(root: HTMLElement, point: { x: number; y: number }, label: string,
  actions: readonly ContextAction[], restoreFocus?: () => void) {
  if (!actions.length) return;
  document.querySelector<HTMLElement>(".wb-context-menu:popover-open")?.hidePopover();
  const menu = element("div", "wb-context-menu");
  menu.popover = "auto";
  menu.setAttribute("role", "menu");
  menu.setAttribute("aria-label", label);
  const items = actions.map(action => {
    const item = button(action.label, () => { menu.hidePopover(); action.run(); });
    item.setAttribute("role", "menuitem");
    item.tabIndex = -1;
    return item;
  });
  menu.append(...items);
  root.append(menu);
  menu.addEventListener("toggle", event => { if (event.newState === "closed") menu.remove(); });
  menu.addEventListener("keydown", event => {
    const index = items.indexOf(document.activeElement as HTMLButtonElement);
    let next: number;
    switch (event.key) {
      case "ArrowDown": next = (index + 1) % items.length; break;
      case "ArrowUp": next = (index - 1 + items.length) % items.length; break;
      case "Home": next = 0; break;
      case "End": next = items.length - 1; break;
      case "Escape":
      case "Tab":
        event.preventDefault();
        menu.hidePopover();
        restoreFocus?.();
        return;
      default: return;
    }
    event.preventDefault();
    items[next].focus();
  });
  menu.showPopover();
  placePopover(menu, point);
  items[0].focus({ preventScroll: true });
}

export function contextPoint(event: MouseEvent) {
  if (event.clientX || event.clientY) return { x: event.clientX, y: event.clientY };
  const target = event.target instanceof Element ? event.target.getBoundingClientRect() : undefined;
  return { x: target?.left ?? 0, y: target?.bottom ?? 0 };
}

export function contextKey(event: KeyboardEvent) {
  return event.key === "ContextMenu" || (event.shiftKey && event.key === "F10");
}

export function placePopover(node: HTMLElement, { x, y }: { x: number; y: number }) {
  const { width, height } = node.getBoundingClientRect();
  node.style.left = Math.max(4, Math.min(x, innerWidth - width - 4)) + "px";
  node.style.top = Math.max(4, Math.min(y, innerHeight - height - 4)) + "px";
}
