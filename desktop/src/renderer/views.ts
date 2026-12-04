import { bindMenuNavigation, placePopover } from "./workbench/context-menu";
import { button } from "./workbench/elements";

type View = {
  label: string;
  show(): void;
  available?(): boolean;
};

export function mountHeaderMenu(trigger: HTMLButtonElement, menu: HTMLElement) {
  const views: View[] = [];
  const availableViews = () => views.filter(view => view.available?.() ?? true);

  function refresh() {
    trigger.hidden = availableViews().length === 0;
    if (menu.matches(":popover-open")) menu.hidePopover();
  }

  menu.addEventListener("beforetoggle", event => {
    if (event.newState !== "open") return;
    const entries = availableViews();
    if (!entries.length) { event.preventDefault(); return; }
    menu.replaceChildren(...entries.map(view => {
      const option = button(view.label, () => { menu.hidePopover(); view.show(); });
      option.setAttribute("role", "menuitem");
      option.tabIndex = -1;
      return option;
    }));
  });
  menu.addEventListener("toggle", event => {
    const open = event.newState === "open";
    trigger.setAttribute("aria-expanded", String(open));
    if (!open) return;
    const anchor = trigger.getBoundingClientRect();
    placePopover(menu, { x: anchor.left, y: anchor.bottom + 4 });
    menu.querySelector("button")?.focus({ preventScroll: true });
  });
  bindMenuNavigation(menu, () => trigger.focus({ preventScroll: true }));

  return {
    register(view: View) { views.push(view); refresh(); },
    refresh,
  };
}
