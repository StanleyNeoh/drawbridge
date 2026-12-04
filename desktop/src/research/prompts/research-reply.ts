import { z } from "zod";
import { nodeDefinitions } from "../../shared/nodes";
import type { ChatProviderRequest } from "../../shared/provider-contracts";
import { createMarkdownFile } from "../../shared/tools/create-markdown-file";
import { editInline } from "../../shared/tools/edit-inline";
import { expandSourceContext } from "../../shared/tools/expand-source-context";
import { ocrToMarkdown } from "../../shared/tools/ocr-to-markdown";
import { requestAnchorContext } from "../../shared/tools/request-anchor-context";
import type { ToolName } from "../../shared/tools";

const nonempty = z.string().regex(/\S/);
const evidenceSchema = z.union([
  z.strictObject({ sourceId: nonempty, quote: nonempty.nullable() }),
  z.strictObject({ messageRef: nonempty, quote: nonempty }),
]);
const localCitationSchema = z.strictObject({ answerQuote: nonempty, evidence: z.array(evidenceSchema).min(1) });
const defaultTools = [expandSourceContext.name, createMarkdownFile.name] as const;

function toolCallSchema(tools: readonly ToolName[]) {
  return z.union([
    tools.includes(expandSourceContext.name) ? expandSourceContext.schema : z.never(),
    tools.includes(requestAnchorContext.name) ? requestAnchorContext.schema : z.never(),
    tools.includes(createMarkdownFile.name) ? createMarkdownFile.schema : z.never(),
    tools.includes(editInline.name) ? editInline.schema : z.never(),
    tools.includes(ocrToMarkdown.name) ? ocrToMarkdown.schema : z.never(),
  ]);
}

function structuredSchema(tools: readonly ToolName[]) {
  return z.strictObject({
    answerMarkdown: z.string(),
    localCitations: z.array(localCitationSchema),
    toolCalls: z.array(toolCallSchema(tools)),
  }).superRefine((reply, context) => {
    const requested = reply.toolCalls.some(call => call.name === requestAnchorContext.name);
    if (requested && (reply.answerMarkdown !== "" || reply.localCitations.length || reply.toolCalls.length !== 1)) {
      context.addIssue({ code: "custom", message: "An Anchor Context request must be the only tool call in its reply" });
    }
    const expands = reply.toolCalls.some(call => call.name === expandSourceContext.name);
    if (expands && (reply.answerMarkdown !== "" || reply.localCitations.length ||
      reply.toolCalls.some(call => call.name !== expandSourceContext.name))) {
      context.addIssue({ code: "custom", message: "Context expansion must be a separate reply" });
    }
    if (!reply.answerMarkdown.trim() && (!reply.toolCalls.length || reply.localCitations.length)) {
      context.addIssue({ code: "custom", message: "An answer or tool call is required" });
    }
  });
}

export type ResearchResponse = z.infer<ReturnType<typeof structuredSchema>>;
export type ResearchToolCall = ResearchResponse["toolCalls"][number];
export type LocalCitation = z.infer<typeof localCitationSchema>;

function hostedSchema(tools: readonly ToolName[]) {
  return z.strictObject({ localCitations: z.array(localCitationSchema), toolCalls: z.array(toolCallSchema(tools)) });
}

function validateImageQuotes(citations: LocalCitation[], imageIds: ReadonlySet<string>) {
  for (const { evidence } of citations) {
    for (const item of evidence) {
      if ("sourceId" in item && item.quote === null && !imageIds.has(item.sourceId)) {
        throw new Error("A null quote requires a supplied image region");
      }
    }
  }
}

export function parseResearchResponse(text: string, imageIds: ReadonlySet<string>, tools: readonly ToolName[] = defaultTools): ResearchResponse {
  const reply = structuredSchema(tools).parse(JSON.parse(text));
  validateImageQuotes(reply.localCitations, imageIds);
  return reply;
}

