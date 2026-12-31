import type { QuotedRange } from "../../shared/forest-contracts";

export function eventElement(target: EventTarget | null): Element | undefined {
  // Detached panels may contain elements created in another document.
  if (target && "nodeType" in target && target.nodeType === Node.ELEMENT_NODE) return target as Element;
}

export function containsPoint(rect: DOMRectReadOnly, x: number, y: number) {
  return x >= rect.left && x < rect.right && y >= rect.top && y < rect.bottom;
}

export function selectedQuote(layer: HTMLElement): QuotedRange | undefined {
  const doc = layer.ownerDocument;
  const selection = doc.getSelection();
  if (!selection?.rangeCount || selection.isCollapsed) return;
  const range = selection.getRangeAt(0);
  if (!layer.contains(range.startContainer) || !layer.contains(range.endContainer)) return;
  const before = doc.createRange();
  before.selectNodeContents(layer);
  before.setEnd(range.startContainer, range.startOffset);
  const from = before.toString().length;
  before.setEnd(range.endContainer, range.endOffset);
  const to = before.toString().length;
  const text = layer.textContent;
  const quote = text.slice(from, to);
  if (!quote.trim()) return;
  return { from, to, quote, prefix: text.slice(Math.max(0, from - 32), from), suffix: text.slice(to, to + 32) };
}

export function exactRange(layer: HTMLElement, saved: QuotedRange) {
  if (layer.textContent.slice(saved.from, saved.to) !== saved.quote || !saved.quote) return;
  const walker = layer.ownerDocument.createTreeWalker(layer, NodeFilter.SHOW_TEXT);
  const range = layer.ownerDocument.createRange();
  let offset = 0;
  let started = false;
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const end = offset + (node.textContent?.length ?? 0);
    if (!started && saved.from < end) { range.setStart(node, saved.from - offset); started = true; }
    if (started && saved.to <= end) { range.setEnd(node, saved.to - offset); return range; }
    offset = end;
  }
}
