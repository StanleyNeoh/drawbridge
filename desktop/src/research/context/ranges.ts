import type { ContextLimit, QuotedRange } from "../../shared/forest-contracts";

export function validRange(content: string, text: { from: number; to: number; quote: string }) {
  return Number.isInteger(text.from) && Number.isInteger(text.to) && text.from >= 0 && text.to > text.from
    && text.to <= content.length && content.slice(text.from, text.to) === text.quote;
}

export function focused(text: string, selection?: Pick<QuotedRange, "from" | "to">) {
  const escape = (value: string) => value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
  if (!selection) return escape(text);
  return escape(text.slice(0, selection.from)) + "<focus>" + escape(text.slice(selection.from, selection.to)) +
    "</focus>" + escape(text.slice(selection.to));
}

export function fullRange(quote: string): QuotedRange {
  return { from: 0, to: quote.length, quote, prefix: "", suffix: "" };
}

export const maximumExcerpt = 6000;
export function excerpt(text: string, selected: QuotedRange | undefined, limit: ContextLimit, question: string): QuotedRange | undefined {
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
