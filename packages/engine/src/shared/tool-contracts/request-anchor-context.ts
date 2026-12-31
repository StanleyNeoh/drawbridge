import { z } from "zod";

const name = "request_anchor_context";
const range = z.strictObject({ from: z.int().positive(), to: z.int().positive() })
  .refine(value => value.from <= value.to, "Range is reversed");

export const requestAnchorContext = {
  name, use: "conversation", kinds: ["pdf"],
  reply: "anchor-context",
  label: "Request Anchor Context",
  description: "Request a different page window from the Conversation's PDF Parent for this Turn.",
  instructions: `If you need a different page window from the parent PDF, call ${name}
with an inclusive one-based page range. Drawbridge resends the same question
with that window and extends it to include the Anchor page when needed.`,
  schema: z.strictObject({ name: z.literal(name), range }),
  example: { name, range: { from: 4, to: 5 } },
} as const;

export type RequestedPdfPages = z.infer<typeof range>;
