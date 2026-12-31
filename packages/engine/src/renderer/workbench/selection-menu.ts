import { eventElement } from "./selection";
import { getSelectionMenuPreference, observeSelectionMenuPreference } from "./selection-menu-preference";

const automaticEvents = new WeakSet<Event>();
export function selectionMenuTakesFocus(event: Event) { return !automaticEvents.has(event); }

export function openAutomaticSelectionMenu(target: Element, point: { x: number; y: number }) {
  const Mouse = target.ownerDocument.defaultView!.MouseEvent;
  const event = new Mouse("contextmenu", { bubbles: true, cancelable: true, clientX: point.x, clientY: point.y });
  automaticEvents.add(event);
  target.dispatchEvent(event);
}

// Shared by text and region selections. The callback only opens existing actions;
// creating a Branch Node remains an explicit menu action.
export function automaticSelectionMenu(panel: HTMLElement, owner = panel.ownerDocument) {
  let pending: ReturnType<typeof setTimeout> | undefined;
  let opening: AbortController | undefined;
  let cancelOnTextSelectionChange = true;
  function cancel() {
    clearTimeout(pending);
    pending = undefined;
    opening?.abort();
    opening = undefined;
    panel.querySelector<HTMLElement>("[data-automatic-selection]:popover-open")?.hidePopover();
  }
  function changed(show?: () => void) {
    cancel();
    const preference = getSelectionMenuPreference();
    if (!show || preference === "off") return;
    pending = setTimeout(() => {
      pending = undefined;
      if (panel.isConnected && panel.getClientRects().length && !panel.closest("[hidden]")) show();
    }, preference === "immediate" ? 0 : 500);
  }
  function keydown(event: KeyboardEvent) { if (event.key === "Escape") cancel(); }
  function context(event: Event) { if (!automaticEvents.has(event)) cancel(); }
  function pointerdown(event: PointerEvent) {
    const menu = eventElement(event.target)?.closest("[data-automatic-selection]");
    if (!menu || !panel.contains(menu)) cancel();
  }
  function selectionchange() { if (!opening || cancelOnTextSelectionChange) cancel(); }
  owner.addEventListener("selectionchange", selectionchange);
  owner.addEventListener("keydown", keydown, true);
  owner.addEventListener("pointerdown", pointerdown, true);
  owner.addEventListener("contextmenu", context, true);
  owner.addEventListener("scroll", cancel, true);
  owner.defaultView?.addEventListener("blur", cancel);
  const unobserve = observeSelectionMenuPreference(cancel);
  return { changed, cancel, openingSignal(options: { cancelOnTextSelectionChange?: boolean } = {}) {
    cancel();
    opening = new AbortController();
    cancelOnTextSelectionChange = options.cancelOnTextSelectionChange !== false;
    return opening.signal;
  }, dispose() {
    cancel();
    unobserve();
    owner.removeEventListener("selectionchange", selectionchange);
    owner.removeEventListener("keydown", keydown, true);
    owner.removeEventListener("pointerdown", pointerdown, true);
    owner.removeEventListener("contextmenu", context, true);
    owner.removeEventListener("scroll", cancel, true);
    owner.defaultView?.removeEventListener("blur", cancel);
  } };
}

export function automaticTextSelectionMenu(panel: HTMLElement, menuRoot = panel) {
  const owner = panel.ownerDocument;
  const automatic = automaticSelectionMenu(menuRoot, owner);
  let dragging = false;
  function selectionChanged() {
    const selection = owner.getSelection();
    automatic.cancel();
    if (dragging || !selection?.rangeCount || selection.isCollapsed || !selection.toString().trim() ||
        !panel.contains(selection.anchorNode) || !panel.contains(selection.focusNode)) return;
    const range = selection.getRangeAt(0);
    const target = eventElement(range.startContainer) ?? range.startContainer.parentElement;
    if (!target || target.closest("input,textarea,dialog,[popover]")) return;
    automatic.changed(() => {
      const bounds = [...range.getClientRects()].at(-1) ?? range.getBoundingClientRect();
      openAutomaticSelectionMenu(target, { x: bounds.left + bounds.width / 2, y: bounds.top + bounds.height / 2 });
    });
  }
  function down(event: PointerEvent) {
    const target = eventElement(event.target);
    if (event.button === 0 && target && panel.contains(target) && !target.closest("button,input,textarea,dialog,[popover]")) dragging = true;
  }
  function up(event: PointerEvent) {
    if (event.button !== 0 || !dragging) return;
    dragging = false;
    selectionChanged();
  }
  function pointercancel() { dragging = false; automatic.cancel(); }
  owner.addEventListener("selectionchange", selectionChanged);
  owner.addEventListener("pointerdown", down);
  owner.addEventListener("pointerup", up);
  owner.addEventListener("pointercancel", pointercancel);
  owner.defaultView?.addEventListener("blur", pointercancel);
  return () => {
    automatic.dispose();
    owner.removeEventListener("selectionchange", selectionChanged);
    owner.removeEventListener("pointerdown", down);
    owner.removeEventListener("pointerup", up);
    owner.removeEventListener("pointercancel", pointercancel);
    owner.defaultView?.removeEventListener("blur", pointercancel);
  };
}
