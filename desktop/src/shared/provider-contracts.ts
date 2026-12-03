import type { ChatRequestSnapshot, DocumentRevision, ProviderFailure, TextRange, UUID } from "./forest-contracts";

export interface ProviderMessage {
  role: "user" | "assistant";
  text: string;
}

export type ProviderEvidence = { id: string } & (
  | { kind: "text"; text: string }
  | { kind: "image"; mimeType: "image/png"; page?: number; bytes: Uint8Array }
);

// The trusted host supplies the authorized conversation and evidence using local request IDs.
export interface ChatProviderRequest {
  messages: ProviderMessage[];
  evidence: ProviderEvidence[];
}

export interface ChatProviderAnswer {
  text: string;
  suggestedSearch?: string;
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
  propose(request: MarkdownProviderRequest, signal: AbortSignal): Promise<ProviderReply<MarkdownProviderAnswer>>;
}
