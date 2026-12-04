import type { ChatRequestSnapshot, DocumentRevision, EvidenceHistory, EvidenceSource, ProviderFailure, TextRange, UUID, WebActivity } from "./forest-contracts";
import type { ResearchResponse } from "../research/prompts/research-reply";
import type { CitationClarification } from "../research/context/citations";

export interface ProviderMessage {
  role: "user" | "assistant";
  text: string;
  messageRef?: string;
}

export type ProviderEvidence = { id: string } & (
  | { kind: "text"; text: string; location?: { kind: "pdf"; page: number } | { kind: "markdown"; lines: [number, number]; heading?: string } }
  | { kind: "image"; mimeType: "image/png"; page?: number; bytes: Uint8Array }
);

export interface HostedContinuation {
  endpoint: "chat/completions" | "responses";
  items: Record<string, unknown>[];
}

// The trusted host supplies the authorized conversation and evidence using local request IDs.
export interface ChatProviderRequest {
  messages: ProviderMessage[];
  evidence: ProviderEvidence[];
  contextStatus?: string[];
  hostedHistory?: HostedContinuation[];
}

export interface ChatProviderAnswer {
  text: string;
  research?: ResearchResponse;
  hostedContinuation?: HostedContinuation;
  web?: { sources: Extract<EvidenceSource, { kind: "web" }>[]; searches: EvidenceHistory["searches"]; activity: WebActivity[] };
  citations: Array<{ claim: TextRange; evidenceIds: string[] }>;
}

export interface MarkdownProviderRequest {
  document: { text: string; revision: DocumentRevision };
  selection: { quote: string };
  messages: ProviderMessage[];
}

export interface ProposedEdit extends TextRange {
  id: UUID;
  before: string;
  replacement: string;
}

export interface MarkdownProviderAnswer {
  text: string;
  baseRevision: DocumentRevision;
  edits: ProposedEdit[];
}

export type ProviderReply<Answer> =
  | { status: "completed"; answer: Answer }
  | { status: "failed"; code: ProviderFailure }
  | { status: "canceled" };

export interface ModelProvider {
  answer(request: ChatProviderRequest, signal: AbortSignal, inspect?: (snapshot: ChatRequestSnapshot, received?: boolean) => Promise<void>): Promise<ProviderReply<ChatProviderAnswer>>;
  answerHosted?: ModelProvider["answer"];
  clarifyCitations?(citations: CitationClarification[], signal: AbortSignal, inspect?: Parameters<ModelProvider["answer"]>[2]): Promise<string | undefined>;
  propose(request: MarkdownProviderRequest, signal: AbortSignal): Promise<ProviderReply<MarkdownProviderAnswer>>;
}
