import type { DesktopBridge } from "../../shared/desktop-bridge";
import { z } from "zod";
import { isConversationContextMode, validateToolPreferences, type ConversationContextMode, type ToolPreferences } from "../../nodes/shared";
import { parseDocumentRevision, parseForestNodeRef, parseForestRelativePath, parseUuid,
  type ChatTextAnchorV1, type ImageRegionAnchorV1, type MarkdownAnchorV1,
  type PdfRegionAnchorV1, type SourceAnchorV1 } from "../../shared/forest-contracts";
import { managedImagePath } from "../../shared/image-records";
import { parseMarkdownRedirectPath } from "../../shared/markdown-anchors";
import { markdownSuggestionSettings } from "../../shared/markdown-suggestions";
import { isModelProviderId, type ModelProviderId } from "../../shared/model-catalog";
import { modelFilePurposes } from "../../shared/model-files";
import { webResearchRequest } from "../../shared/web-research";
import { anchor, pdfAnchorContext } from "../../store/records";

function checked<T>(parse: (value: unknown) => T, message: string) {
  return z.custom<T>(value => {
    try { parse(value); return true; }
    catch { return false; }
  }, message);
}

const str = z.string();
const bool = z.boolean();
const natural = z.number().int().nonnegative();
const uuid = checked(parseUuid, "Expected a canonical UUID");
const id = checked<string>(parseUuid, "Expected a canonical UUID");
const revision = checked(parseDocumentRevision, "Invalid document revision");
const relativePath = checked<string>(parseForestRelativePath, "Invalid Forest path");
const folder = z.union([z.literal(""), relativePath]);
const redirectPath = checked(parseMarkdownRedirectPath, "Invalid Markdown redirect");
const node = checked(parseForestNodeRef, "Invalid Forest Node reference");
const passage = checked(anchor, "Invalid Anchor");
const markdownPassage = passage.refine((value): value is MarkdownAnchorV1 => value.kind === "markdown-text");
const region = passage.refine((value): value is PdfRegionAnchorV1 | ImageRegionAnchorV1 =>
  value.kind === "pdf-region" || value.kind === "image-region");
const sourcePassage = passage.refine((value): value is SourceAnchorV1 => "source" in value);
const chatPassage = passage.refine((value): value is ChatTextAnchorV1 => value.kind === "chat-text");
const imageBytes = z.custom<Uint8Array>(value => value instanceof Uint8Array && value.byteLength <= 32 * 1024 * 1024, "Invalid image");
const entryKind = z.enum(["file", "folder"]);
const selectedEntries = z.array(z.strictObject({ path: relativePath, kind: entryKind })).min(1);
const modelProvider = z.custom<ModelProviderId>(isModelProviderId, "Unknown Provider");
const parentChange = z.strictObject({ node, parent: node.nullable(), keepParent: z.literal(true).optional(), anchor: passage.optional(),
  capture: imageBytes.optional(), destinationFolder: folder.optional() });
const deletionTarget = z.union([passage, z.strictObject({ kind: z.enum(["conversation", "note", "highlight", "image"]), id })]);
const deletionPlan = z.strictObject({ notes: z.array(id), chats: z.array(id), anchors: z.array(id), revision: str,
  files: z.array(z.strictObject({ kind: z.enum(["markdown", "pdf", "image"]), id, path: str }).refine(file => {
    if (file.kind === "image" && id.safeParse(file.id).success && file.path === managedImagePath(parseUuid(file.id))) return true;
    return relativePath.safeParse(file.path).success;
  }, "Invalid deletion path")) });