export function parseHostedResearchResponse(text: string, imageIds: ReadonlySet<string>, tools: readonly ToolName[] = defaultTools): ResearchResponse {
  const block = /(?:^|\r?\n)<drawbridge>([\s\S]*?)<\/drawbridge>\s*$/.exec(text);
  if (!block) throw new Error("Missing terminal Drawbridge metadata");
  const reply = hostedSchema(tools).parse(JSON.parse(block[1]));
  const answerMarkdown = text.slice(0, block.index).trimEnd();
  const answer = structuredSchema(tools).parse({ answerMarkdown, ...reply });
  validateImageQuotes(answer.localCitations, imageIds);
  return answer;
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

function structuredEnding(tools: readonly ToolName[]) {
  const expansion = tools.includes(expandSourceContext.name)
    ? expandSourceContext.instructions + " For this reply, leave answerMarkdown and localCitations empty."
    : "";
  const requested = tools.includes(requestAnchorContext.name)
    ? requestAnchorContext.instructions + " Return just that tool call, with empty answerMarkdown and localCitations."
    : "";
  const markdown = tools.includes(createMarkdownFile.name) ? createMarkdownFile.instructions : "";
  return [
    "Return one JSON object matching this schema.\n" + JSON.stringify(z.toJSONSchema(structuredSchema(tools))),
    "Include answerMarkdown, localCitations, and toolCalls. Use empty arrays when there are no citations or calls.",
    localCitationInstructions, expansion, requested, markdown,
    tools.includes(editInline.name) && editInline.instructions,
    tools.includes(ocrToMarkdown.name) && ocrToMarkdown.instructions,
    "Example JSON\n" + JSON.stringify(example, null, 2),
  ].filter(Boolean).join("\n\n");
}

function hostedEnding(tools: readonly ToolName[]) {
  const expansion = tools.includes(expandSourceContext.name)
    ? expandSourceContext.instructions + " For this reply, return only a <drawbridge> block with expansion calls and an empty localCitations array."
    : "";
  const requested = tools.includes(requestAnchorContext.name)
    ? requestAnchorContext.instructions + " Return only a <drawbridge> block with that tool call and an empty localCitations array."
    : "";
  return [
    "Use hosted web search when it helps answer the question. Attach native web citations to the claims they support. Include a short source quote or section heading when you can identify it precisely.",
    expansion, requested,
    tools.includes(createMarkdownFile.name) && createMarkdownFile.instructions,
    tools.includes(editInline.name) && editInline.instructions,
    tools.includes(ocrToMarkdown.name) && ocrToMarkdown.instructions,
    `When answering, write the final Markdown followed by a <drawbridge> block on a new line.
Use an empty toolCalls array when no Forest tool is needed. Include localCitations for claims supported by local evidence,
or use an empty array. Keep native web citations in the Markdown.`,
    localCitationInstructions,
    "Put the <drawbridge> block last, without code fences. Its contents must match this schema.\n" + JSON.stringify(z.toJSONSchema(hostedSchema(tools))),
    expansion && `Example source context request\n<drawbridge>\n${JSON.stringify({ localCitations: [], toolCalls: [expandSourceContext.example] })}\n</drawbridge>`,
    requested && `Example Anchor Context request\n<drawbridge>\n${JSON.stringify({ localCitations: [], toolCalls: [requestAnchorContext.example] })}\n</drawbridge>`,
  ].filter(Boolean).join("\n\n");
}

export const researchFollowUp = "Use the updated supplied source context and availability above to continue answering the original question.";

export function researchInstructions(mode: "structured" | "hosted", research?: ChatProviderRequest["research"]) {
  const tools = research?.tools ?? defaultTools;
  const source = research && nodeDefinitions[research.source.kind].sourceContext.instructions(research.source);
  const kind = research && research.kind !== research.source.kind
    ? nodeDefinitions[research.kind].sourceContext.instructions(nodeDefinitions[research.kind].sourceContext.resolve(undefined, {
      conversationContextMode: research.conversationContextMode,
    }))
    : undefined;
  return [shared, kind, source, mode === "hosted" ? hostedEnding(tools) : structuredEnding(tools)].filter(Boolean).join("\n\n");
}
