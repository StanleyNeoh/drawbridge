import { z } from "zod";
import type { ChatProviderRequest } from "./provider-contracts";

export const markdownSuggestionSettings = z.strictObject({
  mode: z.enum(["window", "full"]),
  before: z.int().nonnegative(),
  after: z.int().nonnegative(),
  includeParent: z.boolean().optional(),
}).refine(({ mode, before, after }) => mode === "full" || before > 0 || after > 0);

export type MarkdownSuggestionSettings = z.infer<typeof markdownSuggestionSettings>;
export const defaultMarkdownSuggestion: MarkdownSuggestionSettings = { mode: "window", before: 800, after: 800 };

export interface WritingContext {
  mode: MarkdownSuggestionSettings["mode"];
  prefix: string;
  suffix: string;
  parent?: Pick<ChatProviderRequest, "instructions" | "messages" | "evidence">;
}

export function suggestionContext(prefix: string, suffix = "", settings = defaultMarkdownSuggestion): WritingContext {
  const { mode, before, after } = settings;
  if (mode === "full") return { mode, prefix, suffix };
  // CodeMirror offsets use UTF-16. Keep each slice within budget without splitting a surrogate pair.
  let start = Math.max(0, prefix.length - before);
  let end = Math.min(suffix.length, after);
  if (start && /[\uDC00-\uDFFF]/.test(prefix.charAt(start))) start++;
  if (end < suffix.length && /[\uD800-\uDBFF]/.test(suffix.charAt(end - 1))) end--;
  return { mode, prefix: prefix.slice(start), suffix: suffix.slice(0, end) };
}
