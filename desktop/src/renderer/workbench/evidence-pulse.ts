export const evidencePulseDuration = 3000;
let clearPulse: (() => void) | undefined;

export function pulseRange(range: Range) {
  clearPulse?.();
  const owner = range.commonAncestorContainer;
  const element = owner instanceof HTMLElement ? owner : owner.parentElement;
  if (!element) return;
  CSS.highlights.set("wb-evidence-pulse", new Highlight(range));
  element.classList.add("wb-range-pulsing");
  const timer = setTimeout(() => clearPulse?.(), evidencePulseDuration);
  clearPulse = () => {
    clearTimeout(timer);
    CSS.highlights.delete("wb-evidence-pulse");
    element.classList.remove("wb-range-pulsing");
    clearPulse = undefined;
  };
}
