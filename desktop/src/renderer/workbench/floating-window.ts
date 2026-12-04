import { element, iconButton } from "./elements";

export function windowHeading(title: string, close: () => void) {
  const header = element("header", "wb-overlay-header");
  const dismiss = iconButton("Close", "close", close);
  header.append(element("h2", "wb-bar-title", title), dismiss);
  return header;
}

export function floatingWindow(root: HTMLElement, title: string, className: string, onClose?: () => void) {
  const owner = root.closest<HTMLElement>(".db-workbench") ?? root;
  const previous = document.activeElement;
  const dialog = element("dialog", `wb-note-dialog wb-floating-window ${className}`);
  dialog.setAttribute("aria-label", title);
  const header = windowHeading(title, () => dialog.close());
  dialog.append(header);
  const lifetime = new AbortController();
  const listeners = { signal: lifetime.signal };
  let drag: { id: number; x: number; y: number } | undefined;

  function front() {
    owner.querySelector(".wb-floating-window[data-front]")?.removeAttribute("data-front");
    dialog.dataset.front = "";
  }

  function move(left: number, top: number) {
    const { width, height } = dialog.getBoundingClientRect();
    dialog.style.left = `${Math.max(0, Math.min(left, innerWidth - width))}px`;
    dialog.style.top = `${Math.max(0, Math.min(top, innerHeight - height))}px`;
    dialog.style.margin = "0";
    dialog.style.right = "auto";
    dialog.style.bottom = "auto";
    constrainSize();
  }

  function constrainSize() {
    const { left, top } = dialog.getBoundingClientRect();
    dialog.style.maxWidth = `${Math.max(0, innerWidth - left)}px`;
    dialog.style.maxHeight = `${Math.max(0, innerHeight - top)}px`;
  }

  header.addEventListener("pointerdown", event => {
    if (event.button !== 0 || (event.target as Element).closest("button")) return;
    event.preventDefault();
    const { left, top } = dialog.getBoundingClientRect();
    drag = { id: event.pointerId, x: event.clientX - left, y: event.clientY - top };
    header.setPointerCapture(event.pointerId);
  });
  header.addEventListener("pointermove", event => {
    if (drag?.id === event.pointerId) move(event.clientX - drag.x, event.clientY - drag.y);
  });
  header.addEventListener("lostpointercapture", () => { drag = undefined; });
  dialog.addEventListener("pointerdown", front);
  dialog.addEventListener("focusin", front);
  document.addEventListener("keydown", event => {
    if (event.key !== "Escape" || event.defaultPrevented || !dialog.open || !dialog.hasAttribute("data-front") ||
      document.querySelector("dialog:modal, [role='menu'][data-state='open']")) return;
    event.preventDefault();
    dialog.close();
  }, listeners);
  window.addEventListener("resize", () => {
    dialog.style.removeProperty("max-width");
    dialog.style.removeProperty("max-height");
    const { left, top } = dialog.getBoundingClientRect();
    move(left, top);
  }, listeners);
  dialog.addEventListener("close", () => {
    const restoreFocus = dialog.contains(document.activeElement) || document.activeElement === document.body;
    lifetime.abort();
    dialog.remove();
    if (!owner.querySelector(".wb-floating-window[data-front]"))
      [...owner.querySelectorAll<HTMLElement>(".wb-floating-window[open]")].at(-1)?.setAttribute("data-front", "");
    if (restoreFocus && previous instanceof HTMLElement && previous.isConnected) previous.focus({ preventScroll: true });
    onClose?.();
  }, { once: true });

  owner.append(dialog);
  return { dialog, show() { dialog.show(); front(); } };
}
