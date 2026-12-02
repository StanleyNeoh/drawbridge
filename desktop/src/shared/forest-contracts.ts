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
  kind: "pdf" | "markdown";
  resourceId: UUID;
  relativePath: ForestRelativePath;
}

export function parseResourceRef(value: unknown): ResourceRef {
  if (typeof value !== "object" || value === null || !("kind" in value)
    || !("resourceId" in value) || !("relativePath" in value)) {
    throw new Error("Expected a resource reference");
  }
  const { kind } = value;
  if (kind !== "pdf" && kind !== "markdown") throw new Error("Unsupported resource kind");
  const relativePath = parseForestRelativePath(value.relativePath);
  const extension = kind === "pdf" ? /\.pdf$/i : /\.(?:md|markdown)$/i;
  if (!extension.test(relativePath)) throw new Error("Resource kind does not match its file extension");
  return { kind, resourceId: parseUuid(value.resourceId), relativePath };
}

export interface ResourceRecord extends ResourceRef {
  revision: DocumentRevision;
}

// Text offsets are a half-open range in UTF-16 code units.
export interface TextRange {
  from: number;
  to: number;
}

export interface QuotedRange extends TextRange {
  quote: string;
  prefix: string;
  suffix: string;
}

export interface MarkdownAnchorV1 {
  version: 1;
  kind: "markdown-text";
  source: ResourceRef & { kind: "markdown" };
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

export type SourceAnchorV1 = MarkdownAnchorV1 | PdfTextAnchorV1 | PdfRegionAnchorV1;
export type PassageAnchorV1 = SourceAnchorV1 | ChatTextAnchorV1 | WholeAnswerAnchorV1;
export type ChatParentV1 =
  | { kind: "source"; anchor: SourceAnchorV1 }
  | { kind: "branch"; anchor: ChatTextAnchorV1 };

export type AttemptStatus = "queued" | "running" | "completed" | "failed" | "canceled" | "interrupted";
export type ProviderFailure = "timeout" | "invalid-key" | "rate-limit" | "unavailable";

export interface ChatMessage {
  id: UUID;
  text: string;
  revision: DocumentRevision;
  createdAt: string;
}

export interface ResearchScope {
  maximumSourceContext: ContextLimit;
  resourceIds: UUID[];
  requestWebSearch: boolean;
}

export interface ResearchPrompt {
  id: UUID;
  chatId: UUID;
  attemptId: UUID;
  request: { kind: "resources"; paths: string[] } | { kind: "web"; query: string };
}
export type ResearchDecision = { kind: "deny" | "once" | "tree" } | { kind: "web"; query: string };

export type EvidenceSource =
  | { id: string; kind: "local"; anchor: SourceAnchorV1; lines?: [number, number] }
  | { id: string; kind: "web"; title: string; url: string; excerpt: string };

export interface EvidenceHistory {
  sources: EvidenceSource[];
  skipped: string[];
  searches: { query: string; status: "dispatched" | "completed" | "failed" }[];
  citations: { claim: TextRange; evidenceIds: string[] }[];
}

export type ChatAttemptV1 = { id: UUID; startedAt: string; evidence?: EvidenceHistory } & (
  | { status: "queued" | "running" }
  | { status: "completed"; finishedAt: string; answer: ChatMessage }
  | { status: "failed"; finishedAt: string; code: ProviderFailure }
  | { status: "canceled" | "interrupted"; finishedAt: string }
);

export interface ChatRecordV1 {
  version: 1;
  id: UUID;
  treeId: UUID;
  parent: ChatParentV1 | null;
  label?: string;
  bookmarked?: boolean;
  turns: Array<{ question: ChatMessage; attempt: ChatAttemptV1; scope?: ResearchScope }>;
}

export interface NoteRecordV1 {
  version: 1;
  id: UUID;
  anchor: PassageAnchorV1;
  title?: string;
  body: string;
}

export interface SearchExclusions {
  resourceIds: UUID[];
  directories: ForestRelativePath[];
}

export interface ForestSettings {
  webSearch: "ask" | "automatic";
  otherResources: "ask" | "allow" | "deny";
  exclusions: SearchExclusions;
  model: { provider: "mock" | "deepseek"; modelId: string };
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

export interface ForestManifestV1 {
  version: 1;
  id: UUID;
  settings: ForestSettings;
  resources: ResourceRecord[];
  trees: TreeRecordV1[];
}

export function chatLink(chatId: UUID): string {
  return `drawbridge:chat/${chatId}`;
}

export function parseChatLink(href: unknown): UUID {
  const prefix = "drawbridge:chat/";
  if (typeof href !== "string" || !href.startsWith(prefix)) throw new Error("Expected a Drawbridge chat link");
  return parseUuid(href.slice(prefix.length));
}
