const path = require("node:path");
const { parentPort, workerData } = require("node:worker_threads");

// Retain PDF.js text-layer offsets for jumps, even when ranking lines in a different order.
function indexPage(items) {
  const lines = [];
  let text = "";
  let start = 0;
  let first;
  let right = 0;
  let gap = false;
  function finish() {
    if (first) lines.push({ number: lines.length + 1, start, end: text.length, text: text.slice(start),
      x: first.transform[4], y: first.transform[5], height: Math.abs(first.height) || 10, right });
    first = undefined;
    right = 0;
  }
  for (const item of items) {
    if (typeof item.str !== "string") continue;
    if (item.str.trim()) {
      // Some PDFs place two table cells or columns in the same PDF.js text
      // run. Split the geometric lines without changing the webview offsets.
      const x = item.transform[4], y = item.transform[5];
      const height = Math.max(Math.abs(item.height) || 10, Math.abs(first?.height) || 0);
      if (first && (Math.abs(y - first.transform[5]) > height * .65 ||
          x > right + height * 2.5 || x + item.width < first.transform[4] - height)) {
        finish();
        start = text.length;
        gap = true;
      }
      first ??= item;
      right = Math.max(right, item.transform[4] + item.width);
      if (item.dir === "ttb" || Math.abs(item.transform[1]) > Math.abs(item.transform[0])) gap = true;
    }
    text += item.str;
    if (item.hasEOL) { finish(); text += "\n"; start = text.length; }
  }
  finish();
  return { text, lines, gap };
}

function words(text) {
  return (text.normalize("NFKC").replace(/(\p{L})-\s*\n\s*(\p{L})/gu, "$1$2").toLowerCase().match(/[\p{L}\p{N}]+/gu) || [])
    .filter(word => word.length > 1 || /^\d+$/.test(word));
}
const stopWords = new Set("a an as at be by if in is it of on or so to up we the and are how why when does did would should that this what which with from into has have its for was were under than then both".split(" "));

function paragraphs(page) {
  const groups = [];
  for (const line of page.lines) {
    const group = groups.at(-1);
    const previous = group?.at(-1);
    const space = previous && previous.y - line.y;
    if (!previous || space < -line.height / 2 || space > line.height * 1.75 ||
        line.x > previous.right + line.height || Math.abs(line.height - previous.height) > line.height * .2) {
      groups.push([line]);
    } else group.push(line);
  }
  return groups;
}

async function sectionPages(doc, pageIndex) {
  const outline = await doc.getOutline();
  const bounds = [];
  async function visit(entries) {
    for (const entry of entries || []) {
      const dest = typeof entry.dest === "string" ? await doc.getDestination(entry.dest) : entry.dest;
      if (Array.isArray(dest) && dest[0] != null) {
        const index = Number.isInteger(dest[0]) ? dest[0] : await doc.getPageIndex(dest[0]);
        if (index >= 0 && index < doc.numPages) bounds.push(index);
      }
      await visit(entry.items);
    }
  }
  await visit(outline);
  bounds.sort((a, b) => a - b);
  const from = bounds.findLast(index => index <= pageIndex);
  return from == null ? { first: pageIndex, last: pageIndex, sectionFallback: true }
    : { first: from, last: (bounds.find(index => index > pageIndex) ?? doc.numPages) - 1 };
}

function selectPassages(candidates, limit) {
  const selected = [];
  const remaining = candidates.filter(span => span.score > 0);
  while (remaining.length && selected.length < limit) {
    let best = -1, bestScore = 0;
    for (const [i, span] of remaining.entries()) {
      const length = span.end - span.start;
      const overlap = selected.reduce((max, prior) => prior.pageIndex !== span.pageIndex ? max :
        Math.max(max, Math.min(span.end, prior.end) - Math.max(span.start, prior.start)), 0);
      // Prefer new evidence when two windows cover mostly the same lines.
      const score = span.score * (1 - overlap / length);
      if (score > bestScore) { best = i; bestScore = score; }
    }
    if (best < 0) break;
    selected.push(remaining.splice(best, 1)[0]);
  }
  return selected;
}

