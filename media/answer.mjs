// Offsets count UTF-16 code units in the visible text, including its explicit
// newlines. Each rendered span contributes exactly its stored run's text.
export function renderAnswer(element, answer, children) {
  element.dataset.answerId = answer.id;
  let position = 0;
  for (const run of answer.runs ?? [{ text: answer.text, style: "" }]) {
    const end = position + run.text.length;
    const cuts = new Set([position, end]);
    for (const { anchor } of children) {
      if (anchor.start > position && anchor.start < end) cuts.add(anchor.start);
      if (anchor.end > position && anchor.end < end) cuts.add(anchor.end);
    }
    const offsets = [...cuts].sort((a, b) => a - b);
    for (let i = 1; i < offsets.length; i++) {
      const start = offsets[i - 1];
      const branches = children.filter(({ anchor }) => anchor.start <= start && start < anchor.end);
      const span = document.createElement(branches.length ? "mark" : "span");
      if (branches.length === 1) span.dataset.branch = branches[0].id;
      span.className = run.style;
      span.textContent = run.text.slice(start - position, offsets[i] - position);
      element.append(span);
    }
    position = end;
  }
}

export function selectedAnswer(turns) {
  const selection = window.getSelection();
  if (selection.rangeCount !== 1 || selection.isCollapsed) return;
  const range = selection.getRangeAt(0);
  const startElement = range.startContainer.nodeType === Node.ELEMENT_NODE ? range.startContainer : range.startContainer.parentElement;
  const answer = startElement?.closest(".answer[data-answer-id]");
  if (!answer || !turns.contains(answer) || !answer.contains(range.endContainer)) return;
  const before = range.cloneRange();
  before.selectNodeContents(answer);
  before.setEnd(range.startContainer, range.startOffset);
  const start = before.toString().length;
  const quote = range.toString();
  if (quote.trim()) return { turnId: answer.closest("article").dataset.turnId, answerId: answer.dataset.answerId,
    start, end: start + quote.length, quote };
}

export function revealAnswer(element, anchor) {
  if (!element || element.dataset.answerId !== anchor.answerId ||
      element.textContent.slice(anchor.start, anchor.end) !== anchor.quote) return false;
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  let offset = 0;
  let started = false;
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const end = offset + node.length;
    if (!started && anchor.start < end) {
      range.setStart(node, anchor.start - offset);
      started = true;
    }
    if (started && anchor.end <= end) {
      range.setEnd(node, anchor.end - offset);
      element.focus({ preventScroll: true });
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      const top = range.getBoundingClientRect().top;
      if (top < 0 || top > window.innerHeight * .8) window.scrollBy(0, top - window.innerHeight / 3);
      return true;
    }
    offset = end;
  }
  return false;
}
