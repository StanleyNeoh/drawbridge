import { z } from "zod";

const name = "propose_markdown_edits";
export const markdownEditTarget = {
  before: z.string().min(1),
  range: z.strictObject({ from: z.int().nonnegative(), to: z.int().positive() })
    .refine(range => range.to > range.from, "The target range is empty or reversed").optional(),
};
export const markdownReplacement = z.strictObject({ ...markdownEditTarget, replacement: z.string() });
export const markdownExtraction = z.strictObject({ ...markdownEditTarget, kind: z.literal("extract"), path: z.string().min(1) });

export const proposeMarkdownEdits = {
  name, use: "editor", kinds: ["markdown"],
  label: "Propose Markdown edits",
  description: "Propose replacements or extract a section to a new Markdown file.",
  instructions: `Return only a JSON array of disjoint changes. Use before for the exact source text.
Return [] if the target or action is unclear or no safe change is needed.
For an inline edit, include replacement with the new text, e.g. [{"before":"teh","replacement":"the"}].
Include range to identify a specific
occurrence of repeated text. The range uses zero-based UTF-16 offsets, with from inclusive
and to exclusive. A change without a range resolves against the selected text first, then a
unique occurrence in the document.
When the user asks to factor out a section, return a change with kind set to "extract"
and path set to a new forest-relative Markdown filename. If the user leaves the filename
open, choose a descriptive filename beside the source file. Include the exact section
in before. Include at most one extraction per request. Drawbridge creates the new file
from the section and offers the relative link as a change for review.`,
  schema: z.array(z.union([markdownReplacement, markdownExtraction])).max(40),
} as const;
