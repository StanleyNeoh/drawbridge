import { requireSupportedManifest } from "../shared/forest-format";
import { modelCatalog } from "../shared/model-catalog";
import { parseFileLinkId, parseMarkdownRedirectPath } from "../shared/markdown-anchors";
import { markdownSuggestionSettings } from "../shared/markdown-suggestions";
import {
  parseDocumentRevision, parseForestNodeRef, parseForestRelativePath, parseResourceRef, parseUuid,
  type ChatRecordV1, type ForestManifest, type ForestSettings, type NoteDraft,
  type PassageAnchorV1, type TreeRecordV1,
} from "../shared/forest-contracts";
import { isConversationContextMode, validateToolPreferences, type PdfAnchorContext } from "../nodes/shared";
import { parseImageSource } from "../shared/image-records";
import { evidenceRecord } from "./evidence-record";

function check(condition: unknown): asserts condition {
  if (!condition) throw new Error("Invalid portable forest record");
}

function object(value: unknown): asserts value is Record<string, unknown> {
  check(value !== null && typeof value === "object" && !Array.isArray(value));
}

function versioned(value: unknown): asserts value is Record<string, unknown> {
  object(value);
  check(value.version === 1);
  parseUuid(value.id);
}

export function pdfAnchorContext(value: unknown): PdfAnchorContext {
  object(value);
  const { kind, mode, before, after } = value;
  check(kind === "pdf");
  if (mode === "all-pages") return { kind, mode };
  check(mode === "page-window" && typeof before === "number" && Number.isSafeInteger(before) && before >= 0 &&
    typeof after === "number" && Number.isSafeInteger(after) && after >= 0);
  return { kind, mode, before, after };
}

export function checkPdfSourceContext(value: unknown) {
  object(value);
  pdfAnchorContext(value);
}

function settings(value: unknown, partial = false) {
  object(value);
  if ("pageWindow" in value) {
    object(value.pageWindow);
    check(value.pageWindow.allPages === undefined || typeof value.pageWindow.allPages === "boolean");
    for (const count of [value.pageWindow.before, value.pageWindow.after]) {
      check(typeof count === "number" && Number.isSafeInteger(count) && count >= 0);
    }
  }
  if ("conversationContextMode" in value) {
    check(!partial && isConversationContextMode(value.conversationContextMode));
  }
  if ("markdownSuggestion" in value) {
    check(!partial && markdownSuggestionSettings.safeParse(value.markdownSuggestion).success);
  }
  if ("toolPreferences" in value) {
    object(value.toolPreferences);
    validateToolPreferences(value.toolPreferences);
  }
  check(!("sourceContext" in value));
  if (!partial || "webSearch" in value) check(value.webSearch === "ask" || value.webSearch === "automatic" || value.webSearch === "off");
  if (!partial || "otherResources" in value) check(value.otherResources === "ask" || value.otherResources === "allow" || value.otherResources === "deny");
  if (!partial || "model" in value) {
    object(value.model);
    check(Object.hasOwn(modelCatalog, value.model.provider as string) && typeof value.model.modelId === "string");
  }
  if (!partial || "exclusions" in value) {
    object(value.exclusions);
    check(Array.isArray(value.exclusions.resourceIds) && Array.isArray(value.exclusions.directories));
    value.exclusions.resourceIds.forEach(parseUuid);
    value.exclusions.directories.forEach(parseForestRelativePath);
  }
}

export function forestSettings(input: unknown): ForestSettings {
  object(input);
  settings(input.settings);
  return input.settings as ForestSettings;
}

export function tree(value: unknown): TreeRecordV1 {
  versioned(value);
  check(typeof value.title === "string");
  if (value.libraryFolder !== undefined) parseForestRelativePath(value.libraryFolder);
  check(value.titleOrigin === undefined || value.titleOrigin === "generated" || value.titleOrigin === "manual");
  object(value.root);
  if (value.root.kind === "chat") parseUuid(value.root.chatId);
  else parseResourceRef(value.root);
  settings(value.overrides, true);
  if (value.carriedApproval !== undefined) {
    object(value.carriedApproval);
    check(value.carriedApproval.kind === "tree" && value.carriedApproval.treeId === value.id);
    check(Array.isArray(value.carriedApproval.resourceIds));
    value.carriedApproval.resourceIds.forEach(parseUuid);
  }
  return value as unknown as TreeRecordV1;
}

export function defaultSettings(): ForestSettings {
  return { webSearch: "ask", otherResources: "ask", exclusions: { resourceIds: [], directories: [] },
    model: { provider: "mock", modelId: "deterministic" } };
}

