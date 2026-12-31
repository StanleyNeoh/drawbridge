import { z } from "zod";
import type { ConversationToolDefinition } from "./tool-contracts";

const nonempty = z.string().regex(/\S/);
const evidenceSchema = z.union([
  z.strictObject({ sourceId: nonempty, quote: nonempty.nullable() }),
  z.strictObject({ messageRef: nonempty, quote: nonempty }),
]);
const localCitationSchema = z.strictObject({ answerQuote: nonempty, evidence: z.array(evidenceSchema).min(1) });

function toolCallSchema(tools: readonly ConversationToolDefinition[]) {
  const schemas = tools.map(tool => tool.schema);
  return z.array(schemas.length ? z.union(schemas) : z.never()).max(1);
}

export function structuredSchema(tools: readonly ConversationToolDefinition[]) {
  return z.strictObject({
    answerMarkdown: z.string(),
    localCitations: z.array(localCitationSchema),
    toolCalls: toolCallSchema(tools),
  }).superRefine((reply, context) => {
    for (const tool of tools) {
      if (!tool.reply || !reply.toolCalls.some(call => call.name === tool.name)) continue;
      if (reply.answerMarkdown !== "" || reply.localCitations.length || reply.toolCalls.length !== 1) {
        context.addIssue({ code: "custom", message: "An Anchor Context request must be the only tool call in its reply" });
      }
    }
    if (!reply.answerMarkdown.trim() && (!reply.toolCalls.length || reply.localCitations.length)) {
      context.addIssue({ code: "custom", message: "An answer or tool call is required" });
    }
  });
}

export type ResearchResponse = z.infer<ReturnType<typeof structuredSchema>>;
export type LocalCitation = z.infer<typeof localCitationSchema>;

export function hostedSchema(tools: readonly ConversationToolDefinition[]) {
  return z.strictObject({ localCitations: z.array(localCitationSchema), toolCalls: toolCallSchema(tools) });
}

export type AmbiguousQuote = {
  claim: string;
  source: string;
  quote: string;
  candidates: Array<{ matchId: string; before: string; after: string }>;
};

export type CitationClarification = AmbiguousQuote & { citationId: string };
