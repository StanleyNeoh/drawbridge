import type { ChatRequestSnapshot, DocumentRevision, EvidenceHistory, EvidenceSource, ForestRelativePath, ProviderFailure, ResourceRecord, TextRange, UUID, WebActivity } from "./forest-contracts";
import type { ResearchResponse } from "../research/prompts/research-reply";
import type { CitationClarification } from "../research/context/citations";
import type { EffectiveSourceContext, NodeKind } from "./nodes";
import type { ToolName } from "./tools";
import type { ModelCallConversation } from "./model-calls";

export interface ProviderMessage {
  role: "user" | "assistant";
  text: string;
  messageRef?: string;
  modelFile?: import("./model-files").ModelFileReference;
}

export type ProviderEvidence = { id: string } & (
  | { kind: "text"; text: string; location?: { kind: "pdf"; page: number } | { kind: "markdown"; lines: [number, number]; heading?: string } }
  | { kind: "image"; mimeType: "image/png"; page?: number; bytes: Uint8Array; focus?: boolean }
);

export type HostedContinuation = { items: Record<string, unknown>[] } & (
  | { endpoint: "chat/completions" | "responses"; model?: string }
  | { endpoint: "anthropic/v1/messages"; model: "deepseek-flash" }
);

// The trusted host supplies the authorized conversation and evidence using local request IDs.
export interface ChatProviderRequest {
  messages: ProviderMessage[];
  evidence: ProviderEvidence[];
  contextStatus?: string[];
  hostedHistory?: HostedContinuation[];
  research?: { kind: NodeKind; source: EffectiveSourceContext; conversationContextMode?: Extract<EffectiveSourceContext, { kind: "chat" }>["mode"]; tools: ToolName[] };
  instructions?: string;
  includeTitle?: boolean;
}

export interface ChatProviderAnswer {
  text: string;
  title?: string;
  research?: ResearchResponse;
  hostedContinuation?: HostedContinuation;
  web?: { sources: Extract<EvidenceSource, { kind: "web" }>[]; searches: EvidenceHistory["searches"]; activity: WebActivity[] };
  citations: Array<{ claim: TextRange; evidenceIds: string[] }>;
}

export interface MarkdownProviderRequest {
  document: { text: string; revision: DocumentRevision; relativePath?: ForestRelativePath };
  selection: MarkdownTaskSelection | { quote: string };
  messages: ProviderMessage[];
}

export interface MarkdownTaskSelection extends TextRange {
  quote: string;
}

export interface ProposedEdit extends TextRange {
  id: UUID;
  before: string;
  replacement: string;
}

export interface ProposedExtraction extends TextRange {
  id: UUID;
  before: string;
  path: ForestRelativePath;
}

export interface MarkdownProviderAnswer {
  text: string;
  baseRevision: DocumentRevision;
  edits: ProposedEdit[];
  extraction?: ProposedExtraction;
}

export type MarkdownTaskAnswer = Omit<MarkdownProviderAnswer, "extraction"> & { createdFile?: ResourceRecord };

export type ProviderReply<Answer> =
  | { status: "completed"; answer: Answer }
  | { status: "failed"; code: ProviderFailure }
  | { status: "canceled" };

export interface ModelProvider {
  readonly titleInAnswer?: boolean;
  generateLabel?(question: string, signal: AbortSignal, conversation?: ModelCallConversation, root?: string): Promise<string | undefined>;
  answer(request: ChatProviderRequest, signal: AbortSignal, inspect?: (snapshot: ChatRequestSnapshot, received?: boolean) => Promise<void>,
    conversation?: ModelCallConversation, root?: string): Promise<ProviderReply<ChatProviderAnswer>>;
  answerHosted?: ModelProvider["answer"];
  clarifyCitations?(citations: CitationClarification[], signal: AbortSignal, inspect?: Parameters<ModelProvider["answer"]>[2],
    conversation?: ModelCallConversation, root?: string): Promise<string | undefined>;
  propose(request: MarkdownProviderRequest, signal: AbortSignal): Promise<ProviderReply<MarkdownProviderAnswer>>;
}