export function manifest(value: unknown): ForestManifest {
  object(value);
  requireSupportedManifest(value);
  parseUuid(value.id);
  forestSettings(value);
  check(Array.isArray(value.resources) && Array.isArray(value.trees));
  const ids = new Set<string>();
  const paths = new Set<string>();
  for (const resource of value.resources) {
    const ref = parseResourceRef(resource);
    parseDocumentRevision(resource.revision);
    if (resource.sourceContext !== undefined) {
      check(ref.kind === "pdf");
      checkPdfSourceContext(resource.sourceContext);
    }
    const path = process.platform === "win32" ? ref.relativePath.toLowerCase() : ref.relativePath;
    const identity = ref.kind === "pdf" ? path + "\0" + resource.revision : path;
    check(resource.deleted === undefined || resource.deleted === true);
    check(!ids.has(ref.resourceId) && (resource.deleted === true || !paths.has(identity)));
    ids.add(ref.resourceId);
    if (!resource.deleted) paths.add(identity);
  }
  ids.clear();
  for (const item of value.trees) {
    const record = tree(item);
    check(!ids.has(record.id));
    ids.add(record.id);
  }
  return value as unknown as ForestManifest;
}

export function anchor(value: unknown): PassageAnchorV1 {
  object(value);
  check(value.version === 1);
  parseDocumentRevision(value.revision);
  if (value.kind === "chat-text" || value.kind === "whole-answer") {
    parseUuid(value.chatId);
    parseUuid(value.messageId);
  } else {
    const ref = value.kind === "image-region" ? parseImageSource(value.source) : parseResourceRef(value.source);
    check(value.kind === "markdown-text" ? ref.kind === "markdown" : value.kind === "image-region" ? ref.kind === "image"
      : (value.kind === "pdf-text" || value.kind === "pdf-region") && ref.kind === "pdf");
  }
  if (value.kind === "markdown-text" && value.linkId !== undefined) {
    check(value.redirectPath === undefined);
    parseFileLinkId(value.linkId);
  }
  if (value.kind === "markdown-text" && value.redirectPath !== undefined) parseMarkdownRedirectPath(value.redirectPath);
  if (value.kind === "pdf-text" || value.kind === "pdf-region") {
    check(typeof value.pageIndex === "number" && Number.isSafeInteger(value.pageIndex) && value.pageIndex >= 0);
    if (value.kind === "pdf-text") check(typeof value.extractionVersion === "string");
  }
  if (value.kind === "pdf-region" || value.kind === "image-region") {
    parseUuid(value.screenshotId);
    object(value.region);
    const { x, y, width, height } = value.region;
    check(typeof x === "number" && typeof y === "number" && typeof width === "number" && typeof height === "number"
      && x >= 0 && y >= 0 && width > 0 && height > 0 && x + width <= 1 && y + height <= 1);
  } else if (value.kind !== "whole-answer") {
    object(value.text);
    const { from, to, quote, prefix, suffix } = value.text;
    check(typeof from === "number" && typeof to === "number" && Number.isSafeInteger(from) && Number.isSafeInteger(to)
      && from >= 0 && (to > from || (value.kind === "markdown-text" && to === from && quote === ""))
      && typeof quote === "string" && typeof prefix === "string" && typeof suffix === "string");
  }
  return value as unknown as PassageAnchorV1;
}

function message(value: unknown) {
  object(value);
  parseUuid(value.id);
  parseDocumentRevision(value.revision);
  check(typeof value.text === "string" && typeof value.createdAt === "string");
  check(!("modelFile" in value));
  if (value.modelFiles !== undefined) {
    check(Array.isArray(value.modelFiles));
    for (const file of value.modelFiles) modelFileReference(file);
  }
}

function modelFileReference(file: unknown) {
  object(file);
  check(Object.hasOwn(modelCatalog, file.provider as string));
  check(typeof file.id === "string" && file.id.length > 0 && file.id.length <= 256);
  check(typeof file.filename === "string" && file.filename.length > 0 && file.filename.length <= 512);
  check(file.content === undefined || file.content === "image" || file.content === "document");
}

const evidence = evidenceRecord(anchor);

