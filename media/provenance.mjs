function spanLabel(item) {
  if (item.kind === "web") return item.url;
  const lines = item.lineStart ? " · lines " + item.lineStart + "–" + item.lineEnd : " · selected passage";
  return item.relativePath + " · page " + (item.pageIndex + 1) + lines + (item.ocrId ? " · OCR" : "");
}

export function linkCitations(answer, turn, post) {
  const allowed = new Set(turn.provenance?.citations);
  if (!allowed.size) return;
  const walker = document.createTreeWalker(answer, NodeFilter.SHOW_TEXT);
  const texts = [];
  for (let node = walker.nextNode(); node; node = walker.nextNode()) texts.push(node);
  for (const node of texts) {
    const matches = [...node.data.matchAll(/\[([EW]\d+)\]/g)].filter(match => allowed.has(match[1]));
    if (!matches.length) continue;
    let from = 0;
    const fragment = document.createDocumentFragment();
    for (const match of matches) {
      fragment.append(node.data.slice(from, match.index));
      const link = document.createElement("button");
      link.className = "citation"; link.type = "button"; link.textContent = match[0];
      link.setAttribute("aria-label", "Open source " + match[1]);
      link.onclick = () => post({ type: "citation", turnId: turn.id, citationId: match[1] });
      fragment.append(link);
      from = match.index + match[0].length;
    }
    fragment.append(node.data.slice(from));
    node.replaceWith(fragment);
  }
}

export function addProvenance(article, turn, post) {
  if (!turn.provenance && !turn.usage) return;
  const details = document.createElement("details");
  const summary = document.createElement("summary");
  summary.textContent = "Evidence and usage";
  details.append(summary);
  const list = document.createElement("ul");
  function item(text) {
    const row = document.createElement("li");
    row.textContent = text;
    list.append(row);
    return row;
  }
  for (const ref of turn.evidence ?? []) {
    const cited = turn.provenance?.citations?.includes(ref.id);
    const row = item("");
    const label = "[" + ref.id + "] " + spanLabel(ref);
    if (cited) {
      const button = document.createElement("button");
      button.type = "button"; button.textContent = label;
      button.onclick = () => post({ type: "citation", turnId: turn.id, citationId: ref.id });
      row.append(button);
    } else row.textContent = label + " · supplied";
  }
  const pages = indexes => indexes.map(index => index + 1).join(", ");
  for (const report of turn.provenance?.reports ?? []) {
    if (report.limitedResources) item("Other PDF search reached its 12-document limit.");
    else if (report.unavailable) item(report.relativePath + " · text unavailable");
    else {
      item(report.relativePath + " · examined pages " + pages(report.examined) + (report.limited ? " (retrieval limit reached)" : ""));
      if (report.sectionFallback) item("No section outline at the selection. Retrieval used the selected page.");
      if (report.skipped.length) item("Pages without selectable text · " + pages(report.skipped));
      if (report.gaps.length) item("Pages with extraction gaps · " + pages(report.gaps));
    }
  }
  for (const query of turn.provenance?.searches ?? []) item("Executed search · " + query);
  if (turn.usage) item(turn.usage.inputTokens + " input tokens · " + turn.usage.outputTokens + " output tokens");
  details.append(list);
  article.append(details);
}

export function trackReadAnswers(post) {
  const visible = new Set();
  const announce = () => {
    if (document.hidden || !document.hasFocus()) return;
    for (const element of visible) {
      if (!element.isConnected) { visible.delete(element); continue; }
      post({ type: "answerRead", turnId: element.dataset.turnId, answerId: element.dataset.readId });
      observer.unobserve(element);
      visible.delete(element);
    }
  };
  const observer = new IntersectionObserver(entries => {
    for (const entry of entries) {
      if (entry.isIntersecting) visible.add(entry.target); else visible.delete(entry.target);
    }
    announce();
  });
  window.addEventListener("focus", announce);
  document.addEventListener("visibilitychange", announce);
  return (element, turn) => {
    if (turn.unread && turn.answer) {
      element.dataset.readId = turn.answer.id;
      element.dataset.turnId = turn.id;
      observer.observe(element);
    }
  };
}
