import { z } from "zod";

const name = "expand_source_context";
const example = { name, sourceId: "source-1", range: { unit: "page", from: 4, to: 5 } };
const range = z.strictObject({ unit: z.enum(["page", "line"]), from: z.int().positive(), to: z.int().positive() })
  .refine(value => value.from <= value.to, "Range is reversed");

export const expandSourceContext = {
  name,
  label: "Expand source context",
  description: "Request another range of pages or lines from a supplied source.",
  instructions: `When you need more context from a supplied PDF or Markdown source, use ${name}
with its sourceId and an inclusive one-based range. Use page for PDFs and
line for Markdown. The from value must be less than or equal to to.
Drawbridge returns the permitted ranges or explains why they are unavailable.`,
  schema: z.strictObject({ name: z.literal(name), sourceId: z.string().regex(/\S/), range }),
  example,
} as const;

export type ResearchSourceExpansion = z.infer<typeof range>;
