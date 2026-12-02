import {
  parseUuid, visiblePassageText, type ContextLimit, type EvidenceHistory, type ForestManifestV1, type ForestSettings,
  type QuotedRange, type ResearchScope, type ResourceRecord, type SourceAnchorV1, type TreeRecordV1,
} from "../shared/forest-contracts";
import type { ProviderEvidence } from "../shared/provider-contracts";

export interface ResearchStore {
  readManifest(): Promise<ForestManifestV1>;
  grantResources(treeId: string, resourceIds: string[]): Promise<void>;
  readResource(id: string): Promise<{ resource: ResourceRecord; content: string | Uint8Array }>;
  readScreenshot(id: string): Promise<Uint8Array>;
}

export function parseScope(value?: ResearchScope): ResearchScope {
  if (!value) return { maximumSourceContext: "passage", requestWebSearch: false, resourceIds: [] };
  if (!["passage", "paragraph", "section", "resource"].includes(value.maximumSourceContext) ||
    typeof value.requestWebSearch !== "boolean" || !Array.isArray(value.resourceIds) || value.resourceIds.length > 8) throw new Error("Invalid research scope");
  return { maximumSourceContext: value.maximumSourceContext, requestWebSearch: value.requestWebSearch, resourceIds: [...new Set(value.resourceIds.map(parseUuid))] };
}

export function policy(settings: ForestSettings, tree?: TreeRecordV1) {
  return {
    webSearch: tree?.overrides.webSearch ?? settings.webSearch,
    otherResources: settings.otherResources === "deny" ? "deny" : tree?.overrides.otherResources ?? settings.otherResources,
    exclusions: [...settings.exclusions.directories, ...tree?.overrides.exclusions?.directories ?? []],
    excludedIds: [...settings.exclusions.resourceIds, ...tree?.overrides.exclusions?.resourceIds ?? []],
  };
}

export function eligible(resource: ResourceRecord, settings: ReturnType<typeof policy>) {
  const path = resource.relativePath.toLowerCase();
  return !settings.excludedIds.includes(resource.resourceId) && !settings.exclusions.some(dir => path === dir.toLowerCase() || path.startsWith(dir.toLowerCase() + "/"));
}

