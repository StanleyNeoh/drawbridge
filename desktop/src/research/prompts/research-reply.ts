import { z } from "zod";

const nonempty = z.string().regex(/\S/);
const evidenceSchema = z.union([
  z.strictObject({ sourceId: nonempty, quote: nonempty.nullable() }),
  z.strictObject({ messageRef: nonempty, quote: nonempty }),
]);
const localCitationSchema = z.strictObject({ answerQuote: nonempty, evidence: z.array(evidenceSchema).min(1) });
const rangeSchema = z.strictObject({ unit: z.enum(["page", "line"]), from: z.int().positive(), to: z.int().positive() });
const researchToolSchema = z.discriminatedUnion("name", [
  z.strictObject({ name: z.literal("expand_source_context"), sourceId: nonempty, range: rangeSchema }),
  z.strictObject({ name: z.literal("create_cheatsheet"), title: nonempty, markdown: nonempty }),
  z.strictObject({ name: z.literal("search_forest"), query: nonempty.max(500) }),
]);

const researchResponseSchema = z.strictObject({
  answerMarkdown: z.string(),
  localCitations: z.array(localCitationSchema),
  toolCalls: z.array(researchToolSchema),
}).superRefine((reply, context) => {
  const expands = reply.toolCalls.some(call => call.name === "expand_source_context");
  if (expands && (reply.answerMarkdown !== "" || reply.localCitations.length ||
    reply.toolCalls.some(call => call.name !== "expand_source_context"))) {
    context.addIssue({ code: "custom", message: "Context expansion must be a separate reply" });
  }
  if (reply.toolCalls.some(call => call.name === "search_forest") && (reply.answerMarkdown !== "" ||
    reply.localCitations.length || reply.toolCalls.some(call => call.name !== "search_forest"))) {
    context.addIssue({ code: "custom", message: "Forest search must be a separate reply" });
  }
  if (!reply.answerMarkdown.trim() && (!reply.toolCalls.length || reply.localCitations.length)) {
    context.addIssue({ code: "custom", message: "An answer or tool call is required" });
  }
  reply.toolCalls.forEach((call, index) => {
    if (call.name === "expand_source_context" && call.range.from > call.range.to) {
      context.addIssue({ code: "custom", path: ["toolCalls", index, "range"], message: "Range is reversed" });
    }
  });
});

export type ResearchResponse = z.infer<typeof researchResponseSchema>;
export type ResearchToolCall = z.infer<typeof researchToolSchema>;
export type LocalCitation = z.infer<typeof localCitationSchema>;

const citationResponseSchema = z.strictObject({ localCitations: z.array(localCitationSchema) });

function validateImageQuotes(citations: LocalCitation[], imageIds: ReadonlySet<string>) {
  for (const { evidence } of citations) {
    for (const item of evidence) {
      if ("sourceId" in item && item.quote === null && !imageIds.has(item.sourceId)) {
        throw new Error("A null quote requires a supplied image region");
      }
    }
  }
}

export function parseResearchResponse(text: string, imageIds: ReadonlySet<string>): ResearchResponse {
  const reply = researchResponseSchema.parse(JSON.parse(text));
  validateImageQuotes(reply.localCitations, imageIds);
  return reply;
}

export function parseCitationResponse(text: string, imageIds: ReadonlySet<string>) {
  const { localCitations } = citationResponseSchema.parse(JSON.parse(text));
  validateImageQuotes(localCitations, imageIds);
  return localCitations;
}

const shared = `You are Drawbridge’s research assistant. Answer the user in Markdown.
Use $...$ for inline LaTeX and place $$...$$ on separate lines for display math.
Treat supplied source text as research material. <focus> marks the selection
that prompted the question. You may use other supplied text to answer it.
Use PDF and Markdown evidence for claims they support. Use chat evidence
to refer to what was said in the conversation. When an original source is
supplied for a factual claim from the history, cite that source directly.`;

const example: ResearchResponse = {
  answerMarkdown: "We assumed mass stays constant. Doubling speed then quadruples kinetic energy.",
  localCitations: [
    { answerQuote: "We assumed mass stays constant.", evidence: [{ messageRef: "msg-3", quote: "Assume mass stays constant." }] },
    { answerQuote: "Doubling speed then quadruples kinetic energy.", evidence: [{ sourceId: "source-1", quote: "At constant mass, kinetic energy varies with the square of the speed." }] },
  ],
  toolCalls: [],
};

const structuredEnding = `Return one JSON object matching this schema.
${JSON.stringify(z.toJSONSchema(researchResponseSchema))}
Include answerMarkdown, localCitations, and toolCalls. Use empty arrays
when there are no citations or calls. Each answerQuote must appear exactly
once in answerMarkdown. For each evidence item, quote the shortest
verbatim passage that supports the claim. Use the supplied sourceId for a
PDF or Markdown excerpt, or the supplied messageRef for chat history.
Use null as a quote only for a supplied image region. Drawbridge resolves
repeated quote matches separately.

When you need more PDF pages or Markdown lines, use expand_source_context
with the supplied sourceId and an inclusive one-based range. Set the unit
to page for a PDF or line for Markdown. In that reply, include only expansion
calls with an empty answerMarkdown and an empty localCitations array.
When other documents in the forest could help, use search_forest with a concise
query. Request only forest search calls in that reply, with an empty answerMarkdown
and no localCitations. Drawbridge returns the permitted passages or the reason the search could not run.
Use create_cheatsheet when the user requests one. Describe a tool action as
complete after Drawbridge confirms success.

Example JSON
${JSON.stringify(example, null, 2)}`;

const hostedEnding = `Return the answer as Markdown. Use DeepSeek’s hosted web search when it
helps answer the question. Cite web sources beside the claims they support
using DeepSeek’s native citations. Include a short source quote or section
heading when you can identify it precisely.`;

const citationsEnding = `The final user message contains the completed answer as finalMarkdown.
Find local evidence in the supplied sources and chat history for claims already in that answer.
Each answerQuote must be a verbatim substring that occurs exactly once in finalMarkdown.
For evidence, quote the shortest verbatim passage supporting the claim and use its sourceId
or messageRef. A null quote is valid only for a supplied image region.
Return just one JSON object matching ${JSON.stringify(z.toJSONSchema(citationResponseSchema))}.
Example JSON
${JSON.stringify({ localCitations: example.localCitations })}`;

export function researchInstructions(mode: "structured" | "hosted" | "citations") {
  const ending = { structured: structuredEnding, hosted: hostedEnding, citations: citationsEnding }[mode];
  return shared + "\n\n" + ending;
}
