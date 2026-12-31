import { createHash, randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import type { ImageOcrOutput } from "../research/tools/ocr-to-markdown";
import {
  parseDocumentRevision, parseForestNodeRef, parseForestRelativePath, parseResourceRef, parseUuid, referenceAt,
  type ChatAttemptV1, type ChatMessage, type ConversationMarkdownEdit, type DocumentRevision, type ForestManifestV1,
  type ResourceRecord, type ResourceRef, type UUID,
} from "../shared/forest-contracts";
import { parseImageSource } from "../shared/image-records";
import type { ChatIndex } from "./chat-index";
import { document, replaceMarkdown } from "./document";
import { writeResourceMetadata } from "./resource-metadata";
import { filesystemEntryIdentity, ForestFiles, missing, parseFilesystemEntryIdentity, type FilesystemEntryIdentity } from "./files";
import type { ForestRecords } from "./forest-records";
import { readJournal, stageJournal } from "./forest-writes";
import { discardInterruptedScreenshot, saveRegionCapture, validRegionPng } from "./managed-images";
import type { PendingMove } from "./relocation";
import * as records from "./records";

const markdownEditJournal = ".meta/accept-markdown-edit.pending.json";
const markdownFileJournal = ".meta/create-markdown-file.pending.json";
const standaloneJournal = ".meta/create-markdown-document.pending.json";
type MarkdownEditAcceptance = { chatId: UUID; attemptId: UUID; revision: DocumentRevision };
export type MarkdownOutput = {
  title: string;
  evidence: NonNullable<ChatAttemptV1["evidence"]>;
  conversationTitle?: string;
  extraction?: { path: ResourceRef["relativePath"]; source: ExtractionSource; edit: ConversationMarkdownEdit };
};
type PreparedMarkdown = { version: 1; file: ResourceRecord; content: string; identity?: FilesystemEntryIdentity };
type ExtractionSource = ResourceRef & { revision: DocumentRevision };
type StandaloneMarkdown = PreparedMarkdown & { source?: ExtractionSource };
type MarkdownPublication = PreparedMarkdown & { chatId: UUID; attemptId: UUID; answer: ChatMessage;
  finishedAt: string; output: MarkdownOutput; capture?: string };
type Placement = { revision: DocumentRevision } | { revision?: undefined; error?: unknown };
const uuid = () => parseUuid(randomUUID());
const stagedPath = (id: UUID) => `.meta/markdown-publication-${id}.tmp`;

export class MarkdownDocuments {
  constructor(private readonly files: ForestFiles, private readonly storage: ForestRecords,
    private readonly index: Pick<ChatIndex, "updated">,
    private readonly readResource: (id: string) => Promise<{ resource: ResourceRecord; content: string | Uint8Array }>,
    private readonly pendingMove: PendingMove) {}

  async recover(refreshSummaries: boolean) {
    const standalone = await this.readPublication<StandaloneMarkdown>(standaloneJournal);
    if (standalone !== undefined) await this.commitStandalone(standalone, false);
    const attempt = await this.readPublication<MarkdownPublication>(markdownFileJournal);
    if (attempt !== undefined) await this.commitAttempt(attempt, refreshSummaries, false);
    await this.recoverMarkdownEdit();
  }

  private async readPublication<T extends PreparedMarkdown>(journal: string) {
    const stored = await readJournal(this.files, journal) as T | null | undefined;
    if (stored === undefined) return;
    if (!stored?.file) throw new Error("Invalid pending Markdown file");
    const revision = parseDocumentRevision(stored.file.revision);
    const identity = stored.identity === undefined ? undefined : parseFilesystemEntryIdentity(stored.identity);
    return { ...stored, file: { ...stored.file, revision }, identity };
  }

  private async loadForWriting(id: string, expectedRevision: string) {
    parseDocumentRevision(expectedRevision);
    const resource = await this.storage.resource(id);
    if (!resource || resource.deleted || resource.kind !== "markdown") throw new Error("Markdown document is unavailable");
    this.pendingMove.assertAvailable(resource.relativePath);
    const bytes = await this.files.read(resource.relativePath);
    const { content, revision } = document(bytes, "markdown");
    if (revision !== expectedRevision) throw new Error("Markdown changed on disk. Reopen the file before saving.");
    return { resource, bytes, content: content as string };
  }

  private async saveRevision(current: Awaited<ReturnType<MarkdownDocuments["loadForWriting"]>>, text: string,
    prepare?: (revision: DocumentRevision) => Promise<void>) {
    const { resource, bytes } = current;
    const revision = await replaceMarkdown(this.files, resource.relativePath, bytes, text, prepare);
    await writeResourceMetadata(this.files, { ...resource, revision });
    return revision;
  }

  async write(id: string, expectedRevision: string, text: string) {
    if (typeof text !== "string") throw new Error("Expected Markdown text");
    return this.saveRevision(await this.loadForWriting(id, expectedRevision), text);
  }

  async reviewEdit(chatId: string, attemptId: string, decision: "accept" | "discard") {
    if (decision !== "accept" && decision !== "discard") throw new Error("Invalid Markdown edit decision");
    const { chat, parent, proposal } = await this.markdownEdit(chatId, attemptId);
    const status = decision === "accept" ? "accepted" : "discarded";
    if (proposal.status === status) return;
    if (proposal.status !== "pending") throw new Error("The Markdown edit was already reviewed.");
    if (decision === "discard") {
      proposal.status = status;
      await this.storage.saveChat(chat);
      return;
    }
    const current = await this.loadForWriting(parent.id, proposal.baseRevision);
    let offset = 0;
    let replacement = "";
    for (const edit of proposal.edits) {
      if (current.content.slice(edit.from, edit.to) !== edit.before) throw new Error("The proposed Markdown change no longer matches.");
      replacement += current.content.slice(offset, edit.from) + edit.replacement;
      offset = edit.to;
    }
    replacement += current.content.slice(offset);
    await this.saveRevision(current, replacement, async revision => {
      const plan: MarkdownEditAcceptance = { chatId: chat.id, attemptId: parseUuid(attemptId), revision };
      await stageJournal(this.files, markdownEditJournal, plan);
    });
    proposal.status = status;
    await this.storage.saveChat(chat);
    await this.files.remove(markdownEditJournal);
  }

  private async markdownEdit(chatId: string, attemptId: string) {
    const id = parseUuid(attemptId);
    const chat = await this.storage.chat(parseUuid(chatId));
    const parent = chat.reference?.parent;
    const attempt = chat.turns.find(turn => turn.attempt.id === id)?.attempt;
    if (parent?.kind !== "markdown" || attempt?.status !== "completed" || !attempt.markdownEdit) {
      throw new Error("The Markdown edit is unavailable.");
    }
    return { chat, parent, proposal: attempt.markdownEdit };
  }

  private async recoverMarkdownEdit() {
    const plan = await readJournal(this.files, markdownEditJournal) as MarkdownEditAcceptance | undefined;
    if (plan === undefined) return;
    const revision = parseDocumentRevision(plan.revision);
    const { chat, parent, proposal } = await this.markdownEdit(plan.chatId, plan.attemptId);
    if (proposal.status === "pending") {
      const current = await this.readResource(parent.id).catch(error => {
        if (!missing(error)) throw error;
      });
      if (current?.resource.revision === revision) {
        proposal.status = "accepted";
        await this.storage.saveChat(chat);
      }
    }
    // If the Parent write did not land, leave its proposal open for review.
    await this.files.remove(markdownEditJournal);
  }

  async create(path: string, text: string, extraction?: { source: ResourceRecord; signal: AbortSignal }) {
    extraction?.signal.throwIfAborted();
    const forest = await this.storage.manifest();
    const file = this.newMarkdown(forest, path, text);
    if (await this.files.exists(path)) throw new Error("A file already uses this filename");
    const source = extraction && { ...parseResourceRef(extraction.source), revision: extraction.source.revision };
    const plan = await this.stageFile(standaloneJournal, { version: 1, file, content: text, source });
    return (await this.commitStandalone(plan, true, extraction?.signal))!;
  }

  private async commitStandalone(plan: StandaloneMarkdown, confirming: boolean, signal?: AbortSignal) {
    const reference = this.publicationReference(plan);
    const forest = await this.storage.manifest();
    const existing = this.publishedRecord(forest, reference);
    const { source } = plan;
    const placement = await this.placeFile(plan, source && (() => this.verifyExtraction(forest, source, signal)));
    if (!placement.revision) {
      await this.abandonFile(standaloneJournal, plan, forest, existing);
      if (confirming) throw placement.error ?? new Error("The Markdown destination is occupied or unavailable.");
      return;
    }
    const file = { ...reference, revision: placement.revision };
    if (existing) existing.revision = file.revision;
    else forest.resources.push(file);
    await this.storage.saveManifest(forest);
    await this.files.remove(standaloneJournal);
    return file;
  }

  private async verifyExtraction(forest: ForestManifestV1, input: ExtractionSource, signal?: AbortSignal) {
    signal?.throwIfAborted();
    const source = parseResourceRef(input);
    this.pendingMove.assertAvailable(source.relativePath);
    const revision = parseDocumentRevision(input.revision);
    const current = forest.resources.find(item => item.resourceId === source.resourceId);
    if (!current || current.deleted || current.relativePath !== source.relativePath || current.kind !== "markdown" ||
        document(await this.files.read(current.relativePath), "markdown").revision !== revision) {
      throw new Error("The source changed before the Markdown section could be extracted.");
    }
    signal?.throwIfAborted();
  }

  private newMarkdown(forest: ForestManifestV1, path: string, text: string): ResourceRecord {
    const relativePath = parseForestRelativePath(path);
    if (!/\.(md|markdown)$/i.test(path) || typeof text !== "string") throw new Error("Expected a Markdown filename and text");
    this.pendingMove.assertAvailable(relativePath);
    // Reserve missing registered paths as well as existing files.
    const samePath = (other: string) => process.platform === "win32" ? other.toLowerCase() === path.toLowerCase() : other === path;
    if (forest.resources.some(item => !item.deleted && samePath(item.relativePath))) throw new Error("A forest node already uses this filename");
    return { kind: "markdown", relativePath, resourceId: uuid(), revision: document(Buffer.from(text), "markdown").revision };
  }

  async publish(chatId: UUID, attemptId: UUID, content: string, answer: ChatMessage, output: MarkdownOutput, sourceImage?: ImageOcrOutput) {
    const chat = await this.storage.chat(chatId);
    const attempt = chat.turns.find(turn => turn.attempt.id === attemptId)?.attempt;
    if (attempt?.status === "completed" && attempt.markdownFile && isDeepStrictEqual(attempt.answer, answer)) return;
    if (attempt?.status !== "running") {
      throw new Error("The Markdown request is no longer active");
    }
    const forest = await this.storage.manifest();
    const path = output.extraction?.path ?? await this.availableMarkdownPath(forest, output.title);
    const file = this.newMarkdown(forest, path, content);
    file.title = output.title;
    file.parent = { kind: "chat", id: chatId };
    let capture: string | undefined;
    if (sourceImage) {
      const parent = chat.reference?.parent;
      if (parent?.kind !== "image") throw new Error("The Parent Image is unavailable.");
      const { resource } = await this.readResource(parent.id);
      if (resource.kind !== "image" || resource.revision !== sourceImage.revision) throw new Error("The source Image changed.");
      file.parent = parent;
      if (sourceImage.capture) {
        const { region, png } = sourceImage.capture;
        if (!validRegionPng(png)) throw new Error("The Image Anchor requires a PNG capture.");
        file.anchor = records.anchor({ version: 1, kind: "image-region", source: parseImageSource(resource),
          revision: resource.revision, region, screenshotId: uuid() });
        capture = Buffer.from(png).toString("base64");
      }
    }
    if (await this.files.exists(path)) throw new Error("A file already uses this filename");
    const parent = path.split("/").slice(0, -1).join("/");
    if (parent && !(await this.files.stat(parent)).isDirectory()) throw new Error("The destination folder is unavailable");
    const plan = await this.stageFile(markdownFileJournal, { version: 1, chatId, attemptId, file, content, answer,
      finishedAt: new Date().toISOString(), output, capture });
    await this.commitAttempt(plan, true, true);
  }

  private async availableMarkdownPath(forest: ForestManifestV1, title: string) {
    const name = title.replace(/[<>:"/\\|?*\x00-\x1f]/g, " ").replace(/\s+/g, " ").trim()
      .replace(/\.(md|markdown)$/i, "").slice(0, 100).replace(/[. ]+$/, "");
    let stem = name || "Untitled";
    try { parseForestRelativePath(stem + ".md"); } catch { stem = "Document " + stem; }
    let base = stem + ".md";
    for (let suffix = 2; forest.resources.some(file => !file.deleted && file.relativePath.toLowerCase() === base.toLowerCase()) ||
      await this.files.exists(base); suffix++) base = stem + " (" + suffix + ").md";
    return base;
  }

  private async commitAttempt(plan: MarkdownPublication, refreshSummaries: boolean, confirming: boolean) {
    const reference = this.publicationReference(plan);
    const chat = await this.storage.chat(parseUuid(plan.chatId));
    const parent = parseForestNodeRef(plan.file.parent);
    const anchor = plan.file.anchor && records.anchor(plan.file.anchor);
    const capture = typeof plan.capture === "string" ? Buffer.from(plan.capture, "base64") : undefined;
    if (parent && (parent.kind === "chat" ? parent.id !== chat.id :
        parent.kind !== "image" || !isDeepStrictEqual(chat.reference?.parent, parent)) ||
        (anchor ? anchor.kind !== "image-region" || !isDeepStrictEqual(parent, referenceAt(anchor).parent) ||
          !capture || !validRegionPng(capture) : plan.capture !== undefined)) {
      throw new Error("Invalid pending Markdown file Parent or Anchor");
    }
    const attemptId = parseUuid(plan.attemptId);
    const index = chat.turns.findIndex(turn => turn.attempt.id === attemptId);
    const turn = chat.turns[index];
    if (!turn || (turn.attempt.status !== "running" && !(turn.attempt.status === "completed" &&
      turn.attempt.markdownFile?.resourceId === reference.resourceId))) {
      throw new Error("The pending Markdown file no longer matches its Conversation");
    }
    const extraction = plan.output.extraction;
    if (extraction && (chat.reference?.parent.kind !== "markdown" || chat.reference.parent.id !== extraction.source.resourceId ||
        extraction.edit.baseRevision !== extraction.source.revision || extraction.path !== reference.relativePath)) {
      throw new Error("The Markdown extraction no longer matches its Conversation");
    }
    const saved = { markdownFile: reference, evidence: plan.output.evidence, ...(extraction && { markdownEdit: extraction.edit }) };
    chat.turns[index] = { ...turn, attempt: { ...turn.attempt, status: "completed", partialText: undefined, finishedAt: plan.finishedAt, answer: plan.answer, ...saved } };
    if (chat.labelOrigin === "pending") {
      chat.label = plan.output.conversationTitle;
      chat.labelOrigin = chat.label ? "generated" : undefined;
    }
    records.chat(chat);
    const forest = await this.storage.manifest();
    const existing = this.publishedRecord(forest, reference);
    const placement = await this.placeFile(plan, extraction && (() => this.verifyExtraction(forest, extraction.source)));
    if (!placement.revision) {
      if (!existing && anchor?.kind === "image-region" && capture) {
        await discardInterruptedScreenshot(this.files, anchor.screenshotId, capture);
      }
      await this.abandonFile(markdownFileJournal, plan, forest, existing);
      if (confirming) throw placement.error ?? new Error("A different file occupies the pending Markdown file path");
      return;
    }
    if (anchor?.kind === "image-region" && capture) await saveRegionCapture(this.files, anchor, capture);
    if (existing) existing.revision = placement.revision;
    else forest.resources.push({ ...reference, revision: placement.revision, parent, anchor,
      title: plan.output.title });
    await this.storage.saveManifest(forest);
    await this.storage.saveChat(chat);
    if (refreshSummaries) await this.index.updated(forest, chat);
    await this.files.remove(markdownFileJournal);
  }

  private publicationReference(plan: PreparedMarkdown) {
    if (plan?.version !== 1 || typeof plan.content !== "string" ||
      plan.file?.revision !== document(Buffer.from(plan.content), "markdown").revision) throw new Error("Invalid pending Markdown file");
    const reference = parseResourceRef(plan.file);
    if (reference.kind !== "markdown") throw new Error("Invalid pending Markdown file");
    return reference;
  }

  private publishedRecord(forest: ForestManifestV1, reference: ResourceRef) {
    const existing = forest.resources.find(file => file.resourceId === reference.resourceId);
    if (existing && (existing.relativePath !== reference.relativePath || existing.kind !== reference.kind)) {
      throw new Error("The pending Markdown file location changed");
    }
    return existing;
  }

  private async stageFile<T extends PreparedMarkdown>(journal: string, plan: T) {
    const name = stagedPath(plan.file.resourceId);
    await this.files.write(name, plan.content);
    const identity = filesystemEntryIdentity(await this.files.stat(name));
    const prepared = { ...plan, identity };
    try { await stageJournal(this.files, journal, prepared); }
    catch (error) {
      await this.files.remove(name, identity);
      throw error;
    }
    return prepared;
  }

  private async placeFile(plan: PreparedMarkdown, beforeCommit?: () => Promise<void>): Promise<Placement> {
    const { file: { relativePath, resourceId, revision }, identity } = plan;
    const bytes = Buffer.from(plan.content);
    if (identity === undefined) {
      // Older Attempt journals identify their publication by the saved bytes.
      try { return (await this.files.read(relativePath)).equals(bytes) ? { revision } : {}; }
      catch (error) { if (!missing(error)) throw error; }
      try { await this.files.write(relativePath, bytes, { createOnly: true }); }
      catch (error) { if (!await this.files.exists(relativePath)) return { error }; throw error; }
      return { revision };
    }

    const stage = stagedPath(resourceId);
    const rawRevision = parseDocumentRevision("sha256:" + createHash("sha256").update(bytes).digest("hex"));
    try {
      if (!await this.files.publishStagedFile(stage, relativePath, rawRevision, identity, beforeCommit)) return {};
    } catch (error) {
      // A single link at the staging path proves publication never claimed the destination.
      const unpublished = await this.files.statIfPresent(stage).catch(() => undefined);
      if (unpublished && filesystemEntryIdentity(unpublished) === identity) return { error };
      throw error;
    }
    const current = await this.files.read(relativePath).catch(error => { if (!missing(error)) throw error; });
    const entry = await this.files.statIfPresent(relativePath);
    if (!current || !entry || filesystemEntryIdentity(entry) !== identity) return {};
    return { revision: document(current, "markdown").revision };
  }

  private async abandonFile(journal: string, plan: PreparedMarkdown, forest: ForestManifestV1, existing?: ResourceRecord) {
    const stage = stagedPath(plan.file.resourceId);
    if (plan.identity !== undefined) {
      const entry = await this.files.statIfPresent(stage);
      if (entry && filesystemEntryIdentity(entry) === plan.identity) await this.files.remove(stage, plan.identity);
    }
    if (existing && !existing.deleted) {
      existing.deleted = true;
      await this.storage.saveManifest(forest);
    }
    await this.files.remove(journal);
  }
}