const maximumExcerpt = 6000;
function excerpt(text: string, selected: QuotedRange | undefined, limit: ContextLimit, question: string): QuotedRange | undefined {
  let from = selected?.from ?? 0;
  let to = selected?.to ?? 0;
  if (selected && (text.slice(from, to) !== selected.quote || from < 0 || to <= from)) return;
  if (!selected) {
    const words = question.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? [];
    const lower = text.toLowerCase();
    const position = words.map(word => lower.indexOf(word)).find(index => index >= 0);
    from = position ?? 0;
    to = Math.min(text.length, from + 1);
  }
  if (limit === "resource") { from = Math.max(0, from - 1600); to = text.length; }
  else if (limit !== "passage" || !selected) {
    const separator = limit === "section" ? /\n(?=#{1,6} )/g : /\n[ \t]*\n/g;
    const start = [...text.slice(0, from).matchAll(separator)].at(-1);
    const end = separator.exec(text.slice(to));
    from = start ? start.index + start[0].length : 0;
    to = end ? to + end.index : text.length;
  }
  const focus = selected?.from ?? from;
  from = Math.max(from, focus - 1600);
  to = Math.min(to, from + maximumExcerpt);
  if (to <= from || !text.slice(from, to).trim()) return;
  return { from, to, quote: text.slice(from, to), prefix: text.slice(Math.max(0, from - 32), from), suffix: text.slice(to, to + 32) };
}

export interface ResearchResult { history: EvidenceHistory; payload: ProviderEvidence[] }
export const emptyResearch = (): ResearchResult => ({ history: { sources: [], skipped: [], searches: [], citations: [] }, payload: [] });

export async function retrieve(store: ResearchStore, result: ResearchResult, file: ResourceRecord, original: SourceAnchorV1 | undefined,
  limit: ContextLimit, question: string, signal: AbortSignal) {
  signal.throwIfAborted();
  const nextId = () => "source-" + (result.payload.length + 1);
  function add(anchor: SourceAnchorV1, lines?: [number, number], readable?: string) {
    if (anchor.kind === "pdf-region") return;
    const id = nextId();
    result.history.sources.push({ id, kind: "local", anchor, lines, ...(readable && readable !== anchor.text.quote ? { excerpt: readable } : {}) });
    result.payload.push({ id, kind: "text", text: readable ?? anchor.text.quote });
  }
  const { resource, content } = await store.readResource(file.resourceId);
  if (original && resource.revision !== original.revision) { result.history.skipped.push(file.relativePath + " (revision changed)"); return; }
  if (original?.kind === "pdf-region") {
    const bytes = await store.readScreenshot(original.screenshotId);
    const id = nextId();
    result.history.sources.push({ id, kind: "local", anchor: original });
    result.payload.push({ id, kind: "image", mimeType: "image/png", bytes });
    return;
  }
  const source = { resourceId: file.resourceId, relativePath: file.relativePath };
  if (typeof content === "string") {
    const text = excerpt(content, original?.text, limit, question);
    if (text) {
      const line = content.slice(0,text.from).split("\n").length;
      const selected = original?.kind === "markdown-text" ? original.text : undefined;
      const readable = selected && text.from === selected.from && text.to === selected.to ? visiblePassageText(selected) : undefined;
      add({ version: 1, kind: "markdown-text", source: { ...source, kind: "markdown" }, revision: resource.revision, text },
        [line, line + text.quote.split("\n").length - 1], readable);
    }
    return;
  }
  const modulePath = "pdfjs-dist/legacy/build/pdf.mjs";
  const pdfjs: typeof import("pdfjs-dist") = await import(modulePath);
  const standardFontDataUrl = require.resolve("pdfjs-dist/package.json").replace(/package\.json$/, "standard_fonts/");
  const task = pdfjs.getDocument({ data: new Uint8Array(content), useSystemFonts: false, useWorkerFetch: false, standardFontDataUrl });
  try {
    const pdf = await task.promise;
    const selected = original?.kind === "pdf-text" ? original : undefined;
    const start = selected?.pageIndex ?? 0;
    const stop = Math.min(pdf.numPages, start + (selected && limit !== "resource" ? 1 : 8));
    for (let index = start; index < stop; index++) {
      signal.throwIfAborted();
      const page = await pdf.getPage(index + 1);
      const items = await page.getTextContent();
      // TextLayer and saved citations count characters without synthetic line breaks.
      // Record line boundaries separately so a readable excerpt still points to the same range.
      const ends = new Set<number>();
      let pageText = "";
      for (const item of items.items) {
        if (!("str" in item)) continue;
        pageText += item.str;
        if (item.hasEOL) ends.add(pageText.length);
      }
      if (!pageText.trim()) { result.history.skipped.push(file.relativePath + " p. " + (index + 1) + " (no text layer)"); continue; }
      if (result.payload.length >= 12) break;
      const text = excerpt(pageText, index === start ? selected?.text : undefined, limit, question);
      if (text) {
        const boundaries = [...ends].filter(pos => pos > text.from && pos < text.to);
        const starts = [text.from, ...boundaries];
        const readable = starts.map((from,i) => pageText.slice(from, boundaries[i] ?? text.to)).join("\n");
        add({ version: 1, kind: "pdf-text", extractionVersion: "pdfjs-textlayer-v1", pageIndex: index,
          revision: resource.revision, source: { ...source, kind: "pdf" }, text }, undefined, readable);
      }
      else result.history.skipped.push(file.relativePath + " p. " + (index + 1) + " (passage unavailable)");
    }
  } finally { await task.destroy(); }
}

export interface WebResult { title: string; url: string; excerpt: string }
export type WebSearch = (query: string, signal: AbortSignal) => Promise<WebResult[]>;
export const searchWikipedia: WebSearch = async (query, signal) => {
  const url = new URL("https://en.wikipedia.org/w/api.php");
  url.search = new URLSearchParams({ action: "query", format: "json", list: "search", srsearch: query, srlimit: "4", srprop: "snippet" }).toString();
  const response = await fetch(url, { redirect: "error", signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]), headers: { "User-Agent": "DrawbridgeResearchDesktop/0.1 (MediaWiki search)" } });
  if (!response.ok) throw new Error("Wikipedia search unavailable");
  const data = await response.json() as { query?: { search?: { pageid: number; title: string; snippet: string }[] } };
  if (!Array.isArray(data.query?.search)) throw new Error("Wikipedia search unavailable");
  return data.query.search.filter(item => Number.isSafeInteger(item.pageid) && item.pageid > 0 && typeof item.title === "string" && typeof item.snippet === "string")
    .map(item => ({ title: item.title, url: "https://en.wikipedia.org/?curid=" + item.pageid, excerpt: item.snippet.replace(/<[^>]*>/g, "").replaceAll("&quot;", '"').replaceAll("&amp;", "&").slice(0, 1600) }));
};

export function validatedCitations(answer: string, citations: EvidenceHistory["citations"], history: EvidenceHistory) {
  const known = new Set(history.sources.map(item => item.id));
  return (Array.isArray(citations) ? citations : []).filter(item => item?.claim && Number.isSafeInteger(item.claim.from) &&
    Number.isSafeInteger(item.claim.to) && item.claim.from >= 0 && item.claim.to > item.claim.from && item.claim.to <= answer.length &&
    Array.isArray(item.evidenceIds) && item.evidenceIds.length > 0 && item.evidenceIds.every(id => known.has(id)));
}
