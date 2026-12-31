import type { ModelFileReferences } from "./model-files";
import type { ChatRequestSnapshot, DocumentRevision, EvidenceHistory, EvidenceSource, ForestRelativePath, ProviderFailure, ResourceRecord, TextRange, UUID, WebActivity } from "./forest-contracts";
import type { ResearchResponse, CitationClarification } from "./research-response";
import type { EffectiveSourceContext, NodeKind } from "../nodes/shared";
import type { ConversationToolDefinition } from "./tool-contracts";
import type { ModelCallConversation, TrafficContext } from "./model-calls";
import type { ModelId } from "./model-catalog";
import type { RequestedPdfPages } from "./tool-contracts/request-anchor-context";

export type TextFocus = TextRange & { unit: "utf16" };

export interface ProviderMessage extends ModelFileReferences {
  role: "user" | "assistant";
  text: string;
  messageRef?: string;
  focus?: TextFocus;
}

export type ProviderEvidence = { id: string } & (
  | { kind: "text"; text: string; focus?: TextFocus; location?: { kind: "pdf"; page: number } | { kind: "markdown"; lines: [number, number]; heading?: string } }
  | { kind: "image"; mimeType: "image/png"; page?: number; bytes: Uint8Array; focus?: boolean }
);

export type HostedContinuation = { items: Record<string, unknown>[] } & (
  | { endpoint: "chat/completions" | "responses"; model?: string }
  | { endpoint: "anthropic/v1/messages"; model: "deepseek-flash" }
);

export const providerToolDefinitions = Symbol("providerToolDefinitions");

export class UnsupportedContext extends Error {}

// The trusted host supplies the authorized conversation and evidence using local request IDs.
export interface ChatProviderRequest {
  messages: ProviderMessage[];
  evidence: ProviderEvidence[];
  contextStatus?: string[];
  hostedHistory?: HostedContinuation[];
  research?: {
    kind: NodeKind;
    source: EffectiveSourceContext;
    pdfContext?: {
      pageCount: number;
      window: RequestedPdfPages;
      textPages: number[];
      imagePages: number[];
      previousRequests: RequestedPdfPages[];
      previousWindows: RequestedPdfPages[];
      stopped?: string;
      remainingCalls: number;
    };
    conversationContextMode?: Extract<EffectiveSourceContext, { kind: "chat" }>["mode"];
    parentMarkdown?: { relativePath: string; sourceId?: string };
    tools: string[];
  };
  // The symbol keeps executable schemas out of cloned or serialized snapshots.
  [providerToolDefinitions]?: readonly ConversationToolDefinition[];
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
  | { status: "failed"; code: ProviderFailure; statusMessage?: string; contextRejected?: true }
  | { status: "canceled" };

// Accumulated user-visible response text. Awaiting the callback makes received text durable before continuing.
export type PartialAnswer = (text: string) => Promise<void>;

export interface ConversationSelection {
  readonly model: ModelId;
  readonly revision: number;
}

export interface ModelProvider {
  readonly titleInAnswer?: boolean;
  generateLabel?(question: string, signal: AbortSignal, conversation?: ModelCallConversation, root?: string,
    selection?: ConversationSelection): Promise<string | undefined>;
  answer(request: ChatProviderRequest, signal: AbortSignal, inspect?: (snapshot: ChatRequestSnapshot, received?: boolean) => Promise<void>,
    traffic?: TrafficContext, partial?: PartialAnswer, selection?: ConversationSelection): Promise<ProviderReply<ChatProviderAnswer>>;
  answerHosted?: ModelProvider["answer"];
  clarifyCitations?(citations: CitationClarification[], signal: AbortSignal, inspect?: Parameters<ModelProvider["answer"]>[2],
    traffic?: TrafficContext, selection?: ConversationSelection): Promise<string | undefined>;
}