const chatTarget = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("standalone") }),
  z.strictObject({ kind: z.literal("document"), resourceId: id }),
  z.strictObject({ kind: z.literal("continue"), chatId: id }),
  z.strictObject({ kind: z.literal("unanchored-branch"), chatId: uuid }),
  z.strictObject({ kind: z.literal("branch"), anchor: chatPassage }),
  z.strictObject({ kind: z.literal("source"), anchor: sourcePassage }),
]);
const researchScope = z.strictObject({
  maximumSourceContext: z.enum(["passage", "paragraph", "section", "resource"]),
  resourceIds: z.array(uuid), requestWebSearch: bool, sourcePage: natural.optional(),
});
const modelFile = z.strictObject({ id: str.min(1).max(256), provider: modelProvider, revision: natural });
const contextMode = z.custom<ConversationContextMode>(isConversationContextMode);
const preferences = checked<ToolPreferences>(value => {
  validateToolPreferences(value);
  return value;
}, "Invalid tool preferences");
const forestSettingsPatch = z.strictObject({
  webSearch: z.enum(["ask", "automatic", "off"]).optional(),
  pageWindow: z.strictObject({ before: natural, after: natural, allPages: bool.optional() }).optional(),
  conversationContextMode: contextMode.optional(),
  markdownSuggestion: markdownSuggestionSettings.optional(),
  toolPreferences: preferences.optional(),
});
const conversationSettingsPatch = z.strictObject({
  sourceContext: z.union([z.strictObject({ kind: z.literal("chat"), mode: contextMode }), z.undefined()]),
});
const researchSettings = z.union([
  z.tuple([z.null(), forestSettingsPatch, bool.optional()]),
  z.tuple([id, conversationSettingsPatch, bool.optional()]),
]);
const selection = z.union([str, z.strictObject({ from: natural, to: natural, quote: str })]);
const media = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("ocr"), screenshotId: id.optional() }),
  z.strictObject({ kind: z.literal("transcribe") }),
  z.strictObject({ kind: z.literal("speak"), text: str, voice: z.enum(["stella", "tide"]), mode: z.enum(["http", "stream"]) }),
]);
const purpose = z.enum(modelFilePurposes);
const fileQuery = z.strictObject({ after: str.optional(), limit: natural.optional(), order: z.enum(["asc", "desc"]).optional(),
  purpose: purpose.optional() });
const trafficScope = z.enum(["app", "forest"]);

function operation<M extends keyof DesktopBridge, S extends z.ZodType>(method: M, input: S) {
  return { method, input };
}

const scoped = {
  refresh: operation("refreshForest", z.tuple([])),
  "conversation-progress": operation("readConversationProgress", z.tuple([])),
  resource: operation("readResource", z.tuple([id])),
  "open-forest-directory": operation("openForestDirectory", z.tuple([])),
  "resolve-node-path": operation("resolveNodePath", z.tuple([str])),
  "resolve-markdown-redirect": operation("resolveMarkdownRedirect", z.tuple([redirectPath])),
  "preview-markdown-anchor": operation("previewMarkdownAnchor", z.tuple([markdownPassage])),
  image: operation("readForestImage", z.tuple([id])),
  chat: operation("readChat", z.tuple([id])),
  "attempt-active": operation("attemptActive", z.tuple([id])),
  "move-entry": operation("moveEntry", z.tuple([relativePath, folder, entryKind])),
  "rename-file": operation("renameFile", z.tuple([relativePath, str])),
  "plan-entry-deletion": operation("planEntryDeletion", z.tuple([relativePath, entryKind])),
  "delete-entry": operation("deleteEntry", z.tuple([relativePath, entryKind, str])),
  "plan-selected-deletion": operation("planSelectedDeletion", z.tuple([selectedEntries])),
  "delete-selected": operation("deleteSelected", z.tuple([selectedEntries, str])),
  "move-chat": operation("moveChat", z.tuple([id, folder])),
  "preview-parent-change": operation("previewParentChange", z.tuple([parentChange])),
  "confirm-parent-change": operation("confirmParentChange", z.tuple([parentChange, str])),
  "create-entry": operation("createEntry", z.tuple([folder, str, entryKind])),
  "paste-files": operation("pasteFiles", z.tuple([folder])),
  "drop-files": operation("dropFiles", z.tuple([folder, z.array(str.min(1)).max(1000)])),
  "save-region": operation("saveRegion", z.tuple([id, imageBytes, region])),
  "create-markdown-branch": operation("createMarkdownBranch", z.tuple([z.strictObject({ parent: node, anchor: passage.optional(),
    capture: imageBytes.optional(), title: str, body: str })])),
  "update-chat": operation("updateChat", z.tuple([id, str.optional(), bool.optional()])),
  "update-note": operation("updateNote", z.tuple([id, str, str])),
  "plan-deletion": operation("planDeletion", z.tuple([deletionTarget])),
  "confirm-deletion": operation("confirmDeletion", z.tuple([deletionTarget, deletionPlan])),
  search: operation("search", z.tuple([str, str, str, bool, natural.optional()])),
  organize: operation("organizeTree", z.tuple([id, str, str])),
  links: operation("cheatsheetLinks", z.tuple([])),
  "prepare-library": operation("prepareLibrary", z.tuple([])),
  "send-question": operation("sendQuestion", z.tuple([z.strictObject({ target: chatTarget, question: str, scope: researchScope.optional(),
    attachments: z.array(modelFile).optional() })])),
  cancel: operation("cancel", z.tuple([id])),
  retry: operation("retry", z.tuple([id, id, id])),
  complete: operation("complete", z.tuple([str, str.optional(), id.optional(), id.optional()])),
  "write-markdown": operation("writeMarkdown", z.tuple([id, revision, str])),
  "recover-markdown": operation("recoverMarkdown", z.tuple([id, str])),
  propose: operation("proposeMarkdown", z.tuple([id, revision, selection, str, id])),
  "review-markdown-edit": operation("reviewMarkdownEdit", z.tuple([id, id, z.enum(["accept", "discard"])])),
  "cancel-proposal": operation("cancelProposal", z.tuple([id])),
  "research-settings": operation("researchSettings", researchSettings),
  "pdf-page-count": operation("pdfPageCount", z.tuple([id])),
  "pdf-source-context": operation("setPdfSourceContext", z.tuple([id, checked(pdfAnchorContext, "Invalid PDF Anchor Context").nullable()])),
  "conversation-source-context": operation("setConversationSourceContext", z.tuple([id, contextMode.nullable()])),
  "open-evidence": operation("openWebEvidence", z.tuple([id, id, str, z.literal("image-result").optional()])),
  "provider-media": operation("runProviderMedia", z.tuple([id, media])),
  "cancel-provider-media": operation("cancelProviderMedia", z.tuple([id])),
  "save-media-markdown": operation("saveMediaMarkdown", z.tuple([relativePath, str])),
  "conversation-model-files": operation("listConversationModelFiles", z.tuple([natural, fileQuery.optional()])),
  "run-web-research": operation("runWebResearch", z.tuple([natural, id, webResearchRequest])),
  "cancel-web-research": operation("cancelWebResearch", z.tuple([id])),
  "web-research-history": operation("listWebResearch", z.tuple([])),
  "web-research-record": operation("readWebResearch", z.tuple([id])),
  "open-web-research-source": operation("openWebResearchSource", z.tuple([id, str])),
  "load-layout": operation("loadForestLayout", z.tuple([])),
  "save-layout": operation("saveForestLayout", z.tuple([z.custom<object>(value => !!value && typeof value === "object" && !Array.isArray(value))])),
};