export function chat(value: unknown, recoverEvidence?: () => string): ChatRecordV1 {
  versioned(value);
  parseUuid(value.treeId);
  if (value.sourceContext !== undefined) {
    object(value.sourceContext);
    check(value.sourceContext.kind === "chat" && isConversationContextMode(value.sourceContext.mode));
  }
  check(value.label === undefined || typeof value.label === "string");
  check(value.labelOrigin === undefined || value.labelOrigin === "pending" || value.labelOrigin === "manual" || value.labelOrigin === "generated");
  check(value.bookmarked === undefined || typeof value.bookmarked === "boolean");
  check(!("parent" in value));
  if (value.folder !== undefined) parseForestRelativePath(value.folder);
  if (value.reference !== undefined) {
    object(value.reference);
    const parent = parseForestNodeRef(value.reference.parent);
    check(parent.id !== value.id && value.folder === undefined);
    if (value.parentHistoryThrough !== undefined) check(parent.kind === "chat" && value.reference.anchor === undefined);
    if (value.reference.anchor !== undefined) {
      const location = anchor(value.reference.anchor);
      check("source" in location ? parent.id === location.source.resourceId && parent.kind === location.source.kind
        : parent.id === location.chatId && parent.kind === "chat");
    }
  }
  if (value.parentHistoryThrough !== undefined) {
    check(value.reference !== undefined);
    if (value.parentHistoryThrough !== null) parseUuid(value.parentHistoryThrough);
  }
  check(Array.isArray(value.turns));
  for (const turn of value.turns) {
    object(turn);
    message(turn.question);
    if (turn.sourcePage !== undefined) check(typeof turn.sourcePage === "number" && Number.isSafeInteger(turn.sourcePage) && turn.sourcePage >= 0);
    if (turn.previousAttempts !== undefined) check(Array.isArray(turn.previousAttempts));
    const ids = new Set<string>();
    for (const attempt of [...turn.previousAttempts ?? [], turn.attempt]) {
      object(attempt);
      check(typeof attempt.id === "string" && !ids.has(attempt.id));
      ids.add(attempt.id);
      if (attempt !== turn.attempt) check(attempt.status !== "queued" && attempt.status !== "running");
      parseUuid(attempt.id);
      if (attempt.evidence !== undefined && !evidence.safeParse(attempt.evidence).success) {
        if (!recoverEvidence) throw new Error("Invalid saved Conversation Evidence");
        attempt.evidence = { sources: [], searches: [], citations: [], skipped: [recoverEvidence()] };
      }
      check(typeof attempt.startedAt === "string");
      check(attempt.partialText === undefined || typeof attempt.partialText === "string");
      check(attempt.statusMessage === undefined || typeof attempt.statusMessage === "string");
      check(attempt.attachmentUnavailable === undefined || attempt.attachmentUnavailable === true && attempt.status === "failed");
      if (attempt.provider !== undefined) check(typeof attempt.provider === "string" && Object.hasOwn(modelCatalog, attempt.provider));
      if (attempt.requests !== undefined) {
        check(Array.isArray(attempt.requests));
        for (const snapshot of attempt.requests) {
          object(snapshot);
          parseUuid(snapshot.callId);
          check(typeof snapshot.calledAt === "number" && Number.isFinite(snapshot.calledAt));
          check(Object.hasOwn(modelCatalog, snapshot.provider as string) && typeof snapshot.prompt === "string");
          object(snapshot.body);
          if (snapshot.response !== undefined) check(typeof snapshot.response === "string");
        }
      }
      if (attempt.status === "queued" || attempt.status === "running") continue;
      check(typeof attempt.finishedAt === "string");
      if (attempt.status === "completed") {
        message(attempt.answer);
        if (attempt.markdownFile !== undefined) check(parseResourceRef(attempt.markdownFile).kind === "markdown");
        if (attempt.markdownEdit !== undefined) {
          const proposal = attempt.markdownEdit;
          object(proposal);
          check(proposal.status === "pending" || proposal.status === "accepted" || proposal.status === "discarded");
          parseDocumentRevision(proposal.baseRevision);
          check(Array.isArray(proposal.edits) && proposal.edits.length > 0 && proposal.edits.length <= 40);
          let previousEnd = 0;
          for (const edit of proposal.edits) {
            object(edit);
            const { from, to, before, replacement } = edit;
            check(typeof from === "number" && typeof to === "number" && Number.isSafeInteger(from) && Number.isSafeInteger(to) &&
              from >= previousEnd && typeof before === "string" && before.length === to - from && typeof replacement === "string");
            check(to > from || (from === 0 && to === 0 && proposal.edits.length === 1 && replacement.trim().length > 0));
            if (edit.preview !== undefined) {
              object(edit.preview);
              check(typeof edit.preview.before === "string" && typeof edit.preview.replacement === "string");
            }
            previousEnd = to;
          }
        }
      }
      else if (attempt.status === "failed") check(typeof attempt.code === "string" &&
        ["invalid-key", "timeout", "rate-limit", "content-filter", "unavailable"].includes(attempt.code));
      else check(attempt.status === "interrupted" || attempt.status === "canceled");
    }
  }
  return value as unknown as ChatRecordV1;
}

export function note(value: unknown): NoteDraft {
  versioned(value);
  const location = value.anchor === undefined ? undefined : anchor(value.anchor);
  if (value.parent !== undefined) {
    object(value.parent);
    const { kind, id } = value.parent;
    check(kind === "chat" || kind === "markdown" || kind === "pdf" || kind === "image");
    parseUuid(id);
    if (location) {
      const matching = "source" in location
        ? kind === location.source.kind && id === location.source.resourceId
        : kind === "chat" && id === location.chatId;
      check(matching);
    }
  } else check(location);
  check(typeof value.body === "string" && (value.title === undefined || typeof value.title === "string"));
  return value as unknown as NoteDraft;
}
