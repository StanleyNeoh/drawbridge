import "./passage-hover.css";

export function passageHover(panel: HTMLElement) {
  const preview = document.createElement("div");
  preview.className = "wb-passage-preview";
  preview.setAttribute("role", "tooltip");
  const hide = () => preview.remove();
  document.addEventListener("scroll", hide, true);
  window.addEventListener("blur", hide);
  panel.addEventListener("pointerleave", hide);
  panel.addEventListener("pointerdown", hide);
  return {
    show(text: string, x: number, y: number) {
      if (!text) { hide(); return; }
      if (preview.textContent !== text) preview.textContent = text;
      if (!preview.isConnected) document.body.append(preview);
      const bounds = preview.getBoundingClientRect();
      const left = Math.max(4, Math.min(x + 12, innerWidth - bounds.width - 4));
      const top = y + 16 + bounds.height <= innerHeight ? y + 16 : Math.max(4, y - bounds.height - 8);
      preview.style.left = left + "px";
      preview.style.top = top + "px";
    },
    hide,
    dispose() {
      hide();
      document.removeEventListener("scroll", hide, true);
      window.removeEventListener("blur", hide);
      panel.removeEventListener("pointerleave", hide);
      panel.removeEventListener("pointerdown", hide);
    },
  };
}
