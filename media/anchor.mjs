// PDF.js represents line endings with BR elements. Use the same text for capture
// and restoration so a multi-line quote keeps its breaks at every zoom level.
export function indexText(element) {
  const bounds = new WeakMap();
  const runs = [];
  const parts = [];
  let length = 0;
  function visit(node) {
    const start = length;
    if (node.nodeType === Node.TEXT_NODE || node.nodeName === "BR") {
      const value = node.nodeName === "BR" ? "\n" : node.data;
      parts.push(value);
      length += value.length;
      if (length > start) runs.push({ node, start, end: length });
    } else {
      for (const child of node.childNodes) visit(child);
    }
    bounds.set(node, { start, end: length });
  }
  visit(element);
  return { bounds, runs, text: parts.join("") };
}

function offsetAt(index, node, offset) {
  if (node.nodeType === Node.TEXT_NODE) return index.bounds.get(node).start + offset;
  const next = node.childNodes[offset];
  return next ? index.bounds.get(next).start : index.bounds.get(node).end;
}

export function selectionAnchor(index) {
  const selection = window.getSelection();
  if (!index || !selection?.rangeCount || selection.isCollapsed) return;
  const range = selection.getRangeAt(0);
  if (!index.bounds.has(range.startContainer) || !index.bounds.has(range.endContainer)) return;
  const start = offsetAt(index, range.startContainer, range.startOffset);
  const end = offsetAt(index, range.endContainer, range.endOffset);
  const quote = index.text.slice(start, end);
  if (!quote.trim()) return;
  return { start, end, quote, prefix: index.text.slice(Math.max(0, start - 48), start), suffix: index.text.slice(end, end + 48) };
}

export function matchingOffsets(text, anchor) {
  const { start, end, quote, prefix, suffix } = anchor;
  if (!quote) return;
  const hasContext = at => text.slice(0, at).endsWith(prefix) && text.startsWith(suffix, at + quote.length);
  if (start >= 0 && end - start === quote.length && text.slice(start, end) === quote && hasContext(start)) return [start, end];
  const found = [];
  for (let at = text.indexOf(quote); at !== -1; at = text.indexOf(quote, at + 1)) found.push(at);
  const candidates = found.length === 1 ? found : found.filter(hasContext);
  if (candidates.length === 1) return [candidates[0], candidates[0] + quote.length];
}

export function rangeFor(index, anchor) {
  const offsets = matchingOffsets(index.text, anchor);
  if (!offsets) return;
  const [start, end] = offsets;
  const first = index.runs.find(run => run.end > start);
  const last = index.runs.find(run => run.end >= end);
  if (!first || !last) return;
  const range = document.createRange();
  if (first.node.nodeName === "BR") range.setStartBefore(first.node);
  else range.setStart(first.node, start - first.start);
  if (last.node.nodeName === "BR") range.setEndAfter(last.node);
  else range.setEnd(last.node, end - last.start);
  return range;
}
