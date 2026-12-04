import { parseUuid } from "./forest-contracts";
import type { TextRange } from "./forest-contracts";

export const markdownRedirectDirectory = ".meta/redirects";

export interface MarkdownAnchorReview {
  currentLabel: string;
  label: string;
  version: string;
}

export function parseMarkdownRedirectPath(value: unknown): string {
  const match = typeof value === "string" && /^\.meta\/redirects\/([0-9a-f-]+)\.json$/.exec(value);
  if (!match) throw new Error("Invalid Markdown Anchor redirect path");
  parseUuid(match[1]);
  return match[0];
}

export interface MarkdownAnchorLink extends TextRange {
  path: string;
  label: string;
  labelFrom: number;
  labelTo: number;
}

export function markdownAnchorLinks(text: string): MarkdownAnchorLink[] {
  const links: MarkdownAnchorLink[] = [];
  for (const match of text.matchAll(/\[\[(\.meta\/redirects\/[0-9a-f-]+\.json)\|((?:\\[\\\]]|\\(?![\\\]])|\](?!\])|[^\\\]])*)\]\]/g)) {
    let path: string;
    try { path = parseMarkdownRedirectPath(match[1]); } catch { continue; }
    const from = match.index;
    const labelFrom = from + path.length + 3;
    const labelTo = labelFrom + match[2].length;
    links.push({ path, label: match[2].replace(/\\([\\\]])/g, "$1"), from, to: labelTo + 2, labelFrom, labelTo });
  }
  return links;
}

export function renderMarkdownAnchorLabels(text: string, active?: string) {
  let rendered = "";
  let from = 0;
  const links = markdownAnchorLinks(text).map(link => {
    rendered += text.slice(from, link.from);
    const visible = { from: rendered.length, to: rendered.length + link.label.length };
    rendered += link.label;
    from = link.to;
    return { ...link, visible };
  });
  return { text: rendered + text.slice(from), links, focus: links.find(link => link.path === active)?.visible };
}

export const escapeMarkdownAnchorLabel = (label: string) => label.replace(/[\\\]]/g, "\\$&");

export function formatMarkdownAnchorLink(path: string, label: string) {
  return `[[${path}|${escapeMarkdownAnchorLabel(label)}]]`;
}

export function markdownWithAnchorLabels(text: string) {
  let result = "";
  let from = 0;
  for (const link of markdownAnchorLinks(text)) {
    result += text.slice(from, link.from) + link.label;
    from = link.to;
  }
  return result + text.slice(from);
}
