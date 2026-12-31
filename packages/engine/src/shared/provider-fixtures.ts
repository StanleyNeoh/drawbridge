import { parseDocumentRevision, parseUuid, type TextRange } from "./forest-contracts";
import type {
  ChatProviderAnswer,
  ChatProviderRequest,
  MarkdownProviderAnswer,
  MarkdownProviderRequest,
  ProviderReply,
} from "./provider-contracts";

interface ProviderFixture<Request, Answer> {
  request: Request;
  delayMs: number;
  reply: ProviderReply<Answer>;
}

export const branchAnswerFixture: ProviderFixture<ChatProviderRequest, ChatProviderAnswer> = {
  request: {
    messages: [
      { role: "user", text: "How do you compare strategies?" },
      { role: "assistant", text: "Expected log growth accounts for compounding. A total loss removes the chance to compound." },
      { role: "user", text: "Why does total loss matter?" },
      { role: "assistant", text: "After losing the full stake, wealth is zero." },
      { role: "user", text: "How would you check that?" },
    ],
    evidence: [{ id: "source-1", kind: "text", text: "An allocation can lose the full stake." }],
  },
  delayMs: 30,
  reply: {
    status: "completed",
    answer: {
      text: "Start with a factor of one and multiply it by zero.",
      citations: [{ claim: { from: 31, to: 50 }, evidenceIds: ["source-1"] }],
    },
  },
};

const documentText = [
  "# Growth strategy",
  "",
  "Expected log growth compares compounded wealth across outcomes.",
  "",
  "## Limits",
  "",
  "An allocation can lose the full stake.",
  "",
].join("\n");
const revision = parseDocumentRevision("sha256:589ad3bc9f866f239a4813407b6311ec1a19279c8a13d488835149e4fd640cc1");
const objective = "Expected log growth compares compounded wealth across outcomes.";
const limit = "An allocation can lose the full stake.";

function rangeFor(text: string): TextRange {
  const from = documentText.indexOf(text);
  return { from, to: from + text.length };
}

export const markdownEditsFixture: ProviderFixture<MarkdownProviderRequest, MarkdownProviderAnswer> = {
  request: {
    document: { text: documentText, revision },
    selection: { ...rangeFor(objective), quote: objective },
    messages: [{ role: "user", text: "Explain compounding and the loss constraint in their respective sections." }],
  },
  delayMs: 30,
  reply: {
    status: "completed",
    answer: {
      text: "I suggested one clarification in each section.",
      baseRevision: revision,
      edits: [
        {
          id: parseUuid("70000000-0000-4000-8000-000000000001"),
          ...rangeFor(objective),
          before: objective,
          replacement: "Expected log growth compares how wealth compounds across repeated outcomes.",
        },
        {
          id: parseUuid("70000000-0000-4000-8000-000000000002"),
          ...rangeFor(limit),
          before: limit,
          replacement: "If an allocation loses its full stake, none of that wealth remains to compound.",
        },
      ],
    },
  },
};

export const providerTimeoutFixture: ProviderFixture<ChatProviderRequest, ChatProviderAnswer> = {
  request: branchAnswerFixture.request,
  delayMs: 30,
  reply: { status: "failed", code: "timeout" },
};
