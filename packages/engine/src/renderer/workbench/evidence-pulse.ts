import { eventElement } from "./selection";

export const evidencePulseDuration = 3000;
let clearPulse: (() => void) | undefined;

export function pulseRange(range: Range) {
  clearPulse?.();
  const owner = range.commonAncestorContainer;
  const element = eventElement(owner) ?? owner.parentElement;
  if (!element) return;
  const view = element.ownerDocument.defaultView as typeof window | null;
  if (!view) return;
  view.CSS.highlights.set("wb-evidence-pulse", new view.Highlight(range));
  element.classList.add("wb-range-pulsing");
  const timer = setTimeout(() => clearPulse?.(), evidencePulseDuration);
  clearPulse = () => {
    clearTimeout(timer);
    view.CSS.highlights.delete("wb-evidence-pulse");
    element.classList.remove("wb-range-pulsing");
    clearPulse = undefined;
  };
}
