import { randomUUID } from "node:crypto";
import { posix } from "node:path";
import type { z } from "zod";
import type { editInline } from "../../shared/tool-contracts/edit-inline";
import { markdownWithoutTags } from "../../shared/markdown-anchors";
import type { ConversationMarkdownEdit, DocumentRevision } from "../../shared/forest-contracts";
import { parseForestRelativePath, parseUuid, type ResourceRecord, type TextRange } from "../../shared/forest-contracts";
import type {
  MarkdownProviderAnswer, MarkdownProviderRequest, MarkdownTaskAnswer, MarkdownTaskSelection, ProposedEdit, ProposedExtraction, ProviderReply,
} from "../../shared/provider-contracts";
import { proposeMarkdownEdits } from "../../shared/tool-contracts/propose-markdown-edits";
import type { ForestStore } from "../../store/forest-store";
import type { ConfirmPublication } from "./publication";

function splitsSurrogate(text: string, at: number) {
  return text.charCodeAt(at - 1) >= 0xd800 && text.charCodeAt(at - 1) <= 0xdbff &&
    text.charCodeAt(at) >= 0xdc00 && text.charCodeAt(at) <= 0xdfff;
}

function matches(text: string, range: TextRange, before: string) {
  const { from, to } = range;
  return Number.isSafeInteger(from) && Number.isSafeInteger(to) && from >= 0 && from <= to && to <= text.length &&
    !splitsSurrogate(text, from) && !splitsSurrogate(text, to) && text.slice(from, to) === before;
}

export function markdownSelection(text: string, selection: unknown): MarkdownTaskSelection {
  if (typeof selection === "string" && selection) {
    const range = markdownTarget(text, selection);
    if (range) return { ...range, quote: selection };
  } else if (selection && typeof selection === "object") {
    const { from, to, quote } = selection as Partial<MarkdownTaskSelection>;
    if (typeof from === "number" && typeof to === "number" && typeof quote === "string" && matches(text, { from, to }, quote)) {
      return { from, to, quote };
    }
  }
  throw new Error("The selected Markdown text no longer matches its range. Select the passage again.");
}

export function markdownTarget(text: string, before: string, range?: TextRange, selection?: MarkdownProviderRequest["selection"]): TextRange | undefined {
  if (range) return matches(text, range, before) ? range : undefined;
  if (selection && "from" in selection && matches(text, selection, selection.quote)) {
    const first = selection.quote.indexOf(before);
    if (first >= 0 && selection.quote.indexOf(before, first + 1) < 0) {
      const from = selection.from + first;
      const selected = { from, to: from + before.length };
      if (matches(text, selected, before)) return selected;
    }
  }
  const from = text.indexOf(before);
  if (from < 0 || text.indexOf(before, from + 1) >= 0) return;
  const unique = { from, to: from + before.length };
  if (matches(text, unique, before)) return unique;
}

export function parseMarkdownEdits(text: string, request: MarkdownProviderRequest): ProviderReply<MarkdownProviderAnswer> {
  try {
    const { document, selection } = request;
    const changes = proposeMarkdownEdits.schema.parse(JSON.parse(text.replace(/^\s*```(?:json)?\s*|\s*```\s*$/g, "")));
    const edits: ProposedEdit[] = [];
    let extraction: ProposedExtraction | undefined;
    for (const change of changes) {
      const range = markdownTarget(document.text, change.before, change.range, selection);
      if (!range) throw new Error("Markdown change target is unavailable");
      const proposed = { ...range, id: parseUuid(randomUUID()), before: change.before };
      if ("kind" in change) {
        if (extraction) throw new Error("Only one Markdown section can be extracted per request");
        extraction = { ...proposed, path: parseForestRelativePath(change.path) };
      } else edits.push({ ...proposed, replacement: change.replacement });
    }
    edits.sort((a, b) => a.from - b.from);
    const ranges = extraction ? [...edits, extraction].sort((a, b) => a.from - b.from) : edits;
    if (ranges.some((entry, i) => i && ranges[i-1].to > entry.from)) throw new Error();
    return { status: "completed", answer: { baseRevision: document.revision, text: "Suggested edits", edits,
      ...(extraction ? { extraction } : {}) } };
  } catch { return { status: "failed", code: "unavailable" }; }
}

function editableMarkdown(document: { text: string }) {
  const { text, links, rawOffset } = markdownWithoutTags(document.text);
  function target(range: TextRange) {
    const from = rawOffset(range.from), to = rawOffset(range.to, true);
    const tags = links.filter(link => range.from < link.offset && link.offset < range.to)
      .map(tag => document.text.slice(tag.from, tag.to)).join("");
    return { from, to, before: document.text.slice(from, to), tags };
  }
  function visibleOffset(position: number) {
    const previous = links.findLast(link => link.from <= position);
    return previous ? previous.offset + Math.max(0, position - previous.to) : position;
  }
  return { text, target, visibleOffset };
}

