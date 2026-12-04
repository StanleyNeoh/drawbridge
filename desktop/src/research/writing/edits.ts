import { randomUUID } from "node:crypto";
import { posix } from "node:path";
import { editInline } from "../../shared/tools/edit-inline";
import { escapeMarkdownAnchorLabel, renderMarkdownAnchorLabels } from "../../shared/markdown-anchors";
import type { ConversationMarkdownEdit, DocumentRevision } from "../../shared/forest-contracts";
import { parseForestRelativePath, parseUuid, type ResourceRecord, type TextRange } from "../../shared/forest-contracts";
import type {
  MarkdownProviderAnswer, MarkdownProviderRequest, MarkdownTaskAnswer, MarkdownTaskSelection, ProposedEdit, ProposedExtraction, ProviderReply,
} from "../../shared/provider-contracts";
import { proposeMarkdownEdits } from "../../shared/tools/propose-markdown-edits";
import type { ForestStore } from "../../store/forest-store";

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

export function prepareConversationMarkdownEdit(
  document: { text: string; revision: DocumentRevision },
  call: unknown,
  redirectPath?: string,
): ConversationMarkdownEdit {
  const { changes } = editInline.schema.parse(call);
  const { text, links, focus } = renderMarkdownAnchorLabels(document.text, redirectPath);
  const selection = focus && { ...focus, quote: text.slice(focus.from, focus.to) };
  const edits = changes.map(change => {
    const preview = { before: change.before, replacement: change.replacement };
    const range = markdownTarget(text, change.before, change.range, selection);
    if (!range) throw new Error("A proposed edit target is unavailable. Ask for an updated proposal.");
    const { from, to } = range;
    const link = links.find(link => from < link.visible.to && to > link.visible.from);
    if (!link) {
      const previous = links.findLast(link => link.visible.to <= from);
      const offset = previous ? previous.to - previous.visible.to : 0;
      return { from: from + offset, to: to + offset, before: change.before, replacement: change.replacement };
    }
    if (from < link.visible.from || to > link.visible.to) {
      if (change.replacement || from > link.visible.from || links.some(other =>
        other.visible.from < to && other.visible.to > to)) {
        throw new Error("Split the proposed change at Markdown Anchor boundaries.");
      }
      const previous = links.findLast(other => other.visible.to <= from && other !== link);
      const last = links.findLast(other => other.visible.to <= to)!;
      const start = from + (previous ? previous.to - previous.visible.to : 0);
      const end = to + last.to - last.visible.to;
      return { from: start, to: end, before: document.text.slice(start, end), replacement: "", preview };
    }
    if (from === link.visible.from && to === link.visible.to && change.replacement === "") {
      return { from: link.from, to: link.to, before: document.text.slice(link.from, link.to), replacement: "", preview };
    }
    return {
      from: link.labelFrom + escapeMarkdownAnchorLabel(link.label.slice(0, from - link.visible.from)).length,
      to: link.labelFrom + escapeMarkdownAnchorLabel(link.label.slice(0, to - link.visible.from)).length,
      before: escapeMarkdownAnchorLabel(change.before), replacement: escapeMarkdownAnchorLabel(change.replacement), preview,
    };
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
  answer: MarkdownProviderAnswer, signal: AbortSignal): Promise<MarkdownTaskAnswer> {
  if (answer.baseRevision !== source.revision) throw new Error("The proposed changes refer to an older Markdown revision.");
  const { extraction, ...result } = answer;
  if (!extraction) return result;
  const { path, ...target } = extraction;
  const replacement = sectionLink(source.relativePath, path, target.before);
  const createdFile = await store.createMarkdown(path, target.before, { source, signal });
  const edits = [...result.edits, { ...target, replacement }].sort((a, b) => a.from - b.from);
  return { ...result, edits, createdFile };
}
