import { z } from "zod";
import { markdownExtraction, markdownReplacement } from "./propose-markdown-edits";

const name = "edit_inline";
const initialInsertion = z.strictObject({
  before: z.literal(""),
  range: z.strictObject({ from: z.literal(0), to: z.literal(0) }).optional(),
  replacement: z.string().regex(/\S/),
});

export const blankInsertion = `When asked to edit the blank Parent Markdown Document, propose one edit_inline call for review.
For the initial insertion, use before "" and put the full Markdown in replacement.
Return one change: {"name":"edit_inline","changes":[{"before":"","replacement":"# Heading"}]}.`;

export const editInline = {
  name, use: "conversation", kinds: ["markdown"],
  label: "Edit inline",
  description: "Propose changes to the Parent Markdown Document for review in the Conversation.",
  instructions: String.raw`Use edit_inline when asked to edit the Parent Markdown Document. The tool targets that
document automatically, including when the Conversation has no selected passage. Call it once with
all proposed non-overlapping changes. Use before for the exact text and replacement for the new text.
Use the document text exactly as supplied. An empty focus range marks a cursor position.
Drawbridge maintains Anchor Tags separately from the text.
Encode Markdown and LaTeX as JSON strings exactly once. For example, use {"replacement":"$\\frac{1}{2}$"}
on the wire for Markdown containing $\frac{1}{2}$.
For repeated text, use a zero-based UTF-16 range from inclusive to exclusive.
Without a range, the target text must occur exactly once in the document.
To factor out a section, include at most one extraction with kind "extract", the exact text in before, and the
new forest-relative Markdown filename in path. Saving the section and reviewing the proposed relative link are separate steps.
Changes require the user's approval. Describe them as proposals.`,
  schema: z.strictObject({
    name: z.literal(name),
    changes: z.array(z.union([markdownReplacement, initialInsertion, markdownExtraction])).min(1).max(40),
  }),
} as const;
