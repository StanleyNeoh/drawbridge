import { parser } from "@lezer/markdown";
import { visiblePassageText, type QuotedRange } from "../../shared/forest-contracts";
import { markdownAnchorLinks } from "../../shared/markdown-anchors";
import { excerpt, focused, fullRange, maximumExcerpt } from "../context/ranges";
import type { SourceInput } from "../context/source-input";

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

export async function retrieveMarkdown({ content, original, file, revision, add, pages, expansion, root, limit, question, result }: SourceInput) {
  if (typeof content !== "string") throw new Error("Expected Markdown source content");
  const source = { resourceId: file.resourceId, relativePath: file.relativePath };
  if (root?.kind === "markdown" && !expansion && (!original || original.kind === "markdown-text" && original.redirectPath)) {
    const active = original?.kind === "markdown-text" ? original.redirectPath : undefined;
    let rendered = "";
    let from = 0;
    let selection: { from: number; to: number } | undefined;
    for (const link of markdownAnchorLinks(content)) {
      rendered += content.slice(from, link.from);
      if (link.path === active && !selection) selection = { from: rendered.length, to: rendered.length + link.label.length };
      rendered += link.label;
      from = link.to;
    }
    rendered += content.slice(from);
    if (active && !selection) result.history.skipped.push(file.relativePath + " (Anchor location unavailable)");
    if (rendered.trim()) add({ version: 1, kind: "markdown-text", source: { ...source, kind: "markdown" }, revision, text: fullRange(content) },
      [1, content.split("\n").length], rendered, selection ? focused(rendered, selection) : rendered);
    return;
  }
  const selectedText = original?.kind === "markdown-text" ? original.text : undefined;
  const addMarkdown = (text: QuotedRange, selection?: QuotedRange, heading?: string) => {
    const line = content.slice(0, text.from).split("\n").length;
    const readable = selection && text.from === selection.from && text.to === selection.to ? visiblePassageText(selection) : undefined;
    add({ version: 1, kind: "markdown-text", source: { ...source, kind: "markdown" }, revision, text },
      [line, line + text.quote.split("\n").length - 1], readable,
      pages || expansion || root ? focused(text.quote, selection && { from: Math.max(0, selection.from - text.from), to: Math.min(text.quote.length, selection.to - text.from) }) : undefined, heading);
  };
  if (expansion) {
    const starts = [0, ...[...content.matchAll(/\n/g)].map(match => match.index + 1)];
    if (expansion.unit !== "line" || expansion.to > starts.length) throw new Error("Markdown range is unavailable");
    let ranges = [{ from: starts[expansion.from - 1], to: starts[expansion.to] === undefined ? content.length : starts[expansion.to] - 1 }];
    for (const item of result.history.sources) {
      if (item.kind !== "local" || item.anchor.kind !== "markdown-text" || item.anchor.source.resourceId !== file.resourceId ||
        item.anchor.revision !== revision) continue;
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
  if (root?.kind === "markdown" && root.mode === "whole-file") {
    if (selectedText) {
      const { heading, ...section } = markdownSection(content, selectedText, question);
      if (section.quote.trim()) addMarkdown(section, selectedText, heading);
    }
    if (content.trim()) addMarkdown(fullRange(content), selectedText);
  } else if (pages) {
    const { heading, ...text } = markdownSection(content, selectedText, question);
    if (text.quote.trim()) addMarkdown(text, selectedText, heading);
  } else {
    const text = excerpt(content, selectedText, limit, question);
    if (text) addMarkdown(text, selectedText);
  }
}
