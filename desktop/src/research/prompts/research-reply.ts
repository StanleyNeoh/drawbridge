import { z } from "zod";

const nonempty = z.string().regex(/\S/);
const evidenceSchema = z.union([
  z.strictObject({ sourceId: nonempty, quote: nonempty.nullable() }),
  z.strictObject({ messageRef: nonempty, quote: nonempty }),
]);
const localCitationSchema = z.strictObject({ answerQuote: nonempty, evidence: z.array(evidenceSchema).min(1) });
const rangeSchema = z.strictObject({ unit: z.enum(["page", "line"]), from: z.int().positive(), to: z.int().positive() })
  .refine(range => range.from <= range.to, "Range is reversed");
const expandSourceContext = z.strictObject({ name: z.literal("expand_source_context"), sourceId: nonempty, range: rangeSchema });
const researchToolSchema = z.discriminatedUnion("name", [
  expandSourceContext,
  z.strictObject({ name: z.literal("create_cheatsheet"), title: nonempty, markdown: nonempty }),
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
  if (!reply.answerMarkdown.trim() && (!reply.toolCalls.length || reply.localCitations.length)) {
    context.addIssue({ code: "custom", message: "An answer or tool call is required" });
  }
});

export type ResearchResponse = z.infer<typeof researchResponseSchema>;
export type ResearchToolCall = z.infer<typeof researchToolSchema>;
export type LocalCitation = z.infer<typeof localCitationSchema>;

const hostedMetadataSchema = z.union([
  z.strictObject({ localCitations: z.array(localCitationSchema), toolCalls: z.array(expandSourceContext).max(0) }),
  z.strictObject({ localCitations: z.array(localCitationSchema).max(0), toolCalls: z.array(expandSourceContext).min(1) }),
]);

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

export function parseHostedResearchResponse(text: string, imageIds: ReadonlySet<string>): ResearchResponse {
  const block = /(?:^|\r?\n)<drawbridge>([\s\S]*?)<\/drawbridge>\s*$/.exec(text);
  if (!block) throw new Error("Missing terminal Drawbridge metadata");
  const reply = hostedMetadataSchema.parse(JSON.parse(block[1]));
  const answerMarkdown = text.slice(0, block.index).trimEnd();
  if (Boolean(answerMarkdown.trim()) === Boolean(reply.toolCalls.length)) {
    throw new Error("Return either an answer or a context request");
  }
  validateImageQuotes(reply.localCitations, imageIds);
  return { answerMarkdown, ...reply };
}

const shared = `You are Drawbridge’s research assistant. Answer the user in Markdown.
Use $...$ for inline LaTeX and place $$...$$ on separate lines for display math.
Treat supplied source text as research material. <focus> marks the selected
passage, image region, or chat text. If the user asks “What is this?”,
“Explain this?”, “Explain?”, or another question with an ambiguous subject,
use the focused selection as the subject. Follow an explicitly named subject
when supplied. Use surrounding context when it helps answer the question.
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

const localCitationInstructions = `Each answerQuote must be a verbatim span that appears
exactly once in the Markdown answer. Group one or more evidence items for
that claim in the same evidence array. Use the supplied sourceId for a PDF
or Markdown excerpt, or messageRef for chat history. For each evidence
item, copy the shortest verbatim quote that supports the claim. Use null
as a quote only for a supplied image region.`;

const expansionInstructions = `When you need more context from a supplied PDF or Markdown
source, use expand_source_context with its sourceId and an inclusive,
one-based range containing unit, from, and to. Use page for PDFs and line
for Markdown. The from value must be less than or equal to to. Drawbridge
will return the permitted ranges or explain why they are unavailable.`;

const structuredEnding = `Return one JSON object matching this schema.
${JSON.stringify(z.toJSONSchema(researchResponseSchema))}
Include answerMarkdown, localCitations, and toolCalls. Use empty arrays
when there are no citations or calls. ${localCitationInstructions}

${expansionInstructions} In that reply, include only expansion calls with
an empty answerMarkdown and an empty localCitations array.
Use create_cheatsheet with a title and Markdown content in the markdown
field when Drawbridge asks you to prepare a cheatsheet file. Describe a
tool action as complete after Drawbridge confirms success.

Example JSON
${JSON.stringify(example, null, 2)}`;

const hostedEnding = `Use DeepSeek’s hosted web search when it helps answer the question.
Attach native web citations to the claims they support. Include a short
source quote or section heading when you can identify it precisely.

Return exactly one of these two response forms:

1. ${expansionInstructions} For this response, return only a <drawbridge>
   block containing the expansion calls and an empty localCitations array.
2. When you can answer the question, write the final Markdown followed by
   one <drawbridge> block on a new line. Set toolCalls to an empty array.
   Include localCitations for claims supported by supplied local evidence,
   or use an empty array. Keep native web citations in the Markdown.

${localCitationInstructions}

Put the <drawbridge> block last, without code fences. Its contents must
be valid JSON matching this schema:
${JSON.stringify(z.toJSONSchema(hostedMetadataSchema))}

Example request for more PDF context:
<drawbridge>
{"localCitations":[],"toolCalls":[{"name":"expand_source_context","sourceId":"source-1","range":{"unit":"page","from":4,"to":5}}]}
</drawbridge>`;

export function researchInstructions(mode: "structured" | "hosted") {
  const ending = mode === "hosted" ? hostedEnding : structuredEnding;
  return shared + "\n\n" + ending;
}
