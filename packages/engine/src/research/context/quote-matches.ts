import { GFM, parser } from "@lezer/markdown";
import { markdownWithoutTags } from "../../shared/markdown-anchors";
import type { QuotedRange, TextRange } from "../../shared/forest-contracts";

const markdown = parser.configure(GFM);
type Projection = { text: string; offsets: number[] };

function sourceProjection(raw: string, omitTags: boolean): Projection {
  const { text, links } = omitTags ? markdownWithoutTags(raw) : { text: raw, links: [] };
  let next = 0, skipped = 0;
  const offsets = Array.from({ length: text.length }, (_, index) => {
    while (links[next]?.offset === index) {
      const tag = links[next++];
      skipped += tag.to - tag.from;
    }
    return index + skipped;
  });
  return { text, offsets };
}

function pdfProjection(raw: string, readable: string): Projection | undefined {
  let from = 0;
  const offsets: number[] = [];
  for (let index = 0; index < readable.length; index++) {
    const character = readable[index];
    offsets.push(from);
    if (character === raw[from]) from++;
    else if (character !== "\n") return;
  }
  return { text: readable, offsets };
}

function markdownProjection({ text: raw, offsets: sourceOffsets }: Projection): Projection {
  const omitted = new Uint8Array(raw.length);
  markdown.parse(raw).iterate({ enter(node) {
    if (/(?:Mark|Delimiter)$/.test(node.name) || ["URL", "LinkTitle", "CodeInfo"].includes(node.name)) {
      if (node.name === "URL" && !["Link", "Image"].includes(node.node.parent?.name ?? "")) return;
      omitted.fill(1, node.from, node.to);
    } else if (node.name === "Escape") omitted[node.from] = 1;
  } });
  let text = "";
  const offsets: number[] = [];
  for (let index = 0; index < raw.length; index++) {
    if (omitted[index]) continue;
    text += raw[index];
    offsets.push(sourceOffsets[index]);
  }
  return { text, offsets };
}

export function markdownDisplayRange(raw: string, range: TextRange) {
  const { text, offsets } = markdownProjection(sourceProjection(raw, true));
  const from = offsets.findIndex(offset => offset >= range.from);
  if (from < 0) return "";
  const to = offsets.findIndex(offset => offset >= range.to);
  return text.slice(from, to < 0 ? undefined : to);
}

function normalize(view: Projection) {
  let text = "";
  const offsets: number[] = [];
  for (let index = 0; index < view.text.length; index++) {
    const character = view.text[index];
    if (/\s/u.test(character)) {
      if (!text || text.endsWith(" ")) continue;
      text += " ";
    } else text += character;
    offsets.push(view.offsets[index]);
  }
  return { text, offsets };
}

export function sourceMatches(raw: string, quote: string, kind: "pdf" | "markdown" | "text", readable?: string) {
  const primary = sourceProjection(raw, kind === "markdown");
  const display = kind === "markdown" ? markdownProjection(primary) : kind === "pdf" && readable ? pdfProjection(raw, readable) : undefined;
  const normalized = (text: string) => text.replace(/\s+/gu, " ").trim();
  const needle = normalized(quote);
  if (!needle) return [];
  const matches: TextRange[] = [];
  for (const view of [primary, display].filter((value): value is Projection => !!value).map(normalize)) {
    for (let index = view.text.indexOf(needle); index >= 0; index = view.text.indexOf(needle, index + 1)) {
      const match = { from: view.offsets[index], to: view.offsets[index + needle.length - 1] + 1 };
      if (!matches.some(item => item.from === match.from && item.to === match.to)) matches.push(match);
    }
  }
  return matches.sort((left, right) => left.from - right.from || left.to - right.to);
}

export function quotedRange(raw: string, { from, to }: TextRange, displayed: string): QuotedRange {
  const quote = raw.slice(from, to);
  return { from, to, quote, prefix: raw.slice(Math.max(0, from - 32), from), suffix: raw.slice(to, to + 32),
    ...(displayed !== quote ? { visibleQuote: displayed } : {}) };
}
