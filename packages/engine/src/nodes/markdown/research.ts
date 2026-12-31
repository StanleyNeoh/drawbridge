import type { EffectiveSourceContext } from "../types";
import { parser } from "@lezer/markdown";
import { visiblePassageText, type QuotedRange, type ResourceRecord, type SourceAnchorV1 } from "../../shared/forest-contracts";
import { markdownAnchorKey, markdownWithoutTags } from "../../shared/markdown-anchors";
import { excerpt, fullRange, maximumExcerpt, validMarkdownCursor } from "../../research/context/ranges";
import type { SourceInput } from "../../research/context/source-input";
import { DocumentResearchNode } from "../research-types";

export class MarkdownResearchNode extends DocumentResearchNode {
  resolveAnchorContext() {
    return { kind: "markdown", mode: "whole-file" } as const;
  }

  anchorContextInstructions(context: EffectiveSourceContext) {
    if (context.kind !== "markdown") throw new Error("Expected Markdown source context");
    return "Use the supplied Markdown document as source context. When available, use the zero-length focus range as the cursor position and use heading and line locations to distinguish passages.";
  }

  override acceptsCurrentRevision(context: EffectiveSourceContext | undefined) {
    return context?.kind === "markdown";
  }

  override evidenceAnchor(anchor: SourceAnchorV1 | undefined, stale: boolean) {
    return stale && anchor?.kind === "markdown-text" && !markdownAnchorKey(anchor) ? undefined : anchor;
  }

  override toolEvidence(resource: ResourceRecord, content: string | Uint8Array) {
    return typeof content === "string" ? { parentMarkdown: { text: content, revision: resource.revision } } : {};
  }

  protected verifySelection(anchor: SourceAnchorV1, content: string | Uint8Array) {
    if (anchor.kind !== "markdown-text" || typeof content !== "string" || !validMarkdownCursor(content, anchor.text)) {
      throw new Error("Invalid Markdown cursor position");
    }
  }

  async retrieve({ content, original, file, revision, add, pages, root, limit, question, result }: SourceInput) {
    if (typeof content !== "string") throw new Error("Expected Markdown source content");
    const source = { resourceId: file.resourceId, relativePath: file.relativePath };
    if (root?.kind === "markdown") {
      const active = original?.kind === "markdown-text" ? markdownAnchorKey(original) : undefined;
      const { text: rendered, focus: selection } = markdownWithoutTags(content, active);
      if (active && !selection) result.history.skipped.push(file.relativePath + " (Anchor location unavailable)");
      if (rendered.trim()) add({ version: 1, kind: "markdown-text", source: { ...source, kind: "markdown" }, revision, text: fullRange(content) },
        [1, content.split("\n").length], rendered, selection);
      return;
    }
    const selectedText = original?.kind === "markdown-text" ? original.text : undefined;
    const addMarkdown = (text: QuotedRange, selection?: QuotedRange, heading?: string) => {
      const line = content.slice(0, text.from).split("\n").length;
      const readable = selection && text.from === selection.from && text.to === selection.to ? visiblePassageText(selection) : undefined;
      add({ version: 1, kind: "markdown-text", source: { ...source, kind: "markdown" }, revision, text },
        [line, line + text.quote.split("\n").length - 1], readable,
        selection && { from: Math.max(0, selection.from - text.from), to: Math.min(text.quote.length, selection.to - text.from) }, heading);
    };
    if (selectedText && content.slice(selectedText.from, selectedText.to) !== selectedText.quote) return;
    if (pages) {
      const { heading, ...text } = markdownSection(content, selectedText, question);
      if (text.quote.trim()) addMarkdown(text, selectedText, heading);
    } else {
      const text = excerpt(content, selectedText, limit, question);
      if (text) addMarkdown(text, selectedText);
    }
  }
}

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
