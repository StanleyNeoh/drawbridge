import { parseUuid, type MarkdownAnchorV1 } from "./forest-contracts";
import type { TextRange } from "./forest-contracts";

export const markdownRedirectDirectory = ".meta/redirects";

export function parseMarkdownRedirectPath(value: unknown): string {
  const match = typeof value === "string" && /^\.meta\/redirects\/([0-9a-f-]+)\.json$/.exec(value);
  if (!match) throw new Error("Invalid Markdown Anchor redirect path");
  parseUuid(match[1]);
  return match[0];
}

export const markdownAnchorTag = "\u2693";

export function parseFileLinkId(value: unknown) {
  if (typeof value !== "string" || !value.startsWith("file:")) throw new Error("Invalid Markdown file link");
  parseUuid(value.slice(5));
  return value;
}

export function markdownAnchorKey(anchor: MarkdownAnchorV1) {
  return anchor.linkId ?? anchor.redirectPath;
}

export function parseMarkdownAnchorKey(value: unknown) {
  return typeof value === "string" && value.startsWith("file:") ? parseFileLinkId(value) : parseMarkdownRedirectPath(value);
}

export interface MarkdownAnchorLink extends TextRange {
  path: string;
  href?: string;
  labelFrom: number;
  labelTo: number;
}

export function formatMarkdownTag(href: string, fileId?: string) {
  const link = "[" + markdownAnchorTag + "](" + href + ")";
  return fileId ? link + "<!--drawbridge:" + fileId + "-->" : link;
}

export function markdownAnchorLinks(text: string): MarkdownAnchorLink[] {
  const links: MarkdownAnchorLink[] = [];
  const pattern = /\[\u2693\]\(([^()\s]+)\)<!--drawbridge:(file:[0-9a-f-]+)-->|\[\u2693\]\((?:\.\.\/)*(\.meta\/redirects\/[0-9a-f-]+\.json)\)/g;
  for (const match of text.matchAll(pattern)) {
    const [, href, id, redirect] = match;
    let path: string;
    try { path = parseMarkdownAnchorKey(id ?? redirect); } catch { continue; }
    const from = match.index;
    links.push({ path, href, from, to: from + match[0].length, labelFrom: from + 1, labelTo: from + 2 });
  }
  return links;
}

// Offsets in the text supplied to the Model exclude tag syntax.
export function markdownWithoutTags(source: string, active?: string) {
  let text = "";
  let from = 0;
  const links = markdownAnchorLinks(source).map(link => {
    text += source.slice(from, link.from);
    from = link.to;
    return { ...link, offset: text.length };
  });
  const position = links.find(link => link.path === active)?.offset;
  // Keep tags at either boundary outside the mapped passage.
  function rawOffset(position: number, end = false) {
    const previous = links.findLast(link => end ? link.offset < position : link.offset <= position);
    return position + (previous ? previous.to - previous.offset : 0);
  }
  return { text: text + source.slice(from), links, rawOffset,
    focus: position === undefined ? undefined : { from: position, to: position } };
}

// Only re-locate unambiguous evidence. The saved citation remains tied to its original revision.
export function locateMarkdownCitation(source: string, savedQuote: string) {
  const quote = markdownWithoutTags(savedQuote).text;
  if (!quote.trim()) return;
  const { text, rawOffset } = markdownWithoutTags(source);
  const index = text.indexOf(quote);
  if (index < 0 || index !== text.lastIndexOf(quote)) return;
  const from = rawOffset(index);
  const to = rawOffset(index + quote.length, true);
  return { from, to, quote: source.slice(from, to) };
}
