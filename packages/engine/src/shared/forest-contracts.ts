import type { ModelProviderId } from "./model-catalog";
import type { MarkdownSuggestionSettings } from "./markdown-suggestions";
import type { ModelFileReferences } from "./model-files";
import type { ConversationContextMode, ConversationSourceContext, PdfAnchorContext, ToolPreferences } from "../nodes/shared";

declare const uuidBrand: unique symbol;
declare const pathBrand: unique symbol;
declare const revisionBrand: unique symbol;

export type UUID = string & { readonly [uuidBrand]: true };
export type ForestRelativePath = string & { readonly [pathBrand]: true };
export type DocumentRevision = `sha256:${string}` & { readonly [revisionBrand]: true };

export function parseUuid(value: unknown): UUID {
  if (typeof value !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(value)) {
    throw new Error("Expected a canonical UUID");
  }
  return value as UUID;
}

const invalidPathCharacter = /[\\<>:"|?*\u0000-\u001f]/;
const windowsDevice = /^(?:con|prn|aux|nul|conin\$|conout\$|com[1-9¹²³]|lpt[1-9¹²³])$/i;

export function parseForestRelativePath(value: unknown): ForestRelativePath {
  if (typeof value !== "string" || invalidPathCharacter.test(value)) {
    throw new Error("Expected a forest-relative path with forward slashes");
  }
  const parts = value.split("/");
  if (parts.some(part => /^(?:\.git|git~\d+)$/i.test(part))) throw new Error("Reserved forest path");
  if (/^\.(?:chats|meta)$/i.test(parts[0]) || parts.some(part =>
    !part || /[. ]$/.test(part) || windowsDevice.test(part.split(".")[0].trimEnd())
  )) {
    throw new Error("Invalid forest-relative path segment");
  }
  return value as ForestRelativePath;
}

export function parseDocumentRevision(value: unknown): DocumentRevision {
  if (typeof value !== "string" || !/^sha256:[a-f0-9]{64}$/.test(value)) {
    throw new Error("Expected a SHA-256 document revision");
  }
  return value as DocumentRevision;
}

export interface ResourceRef {
  kind: "pdf" | "markdown" | "image";
  resourceId: UUID;
  relativePath: ForestRelativePath;
}

export function parseResourceRef(value: unknown): ResourceRef {
  if (typeof value !== "object" || value === null || !("kind" in value)
    || !("resourceId" in value) || !("relativePath" in value)) {
    throw new Error("Expected a resource reference");
  }
  const { kind } = value;
  if (kind !== "pdf" && kind !== "markdown" && kind !== "image") throw new Error("Unsupported resource kind");
  const relativePath = parseForestRelativePath(value.relativePath);
  const extension = kind === "pdf" ? /\.pdf$/i : kind === "markdown" ? /\.(?:md|markdown)$/i : /\.(?:png|jpe?g|webp|gif)$/i;
  if (!extension.test(relativePath)) throw new Error("Resource kind does not match its file extension");
  return { kind, resourceId: parseUuid(value.resourceId), relativePath };
}

export interface ResourceRecord extends ResourceRef, Partial<ForestReference> {
  revision: DocumentRevision;
  title?: string;
  sourceContext?: PdfAnchorContext;
  // Keep the identity of an explicitly deleted source for saved research.
  deleted?: true;
}

// Text offsets are a half-open range in UTF-16 code units.
export interface TextRange {
  from: number;
  to: number;
}

export interface QuotedRange extends TextRange {
  quote: string;
  /** Reader-visible wording when a selection crosses Markdown formatting delimiters. */
  visibleQuote?: string;
  prefix: string;
  suffix: string;
}

export function visiblePassageText(text: QuotedRange): string {
  if (typeof text.visibleQuote !== "string" || !text.visibleQuote.trim()) return text.quote;
  // The display copy may omit Markdown delimiters, but may only use characters
  // from the verified raw range, in their original order.
  let position = 0;
  for (const char of text.visibleQuote) {
    const next = text.quote.indexOf(char, position);
    if (next < 0) return text.quote;
    position = next + char.length;
  }
  return text.visibleQuote;
}

export interface MarkdownAnchorV1 {
  version: 1;
  kind: "markdown-text";
  source: ResourceRef & { kind: "markdown" };
  /** Redirect for Virtual Nodes. */
  redirectPath?: string;
  /** Stable identifier of a direct File Node tag. */
  linkId?: string;
  revision: DocumentRevision;
  text: QuotedRange;
}

export interface PdfTextAnchorV1 {
  version: 1;
  kind: "pdf-text";
  source: ResourceRef & { kind: "pdf" };
  revision: DocumentRevision;
  // Zero-based index in the saved document.
  pageIndex: number;
  extractionVersion: string;
  text: QuotedRange;
}

export interface PdfRegionAnchorV1 {
  version: 1;
  kind: "pdf-region";
  source: ResourceRef & { kind: "pdf" };
  revision: DocumentRevision;
  pageIndex: number;
  // Fractions of the page's width and height, measured from the top left at its intrinsic rotation.
  region: { x: number; y: number; width: number; height: number };
  screenshotId: UUID;
}

export interface ChatTextAnchorV1 {
  version: 1;
  kind: "chat-text";
  chatId: UUID;
  messageId: UUID;
  revision: DocumentRevision;
  text: QuotedRange;
}

export interface WholeAnswerAnchorV1 {
  version: 1;
  kind: "whole-answer";
  chatId: UUID;
  messageId: UUID;
  revision: DocumentRevision;
}

export interface ImageRegionAnchorV1 {
  version: 1;
  kind: "image-region";
  source: ResourceRef & { kind: "image" };
  revision: DocumentRevision;
  region: PdfRegionAnchorV1["region"];
  screenshotId: UUID;
}

export type SourceAnchorV1 = MarkdownAnchorV1 | PdfTextAnchorV1 | PdfRegionAnchorV1 | ImageRegionAnchorV1;
export type PassageAnchorV1 = SourceAnchorV1 | ChatTextAnchorV1 | WholeAnswerAnchorV1;
export type DeletionTarget = PassageAnchorV1 | { kind: "conversation" | "note" | "highlight" | "image"; id: string };
export type ChatParentV1 =
  | { kind: "source"; anchor: SourceAnchorV1 }
  | { kind: "branch"; anchor: ChatTextAnchorV1 };

export type ChatDraft = ChatParentV1 | { kind: "unanchored-branch"; chatId: UUID };
export type QuestionTarget = ChatDraft | { kind: "standalone" } | { kind: "continue"; chatId: string } |
  { kind: "document"; resourceId: string };

export interface QuestionReceipt { chatId: UUID; questionId: UUID; attemptId: UUID }

export interface Question {
  target: QuestionTarget;
  question: string;
  scope?: ResearchScope;
}

export type AttemptStatus = "queued" | "running" | "completed" | "failed" | "canceled" | "interrupted";
export type ProviderFailure = "timeout" | "invalid-key" | "rate-limit" | "content-filter" | "unavailable";

export interface ChatMessage extends ModelFileReferences {
  id: UUID;
  text: string;
  revision: DocumentRevision;
  createdAt: string;
}

export interface ResearchScope {
  maximumSourceContext: ContextLimit;
  resourceIds: UUID[];
  requestWebSearch: boolean;
  sourcePage?: number;
}

export type EvidenceSource =
  | { id: string; kind: "local"; anchor: SourceAnchorV1; lines?: [number, number]; excerpt?: string }
  | { id: string; kind: "chat"; anchor: ChatTextAnchorV1; title: string; excerpt: string }
  | { id: string; kind: "unavailable"; title: string; excerpt: string; resourceId?: UUID; revision?: DocumentRevision }
  | { id: string; kind: "web"; title: string; url: string; excerpt: string; reportedQuote?: string; section?: string };

export type WebToolStatus = "dispatched" | "completed" | "failed";
export interface WebPage { url: string; title: string; snippet?: string; imageUrl?: string }
export type WebActivity =
  | { kind: "search"; status: WebToolStatus; queries: string[]; hits: WebPage[]; imageSearch?: true }
  | { kind: "open" | "find"; status: WebToolStatus; page: WebPage; pattern?: string };

export function webUrl(value: unknown): value is string {
  if (typeof value !== "string" || !/^https?:\/\//i.test(value)) return false;
  try {
    const url = new URL(value);
    return !!url.hostname && !url.username && !url.password;
  } catch { return false; }
}

export interface EvidenceHistory {
  sources: EvidenceSource[];
  skipped: string[];
  searches: { query: string; status: "dispatched" | "completed" | "failed" }[];
  webActivity?: WebActivity[];
  toolActivity?: { label: string; status: "completed" | "skipped" | "failed" }[];
  citations: { claim: TextRange; evidenceIds: string[] }[];
}

export interface ChatRequestSnapshot {
  callId?: string;
  calledAt?: number;
  provider: ModelProviderId;
  endpoint?: "responses" | "beta/completions" | "beta/chat/completions" | "anthropic/v1/messages" | "v1/messages";
  purpose?: "web-tool" | "citation-resolution" | "hosted-answer" | "local-citations" | "citation-clarification";
  prompt: string;
  body: Record<string, unknown>;
  response?: string;
  partial?: boolean;
}

export type SavedRequest = ChatRequestSnapshot & { callId: string; calledAt: number };

export interface ConversationMarkdownEdit {
  status: "pending" | "accepted" | "discarded";
  baseRevision: DocumentRevision;
  edits: Array<TextRange & { before: string; replacement: string; preview?: { before: string; replacement: string } }>;
}

export type ChatAttemptV1 = { id: UUID; startedAt: string; evidence?: EvidenceHistory; provider?: ModelProviderId; requests?: SavedRequest[]; statusMessage?: string; attachmentUnavailable?: true; partialText?: string } & (
  | { status: "queued" | "running" }
  | { status: "completed"; finishedAt: string; answer: ChatMessage; markdownFile?: ResourceRef; markdownEdit?: ConversationMarkdownEdit }
  | { status: "failed"; finishedAt: string; code: ProviderFailure }
  | { status: "canceled" | "interrupted"; finishedAt: string }
);

export interface ChatRecordV1 {
  version: 1;
  id: UUID;
  treeId: UUID;
  reference?: ForestReference;
  // Required for an unanchored Conversation Parent. Null means no Turn had completed at the fork.
  parentHistoryThrough?: UUID | null;
  sourceContext?: ConversationSourceContext;
  label?: string;
  labelOrigin?: "pending" | "manual" | "generated";
  bookmarked?: boolean;
  folder?: ForestRelativePath;
  turns: Array<{ question: ChatMessage; attempt: ChatAttemptV1; previousAttempts?: ChatAttemptV1[]; sourcePage?: number; scope?: ResearchScope }>;
}

export type ForestNodeRef = { kind: "chat" | "markdown" | "pdf" | "image"; id: UUID };
export interface ForestReference {
  parent: ForestNodeRef;
  anchor?: PassageAnchorV1;
}

export interface ParentChange {
  node: ForestNodeRef;
  parent: ForestNodeRef | null;
  keepParent?: true;
  anchor?: PassageAnchorV1;
  capture?: Uint8Array;
  destinationFolder?: string;
}

export interface ParentChangePreview {
  version: string;
}

export function refreshAnchorPath<A extends PassageAnchorV1>(anchor: A, resolve: (source: ResourceRef) => ForestRelativePath): A {
  if (!("source" in anchor)) return anchor;
  const relativePath = resolve(anchor.source);
  return relativePath === anchor.source.relativePath ? anchor : { ...anchor, source: { ...anchor.source, relativePath } };
}

export function referenceAt(anchor: PassageAnchorV1): ForestReference {
  const parent: ForestNodeRef = "source" in anchor
    ? { kind: anchor.source.kind, id: anchor.source.resourceId }
    : { kind: "chat", id: anchor.chatId };
  return { parent, anchor };
}
export function parseForestNodeRef(input: unknown): ForestNodeRef {
  if (!input || typeof input !== "object" || !("kind" in input) || !("id" in input) ||
      (input.kind !== "chat" && input.kind !== "markdown" && input.kind !== "pdf" && input.kind !== "image")) {
    throw new Error("Invalid forest node reference");
  }
  return { kind: input.kind, id: parseUuid(input.id) };
}
export type ForestChildSummary = ForestNodeRef & {
  title: string;
  metaPath: string;
  filename?: string;
  anchor?: PassageAnchorV1;
};
export type ForestLinks = Record<string, ForestChildSummary[]>;

export interface NoteDraft extends Partial<ForestReference> {
  version: 1;
  id: UUID;
  title?: string;
  body: string;
}

export interface NoteRecordV1 extends NoteDraft {
  relativePath: ForestRelativePath;
  parent: ForestNodeRef;
}

export interface SearchExclusions {
  resourceIds: UUID[];
  directories: ForestRelativePath[];
}

export interface PageWindow { before: number; after: number; allPages?: boolean }

export interface ForestSettings {
  pageWindow?: PageWindow;
  conversationContextMode?: ConversationContextMode;
  markdownSuggestion?: MarkdownSuggestionSettings;
  toolPreferences?: ToolPreferences;
  webSearch: "ask" | "automatic" | "off";
  otherResources: "ask" | "allow" | "deny";
  exclusions: SearchExclusions;
  model: { provider: ModelProviderId; modelId: string };
}

export function conversationWebPolicy(settings: ForestSettings, tree?: TreeRecordV1) {
  return settings.webSearch === "off" ? "off" : tree?.overrides.webSearch ?? settings.webSearch ?? "ask";
}

export type ContextLimit = "passage" | "paragraph" | "section" | "resource";

export interface QuestionContext {
  maximumSourceContext: ContextLimit;
  requestWebSearch: boolean;
}

// A question approval is for this attempt. Retrying obtains a new attempt ID.
export type SearchApproval =
  | { kind: "question"; attemptId: UUID; resourceIds: UUID[] }
  | { kind: "tree"; treeId: UUID; resourceIds: UUID[] };

export interface TreeRecordV1 {
  libraryFolder?: string;
  titleOrigin?: "manual" | "generated";
  version: 1;
  id: UUID;
  title: string;
  root: ResourceRef | { kind: "chat"; chatId: UUID };
  overrides: Partial<ForestSettings>;
  carriedApproval?: Extract<SearchApproval, { kind: "tree" }>;
}

export type ForestRootEntry =
  | { kind: "file" | "folder"; relativePath: string }
  | { kind: "chat" | "pdf" | "markdown" | "image"; id: UUID };

export interface ForestManifest {
  version: 2;
  id: UUID;
  settings: ForestSettings;
  resources: ResourceRecord[];
  trees: TreeRecordV1[];
  children?: ForestRootEntry[];
}

export function chatLink(chatId: UUID): string {
  return `drawbridge:chat/${chatId}`;
}

export function parseChatLink(href: unknown): UUID {
  const prefix = "drawbridge:chat/";
  if (typeof href !== "string" || !href.startsWith(prefix)) throw new Error("Expected a Drawbridge chat link");
  return parseUuid(href.slice(prefix.length));
}