const attributed = {
  "binary-capture": operation("binaryCapture", z.tuple([z.boolean().optional()])),
  "model-calls": operation("listModelCalls", z.tuple([])),
  "model-call": operation("readModelCall", z.tuple([str, trafficScope.optional()])),
  "clear-model-calls": operation("clearModelCalls", z.tuple([trafficScope, z.boolean().optional()])),
  "provider-account-details": operation("getProviderAccountDetails", z.tuple([])),
  "model-files": operation("listModelFiles", z.tuple([natural, fileQuery.optional()])),
  "model-file": operation("readModelFile", z.tuple([natural, str])),
  "delete-model-file": operation("deleteModelFile", z.tuple([natural, str])),
  "upload-model-files": operation("uploadModelFiles", z.tuple([natural, z.strictObject({ purpose, expiresAfterSeconds: z.int().min(3600).max(2592000).optional() }), id, str])),
  "retry-model-file-upload": operation("retryModelFileUpload", z.tuple([natural, id, id])),
};

const app = {
  choose: operation("chooseForest", z.tuple([])),
  recent: operation("recentForest", z.tuple([])),
  restore: operation("restoreForest", z.tuple([])),
  example: operation("openExample", z.union([z.tuple([]), z.tuple([z.literal("reading-research")])])),
  "get-model": operation("getModel", z.tuple([])),
  "set-model": operation("setModel", z.tuple([str, str.optional()])),
  "clear-model-key": operation("clearModelKey", z.tuple([modelProvider])),
  "model-files-account": operation("getModelFilesAccount", z.tuple([])),
  "release-model-file-upload": operation("releaseModelFileUpload", z.tuple([id])),
};

export type ForestInvocation = {
  [K in keyof typeof scoped]: [sessionId: string, ...z.input<(typeof scoped)[K]["input"]>]
} & {
  [K in keyof typeof attributed]: [sessionId: string | undefined, ...z.input<(typeof attributed)[K]["input"]>]
} & {
  [K in keyof typeof app]: z.input<(typeof app)[K]["input"]>
};

export const operationInputs = { scoped, attributed, app };

type Definitions = typeof scoped & typeof attributed & typeof app;
export type ForestReply<N extends keyof Definitions> = Awaited<ReturnType<DesktopBridge[Definitions[N]["method"]]>>;
