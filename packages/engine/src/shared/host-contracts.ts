import type { ChatRecordV1, Question, QuestionReceipt, DeletionTarget, ForestManifestV1, ForestNodeRef, ForestSettings, NoteRecordV1, ParentChange, ParentChangePreview, PassageAnchorV1, PdfRegionAnchorV1, ResourceRecord } from "./forest-contracts";
import type { ImageRecord } from "./image-records";
import type { MarkdownTaskAnswer, MarkdownTaskSelection } from "./provider-contracts";
import type { ChatSummary } from "./chat-summary";
import type { ConversationContextMode, ConversationSourceContext, PdfAnchorContext } from "../nodes/types";
import type { SearchMatch } from "./discovery";

export interface DeletionPlan { notes: string[]; chats: string[]; anchors: string[];
  files: { kind: Exclude<ForestNodeRef["kind"], "chat">; id: string; path: string }[]; revision: string }
type ForestResearchSettingsPatch = Partial<Pick<ForestSettings, "pageWindow" | "webSearch" | "conversationContextMode" | "markdownSuggestion" | "toolPreferences">>;
type ResearchSettingsArgs = [tree: null, patch: ForestResearchSettingsPatch, revoke?: boolean]
  | [tree: string, patch: { sourceContext: ConversationSourceContext | undefined }, revoke?: boolean];

export interface ForestSession {
  sessionId: string;
  name: string;
  directory: string;
  location: import("../../../cloud/src/index").WorkspaceLocation;
  forest: ForestManifestV1;
  chats: ChatSummary[];
  warnings: string[];
  availableResourceIds: string[];
  folders: string[];
  otherFiles: string[];
  images?: ImageRecord[];
  notes?: NoteRecordV1[];
  links?: import("./forest-contracts").ForestLinks;
  anchors?: Array<{id:string; anchor:PassageAnchorV1}>;
}

export type MarkdownBranchDraft = {
  parent: ForestNodeRef;
  anchor?: PassageAnchorV1;
  capture?: Uint8Array;
  title: string;
  body: string;
};

export type MarkdownBranchResult =
  | { status: "saved"; id: string }
  | { status: "anchor-unavailable" }
  | { status: "parent-unavailable" };

export interface SendQuestion extends Question {
  attachments?: import("./model-files").ModelFileSelection[];
}

export interface ForestWorkbenchApi {
  pasteFiles(folder: string): Promise<import("./file-import").FileImportResult[]>;
  dropFiles(folder: string, files: File[]): Promise<import("./file-import").FileImportResult[]>;
  moveEntry(path: string, folder: string, kind: "file" | "folder"): Promise<void>;
  renameFile(path: string, name: string): Promise<void>;
  planEntryDeletion(path: string, kind: "file" | "folder"): Promise<{ version: string; research?: DeletionPlan }>;
  deleteEntry(path: string, kind: "file" | "folder", version: string): Promise<void>;
  planSelectedDeletion(entries: { path: string; kind: "file" | "folder" }[]): Promise<{ version: string; research?: DeletionPlan }>;
  deleteSelected(entries: { path: string; kind: "file" | "folder" }[], version: string): Promise<void>;
  moveChat(id: string, folder: string): Promise<void>;
  previewParentChange(change: ParentChange): Promise<ParentChangePreview>;
  confirmParentChange(change: ParentChange, version: string): Promise<void>;
  createEntry(folder: string, name: string, kind: "file" | "folder"): Promise<void>;
  readChat(id: string): Promise<ChatRecordV1>;
  search(query: string, resourceId: string, kind: string, unavailable: boolean, offset?: number): Promise<SearchMatch[]>;
  organizeTree(treeId: string, title: string, folder: string): Promise<void>;
  cheatsheetLinks(): Promise<{resourceId: string; chatId: string}[]>;
  prepareLibrary(): Promise<void>;
  complete(prefix: string, suffix?: string, markdownId?: string, requestId?: string): Promise<string>;
  writeMarkdown(id: string, revision: ResourceRecord["revision"], text: string): Promise<ResourceRecord["revision"]>;
  reviewMarkdownEdit(chatId: string, attemptId: string, decision: "accept" | "discard"): Promise<void>;
  recoverMarkdown(id: string, text: string): Promise<ResourceRecord>;
  proposeMarkdown(id: string, revision: ResourceRecord["revision"], selection: MarkdownTaskSelection | string, instruction: string, requestId: string): Promise<MarkdownTaskAnswer>;
  cancelProposal(requestId: string): Promise<void>;
  refresh(): Promise<ForestSession>;
  readConversationProgress(): Promise<Pick<ForestSession, "sessionId" | "chats">>;
  readResource(id: string): Promise<{ resource: ResourceRecord; content: string | Uint8Array;
    readOnly?: "windows-1252" | "utf-16le" | "utf-16be" | "binary" | "permissions" }>;
  openForestDirectory(): Promise<void>;
  resolveNodePath(path: string): Promise<ForestNodeRef | undefined>;
  resolveMarkdownRedirect(path: string): Promise<ForestNodeRef | undefined>;
  previewMarkdownAnchor(anchor: import("./forest-contracts").MarkdownAnchorV1): Promise<void>;
  setPdfSourceContext(id: string, context: PdfAnchorContext | null): Promise<void>;
  setConversationSourceContext(id: string, mode: ConversationContextMode | null): Promise<void>;
  readImage?(id: string): Promise<{ bytes: Uint8Array; mediaType: string }>;
  sendQuestion(command: SendQuestion): Promise<QuestionReceipt>;
  researchSettings(...args: ResearchSettingsArgs): Promise<void>;
  openWebEvidence(chat: string, attempt: string, source: string, kind?: "image-result"): Promise<void>;
  cancel(attemptId: string): Promise<void>;
  loadLayout(): Promise<unknown>;
  saveLayout(layout: object): Promise<void>;
  saveRegion?(screenshotId: string, png: Uint8Array, anchor: PdfRegionAnchorV1 | import("./forest-contracts").ImageRegionAnchorV1): Promise<void>;
  runMedia?(id: string, request: import("./model-media").MediaRequest): Promise<import("./model-media").MediaResult | null>;
  cancelMedia?(id: string): Promise<void>;
  saveMediaMarkdown?(path: string, text: string): Promise<unknown>;
  createMarkdownBranch?(draft: MarkdownBranchDraft): Promise<MarkdownBranchResult>;
  retry?(chatId: string, questionId: string, expectedAttemptId: string): Promise<import("./model-files").ConversationRetryResult>;
  updateChat?(id:string,label?:string,bookmarked?:boolean): Promise<unknown>;
  updateNote?(id:string,title:string,body:string): Promise<unknown>;
  planDeletion(target:DeletionTarget): Promise<DeletionPlan>;
  confirmDeletion(target:DeletionTarget, plan:DeletionPlan): Promise<unknown>;
}