async function extract({ bytes, source, scope, question, context = "" }) {
  const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const base = path.dirname(require.resolve("pdfjs-dist/package.json"));
  const task = getDocument({ data: bytes, standardFontDataUrl: path.join(base, "standard_fonts") + "/",
    cMapUrl: path.join(base, "cmaps") + "/", cMapPacked: true, useSystemFonts: false, isEvalSupported: false, verbosity: 0 });
  try {
    const doc = await task.promise;
    const anchorPage = source?.pageIndex ?? 0;
    const { first, last, sectionFallback = false } = scope === "document" ? { first: 0, last: doc.numPages - 1 }
      : scope === "section" ? await sectionPages(doc, anchorPage) : { first: anchorPage, last: anchorPage };
    const from = Math.max(first, Math.min(anchorPage - 15, last - 31));
    const to = Math.min(last, from + 31);
    const labels = await doc.getPageLabels();
    const terms = new Set(words(question).filter(term => !stopWords.has(term)));
    const contextTerms = new Set(words(context).filter(term => !stopWords.has(term) && !terms.has(term)));
    const examined = [], skipped = [], gaps = [], candidates = [];
    for (let pageIndex = from; pageIndex <= to; pageIndex++) {
      const pdfPage = await doc.getPage(pageIndex + 1);
      const page = indexPage((await pdfPage.getTextContent()).items);
      examined.push(pageIndex);
      if (!page.lines.length) skipped.push(pageIndex);
      if (page.gap) gaps.push(pageIndex);
      const isAnchorPage = source && pageIndex === anchorPage;
      if (isAnchorPage && page.text.slice(source.start, source.end) !== source.quote) {
        gaps.push(pageIndex);
        if (scope === "paragraph") continue;
      }
      const groups = paragraphs(page);
      for (const [index, group] of groups.entries()) {
        const head = group[0], tail = group.at(-1);
        const overlaps = isAnchorPage && page.text.slice(source.start, source.end) === source.quote &&
          source.start < tail.end && source.end > head.start;
        const quote = page.text.slice(head.start, tail.end);
        let score = 0;
        for (const word of new Set(words(quote))) {
          if (terms.has(word)) score += 1;
          else if (contextTerms.has(word)) score += .35;
        }
        if (!overlaps && (scope === "paragraph" || !score)) continue;
        // Wider scopes can include an adjacent paragraph when it belongs to
        // the same column. Preserve page offsets and avoid crossing gutters.
        let window = group;
        if (scope !== "paragraph") {
          const aligned = line => line && Math.abs(line.x - head.x) < head.height * 2 &&
            Math.abs(line.height - head.height) < head.height * .2;
          const prev = groups[index - 1], next = groups[index + 1];
          const before = aligned(prev?.at(-1)) && prev.at(-1).y > head.y && prev.at(-1).y - head.y < head.height * 4 ? prev : [];
          const after = aligned(next?.[0]) && next[0].y < tail.y && tail.y - next[0].y < tail.height * 4 ? next : [];
          window = [...before, ...group, ...after];
        }
        // Never truncate a span in the middle of a line and then label it as complete.
        for (let i = 0; i < window.length;) {
          const begin = window[i++];
          let end = begin;
          while (i < window.length && window[i].end - begin.start <= 1800) end = window[i++];
          if (end.end - begin.start > 1800) { gaps.push(pageIndex); continue; }
          candidates.push({ score: score + (overlaps && source.start < end.end && source.end > begin.start ? 1000 : 0),
            pageIndex, label: labels?.[pageIndex], lineStart: begin.number, lineEnd: end.number,
            start: begin.start, end: end.end, quote: page.text.slice(begin.start, end.end),
            prefix: page.text.slice(Math.max(0, begin.start - 48), begin.start), suffix: page.text.slice(end.end, end.end + 48) });
        }
      }
      pdfPage.cleanup();
    }
    const passages = selectPassages(candidates, 6);
    return { version: 1, examined, skipped, gaps: [...new Set(gaps)], limited: from > first || to < last, sectionFallback, passages };
  } finally { await task.destroy(); }
}

if (parentPort && workerData?.drawbridgeExtraction) {
  extract(workerData.input).then(result => parentPort.postMessage(result)).catch(() => {
    parentPort.postMessage({ error: "PDF text extraction is unavailable for this document." });
  });
}

module.exports = { indexPage, paragraphs, words, selectPassages };