export async function proposeEdits(request: MarkdownProviderRequest,
  propose: (visible: MarkdownProviderRequest) => Promise<ProviderReply<MarkdownProviderAnswer>>,
): Promise<ProviderReply<MarkdownProviderAnswer>> {
  const { document, selection } = request;
  const { text, target, visibleOffset } = editableMarkdown(document);
  if (text === document.text) return propose(request);
  const visible = "from" in selection
    ? { from: visibleOffset(selection.from), to: visibleOffset(selection.to),
      quote: text.slice(visibleOffset(selection.from), visibleOffset(selection.to)) }
    : { quote: markdownWithoutTags(selection.quote).text };
  const reply = await propose({ ...request, document: { ...document, text }, selection: visible });
  if (reply.status !== "completed") return reply;
  const edits = reply.answer.edits.map(edit => {
    const { tags, ...raw } = target(edit);
    return { ...edit, ...raw, replacement: edit.replacement + tags };
  });
  const extraction = reply.answer.extraction;
  if (!extraction) return { ...reply, answer: { ...reply.answer, edits } };
  const { from, to, before } = target(extraction);
  return { ...reply, answer: { ...reply.answer, edits, extraction: { ...extraction, from, to, before } } };
}

export function prepareConversationMarkdownEdit(
  document: { text: string; revision: DocumentRevision },
  { changes }: z.output<typeof editInline.schema>,
  sourcePath?: string,
): ConversationMarkdownEdit {
  const { text, target } = editableMarkdown(document);
  const edits = changes.map(change => {
    if (change.before === "" && "replacement" in change) {
      if (text.trim() || changes.length !== 1) {
        throw new Error("An initial insertion requires a blank Markdown document and a single change.");
      }
      return { from: 0, to: 0, before: "", replacement: change.replacement };
    }
    const range = markdownTarget(text, change.before, change.range);
    if (!range) throw new Error("A proposed edit target is unavailable. Ask for an updated proposal.");
    const { from, to, before, tags } = target(range);
    if ("kind" in change && !sourcePath) throw new Error("The Parent Markdown Document is unavailable.");
    const replacement = "kind" in change
      ? sectionLink(sourcePath!, parseForestRelativePath(change.path), change.before) : change.replacement;
    return { from, to, before, replacement: replacement + tags,
      ...(tags || "kind" in change ? { preview: { before: change.before, replacement } } : {}) };
  }).sort((a, b) => a.from - b.from);
  if (edits.some((edit, index) => !matches(document.text, edit, edit.before) || (index > 0 && edits[index - 1].to > edit.from))) {
    throw new Error("Proposed Markdown changes must target distinct passages.");
  }
  return { status: "pending", baseRevision: document.revision, edits };
}

function sectionLink(source: string, destination: string, before: string) {
  const name = posix.basename(destination).replace(/\.(?:md|markdown)$/i, "").replace(/[\\[\]_*]/g, "\\$&");
  const relative = posix.relative(posix.dirname(source), destination).split("/").map(part =>
    encodeURIComponent(part).replace(/[()]/g, char => "%" + char.charCodeAt(0).toString(16).toUpperCase())).join("/");
  const leading = before.match(/^(?:[ \t]*\n)+/)?.[0] ?? "";
  const trailing = before.match(/(?:\n[ \t]*)+$/)?.[0] ?? "";
  return `${leading}[${name}](${relative})${trailing}`;
}

export async function prepareMarkdownTask(store: Pick<ForestStore, "createMarkdown">, source: ResourceRecord,
  answer: MarkdownProviderAnswer, signal: AbortSignal, confirmPublication: ConfirmPublication): Promise<MarkdownTaskAnswer> {
  if (answer.baseRevision !== source.revision) throw new Error("The proposed changes refer to an older Markdown revision.");
  const { extraction, ...result } = answer;
  if (!extraction) return result;
  const { path, ...target } = extraction;
  const { text: content, links } = markdownWithoutTags(target.before);
  const approved = await confirmPublication({ action: "extract", target: path, content }, signal);
  signal.throwIfAborted();
  if (!approved) return { ...result, text: "File creation canceled." };
  const tags = links.map(tag => target.before.slice(tag.from, tag.to)).join("");
  const replacement = sectionLink(source.relativePath, path, content) + tags;
  const createdFile = await store.createMarkdown(path, content, { source, signal });
  const edits = [...result.edits, { ...target, replacement }].sort((a, b) => a.from - b.from);
  return { ...result, edits, createdFile };
}
