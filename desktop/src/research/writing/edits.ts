import { randomUUID } from "node:crypto";
import { parseUuid } from "../../shared/forest-contracts";
import type { MarkdownProviderAnswer, MarkdownProviderRequest, ProviderReply } from "../../shared/provider-contracts";

export function parseMarkdownEdits(text: string, document: MarkdownProviderRequest["document"]): ProviderReply<MarkdownProviderAnswer> {
  try {
    const edits: unknown = JSON.parse(text.replace(/^\s*```(?:json)?\s*|\s*```\s*$/g, ""));
    if (!Array.isArray(edits) || edits.length > 40) throw new Error();
    const ranges = edits.map(({ before, replacement }) => {
      if (typeof before !== "string" || !before || typeof replacement !== "string") throw new Error();
      const from = document.text.indexOf(before);
      if (from < 0 || document.text.indexOf(before, from + 1) >= 0) throw new Error();
      return { id: parseUuid(randomUUID()), before, replacement, from, to: from + before.length };
    }).sort((a,b) => a.from - b.from);
    if (ranges.some((entry, i) => i && ranges[i-1].to > entry.from)) throw new Error();
    return { status: "completed", answer: { baseRevision: document.revision, text: "Suggested edits", edits: ranges } };
  } catch { return { status: "failed", code: "unavailable" }; }
}
