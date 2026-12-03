import {
  visiblePassageText, type ContextLimit, type EvidenceHistory, type ForestManifestV1, type ForestSettings,
  type PageWindow, type QuotedRange, type ResourceRecord, type SourceAnchorV1, type TreeRecordV1,
} from "../../shared/forest-contracts";
import type { ProviderEvidence } from "../../shared/provider-contracts";
import type { ResearchToolCall } from "../prompts/research-reply";
import { parser } from "@lezer/markdown";

export interface ResearchStore {
  readManifest(): Promise<ForestManifestV1>;
  grantResources(treeId: string, resourceIds: string[]): Promise<void>;
  readResource(id: string): Promise<{ resource: ResourceRecord; content: string | Uint8Array }>;
  readScreenshot(id: string): Promise<Uint8Array>;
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

export function focused(text: string, selection?: Pick<QuotedRange, "from" | "to">) {
  const escape = (value: string) => value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
  if (!selection) return escape(text);
  return escape(text.slice(0, selection.from)) + "<focus>" + escape(text.slice(selection.from, selection.to)) +
    "</focus>" + escape(text.slice(selection.to));
}

function fullRange(quote: string): QuotedRange {
  return { from: 0, to: quote.length, quote, prefix: "", suffix: "" };
}

const maximumExcerpt = 6000;
export const maximumContextItems = 24;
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

type Expansion = Extract<ResearchToolCall, { name: "expand_source_context" }>["range"];

function markdownSection(text: string, selection: QuotedRange | undefined, question: string) {
  const words = question.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? [];
  const lower = text.toLowerCase();
  const focus = selection?.from ?? words.map(word => lower.indexOf(word)).find(index => index >= 0) ?? 0;
  let sectionStart = 0, sectionEnd = text.length, heading: string | undefined;
  for (let node = parser.parse(text).topNode.firstChild; node; node = node.nextSibling) {
    if (!/^(ATX|Setext)Heading/.test(node.name)) continue;
    if (node.from > focus) { sectionEnd = node.from - Number(text[node.from - 1] === "\n"); break; }
    sectionStart = node.from;
    heading = text.slice(node.from, node.to);
  }
  const from = Math.max(sectionStart, focus - 1600);
  const to = Math.min(Math.max(sectionEnd, selection?.to ?? 0), from + maximumExcerpt);
  return { from, to, quote: text.slice(from, to), prefix: text.slice(Math.max(0, from - 32), from),
    suffix: text.slice(to, to + 32), heading: heading && from > sectionStart ? heading.slice(0, 500) : undefined };
}

export async function retrieve(store: ResearchStore, result: ResearchResult, file: ResourceRecord, original: SourceAnchorV1 | undefined,
  limit: ContextLimit, question: string, signal: AbortSignal, pages?: PageWindow, sourcePage = 0, expansion?: Expansion,
  searchMatch?: (text: string) => boolean) {
  signal.throwIfAborted();
  const nextId = () => "source-" + (result.payload.length + 1);
  function add(anchor: SourceAnchorV1, lines?: [number, number], readable?: string, modelText?: string, heading?: string) {
    if (anchor.kind === "pdf-region") return;
    if (result.history.sources.some(item => item.kind === "local" && item.anchor.kind !== "pdf-region" &&
      item.anchor.source.resourceId === anchor.source.resourceId && item.anchor.revision === anchor.revision &&
      item.anchor.text.from <= anchor.text.from && item.anchor.text.to >= anchor.text.to &&
      (item.anchor.kind === "pdf-text" ? anchor.kind === "pdf-text" && item.anchor.pageIndex === anchor.pageIndex : anchor.kind === "markdown-text"))) return;
    if (result.payload.length >= maximumContextItems) {
      result.history.skipped.push(`${file.relativePath} ${anchor.kind === "pdf-text" ? "p. " + (anchor.pageIndex + 1) : "lines " + lines?.join("–")} (context limit reached)`);
      return;
    }
    const id = nextId();
    result.history.sources.push({ id, kind: "local", anchor, lines, ...(readable && readable !== anchor.text.quote ? { excerpt: readable } : {}) });
    const location = anchor.kind === "pdf-text" ? { kind: "pdf" as const, page: anchor.pageIndex + 1 }
      : lines && { kind: "markdown" as const, lines, ...(heading ? { heading } : {}) };
    result.payload.push({ id, kind: "text", location, text: modelText ?? readable ?? anchor.text.quote });
  }
  const { resource, content } = await store.readResource(file.resourceId);
  if (resource.revision !== (original?.revision ?? file.revision)) { result.history.skipped.push(file.relativePath + " (revision changed)"); return; }
  if (original?.kind === "pdf-region" && !expansion) {
    const bytes = await store.readScreenshot(original.screenshotId);
    const id = nextId();
    result.history.sources.push({ id, kind: "local", anchor: original });
    result.payload.push({ id, kind: "image", mimeType: "image/png", page: original.pageIndex + 1, bytes });
    if (!pages) return;
  }
  const source = { resourceId: file.resourceId, relativePath: file.relativePath };
  if (typeof content === "string") {
    if (searchMatch && !searchMatch(content)) return;
    const selectedText = original?.kind === "markdown-text" ? original.text : undefined;
    const addMarkdown = (text: QuotedRange, selection?: QuotedRange, heading?: string) => {
      const line = content.slice(0,text.from).split("\n").length;
      const readable = selection && text.from === selection.from && text.to === selection.to ? visiblePassageText(selection) : undefined;
      add({ version: 1, kind: "markdown-text", source: { ...source, kind: "markdown" }, revision: resource.revision, text },
        [line, line + text.quote.split("\n").length - 1], readable,
        pages || expansion ? focused(text.quote, selection && { from: Math.max(0, selection.from - text.from), to: Math.min(text.quote.length, selection.to - text.from) }) : undefined, heading);
    };
    if (expansion) {
      const starts = [0, ...[...content.matchAll(/\n/g)].map(match => match.index + 1)];
      if (expansion.unit !== "line" || expansion.to > starts.length) throw new Error("Markdown range is unavailable");
      let ranges = [{ from: starts[expansion.from - 1], to: starts[expansion.to] === undefined ? content.length : starts[expansion.to] - 1 }];
      for (const item of result.history.sources) {
        if (item.kind !== "local" || item.anchor.kind !== "markdown-text" || item.anchor.source.resourceId !== file.resourceId ||
          item.anchor.revision !== resource.revision) continue;
        const { from, to } = item.anchor.text;
        ranges = ranges.flatMap(range => to <= range.from || from >= range.to ? [range] : [
          { from: range.from, to: Math.min(from, range.to) }, { from: Math.max(to, range.from), to: range.to },
        ]);
      }
      if (ranges.reduce((size, range) => size + range.to - range.from, 0) > 24_000) throw new Error("Markdown range is too large");
      for (const { from, to } of ranges) {
        const quote = content.slice(from, to);
        if (quote.trim()) addMarkdown({ from, to, quote, prefix: content.slice(Math.max(0, from - 32), from), suffix: content.slice(to, to + 32) });
      }
      return;
    }
    if (selectedText && content.slice(selectedText.from, selectedText.to) !== selectedText.quote) return;
    if (pages) {
      const { heading, ...text } = markdownSection(content, selectedText, question);
      if (text.quote.trim()) addMarkdown(text, selectedText, heading);
    } else {
      const text = excerpt(content, selectedText, limit, question);
      if (text) addMarkdown(text, selectedText);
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
    const center = Math.min(pdf.numPages - 1, selected?.pageIndex ?? (original?.kind === "pdf-region" ? original.pageIndex : sourcePage));
    if (expansion && (expansion.unit !== "page" || expansion.to > pdf.numPages)) throw new Error("PDF range is unavailable");
    if (original && "pageIndex" in original && original.pageIndex >= pdf.numPages) throw new Error("PDF anchor is unavailable");
    const start = expansion ? expansion.from - 1 : pages ? Math.max(0, center - pages.before) : center;
    const stop = searchMatch ? pdf.numPages : expansion?.to ?? Math.min(pdf.numPages, pages ? center + pages.after + 1 : start + (selected && limit !== "resource" ? 1 : 8));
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
      if (searchMatch && !searchMatch(pageText)) continue;
      if (!pageText.trim()) { result.history.skipped.push(file.relativePath + " p. " + (index + 1) + " (no text layer)"); continue; }
      const selection = selected?.pageIndex === index ? selected.text : undefined;
      if (selection && pageText.slice(selection.from, selection.to) !== selection.quote) {
        result.history.skipped.push(file.relativePath + " p. " + (index + 1) + " (passage unavailable)");
        continue;
      }
      const text = pages || expansion ? fullRange(pageText) : excerpt(pageText, selection, limit, question);
      if (text) {
        const boundaries = [...ends].filter(pos => pos > text.from && pos < text.to);
        const starts = [text.from, ...boundaries];
        const readable = starts.map((from,i) => pageText.slice(from, boundaries[i] ?? text.to)).join("\n");
        const readableFocus = selection && {
          ...selection,
          from: selection.from + boundaries.filter(pos => pos <= selection.from).length,
          to: selection.to + boundaries.filter(pos => pos < selection.to).length,
        };
        add({ version: 1, kind: "pdf-text", extractionVersion: "pdfjs-textlayer-v1", pageIndex: index,
          revision: resource.revision, source: { ...source, kind: "pdf" }, text }, undefined, readable, pages || expansion ? focused(readable, readableFocus) : undefined);
      }
      else result.history.skipped.push(file.relativePath + " p. " + (index + 1) + " (passage unavailable)");
    }
  } finally { await task.destroy(); }
}

export async function searchSources(store: ResearchStore, result: ResearchResult, files: ResourceRecord[], query: string, signal: AbortSignal) {
  const terms = [...new Set(query.toLowerCase().match(/[\p{L}\p{N}]{2,}/gu) ?? [])];
  if (!terms.length) return 0;
  const score = (text: string) => {
    const lower = text.toLowerCase();
    return terms.filter(term => lower.includes(term)).length;
  };
  const matches: { source: Extract<EvidenceHistory["sources"][number], { kind: "local" }>; payload: ProviderEvidence; score: number }[] = [];
  for (const file of files) {
    signal.throwIfAborted();
    const found = emptyResearch();
    try { await retrieve(store, found, file, undefined, "paragraph", query, signal, undefined, 0, undefined, text => score(text) > 0); }
    catch {
      signal.throwIfAborted();
      result.history.skipped.push(file.relativePath + " (unavailable for forest search)");
    }
    for (const source of found.history.sources) {
      if (source.kind !== "local") continue;
      const payload = found.payload.find(item => item.id === source.id);
      if (payload?.kind !== "text") continue;
      const relevance = score(payload.text);
      if (relevance) matches.push({ source, payload, score: relevance });
    }
  }
  let count = 0;
  for (const { source, payload } of matches.sort((a, b) => b.score - a.score)) {
    if (count === 6 || result.payload.length >= maximumContextItems) break;
    if (result.history.sources.some(item => item.kind === "local" && JSON.stringify(item.anchor) === JSON.stringify(source.anchor))) continue;
    const id = "source-" + (result.payload.length + 1);
    result.history.sources.push({ ...source, id });
    result.payload.push({ ...payload, id });
    count++;
  }
  return count;
}
