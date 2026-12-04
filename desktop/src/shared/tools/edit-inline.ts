import { z } from "zod";
import { markdownEditTarget } from "./propose-markdown-edits";

const name = "edit_inline";

export const editInline = {
  name,
  label: "Edit inline",
  description: "Propose changes to the Parent Markdown Document for review in the Conversation.",
  instructions: `Use edit_inline when asked to edit the Parent Markdown Document. Call it once with
all proposed non-overlapping changes. Use before for the exact text and replacement for the new text.
Use the document as supplied, with focus tags removed and Anchor links represented by their labels.
For repeated text, use a zero-based UTF-16 range from inclusive to exclusive. A change without a range
resolves against the focused passage first, then a unique occurrence in the document.
When editing a link label, target just the text within the label. Split changes at label boundaries to
keep links intact. To delete a link together with its label, replace the entire label with an empty string.
Changes require the user's approval. Describe them as proposals.`,
  schema: z.strictObject({
    name: z.literal(name),
    changes: z.array(z.strictObject({ ...markdownEditTarget, replacement: z.string() })).min(1).max(40),
  }),
} as const;
