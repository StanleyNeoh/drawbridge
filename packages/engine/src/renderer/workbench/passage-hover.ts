import "./passage-hover.css";
import { watchPanelDocument } from "./panel-document";

export function passageHover(panel: HTMLElement) {
  const preview = document.createElement("div");
  preview.className = "wb-passage-preview";
  preview.setAttribute("role", "tooltip");
  const hide = () => preview.remove();
  const ownerEvents = watchPanelDocument(panel, owner => {
    const view = owner.defaultView;
    owner.addEventListener("scroll", hide, true);
    view?.addEventListener("blur", hide);
    return () => { hide(); owner.removeEventListener("scroll", hide, true); view?.removeEventListener("blur", hide); };
  });
  panel.addEventListener("pointerleave", hide);
  panel.addEventListener("pointerdown", hide);
  return {
    show(text: string, x: number, y: number) {
      ownerEvents.refresh();
      if (!text) { hide(); return; }
      if (preview.textContent !== text) preview.textContent = text;
      if (!preview.isConnected) panel.ownerDocument.body.append(preview);
      const { innerWidth, innerHeight } = panel.ownerDocument.defaultView!;
      const bounds = preview.getBoundingClientRect();
      const left = Math.max(4, Math.min(x + 12, innerWidth - bounds.width - 4));
      const top = y + 16 + bounds.height <= innerHeight ? y + 16 : Math.max(4, y - bounds.height - 8);
      preview.style.left = left + "px";
      preview.style.top = top + "px";
    },
    hide,
    refreshDocument: ownerEvents.refresh,
    dispose() {
      hide();
      ownerEvents.dispose();
      panel.removeEventListener("pointerleave", hide);
      panel.removeEventListener("pointerdown", hide);
    },
  };
}
