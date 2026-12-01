export function offsetWithin(element, node, offset) {
  const preceding = document.createRange();
  preceding.selectNodeContents(element);
  preceding.setEnd(node, offset);
  return preceding.toString().length;
}

export function selectionAnchor(element) {
  const selection = window.getSelection();
  if (!selection?.rangeCount || selection.isCollapsed) return;
  const range = selection.getRangeAt(0);
  if (!element.contains(range.startContainer) || !element.contains(range.endContainer)) return;
  const start = offsetWithin(element, range.startContainer, range.startOffset);
  const end = offsetWithin(element, range.endContainer, range.endOffset);
  const quote = element.textContent.slice(start, end);
  if (!quote.trim()) return;
  return { start, end, quote };
}

export function matchingOffsets(text, anchor) {
  if (text.slice(anchor.start, anchor.end) === anchor.quote) return [anchor.start, anchor.end];
  const index = text.indexOf(anchor.quote);
  if (index === -1 || text.indexOf(anchor.quote, index + 1) !== -1) return undefined;
  return [index, index + anchor.quote.length];
}

export function rangeFor(element, anchor) {
  const offsets = matchingOffsets(element.textContent, anchor);
  if (!offsets) return;
  const [start, end] = offsets;
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  let position = 0;
  let started = false;
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const next = position + node.length;
    if (!started && start < next) {
      range.setStart(node, start - position);
      started = true;
    }
    if (started && end <= next) {
      range.setEnd(node, end - position);
      return range;
    }
    position = next;
  }
}
