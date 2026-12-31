import { ExplorerDeletion } from "./explorer-deletion";
import { importFile } from "./file-import";
import type { FileImportDecision } from "../shared/file-import";
import { randomUUID } from "node:crypto";
import { realpath } from "node:fs/promises";
import { isDeepStrictEqual } from "node:util";
import { refreshAnchorPath,
  parseForestNodeRef, parseForestRelativePath, parseUuid, referenceAt,
  type ChatMessage, type ChatRecordV1, type ForestManifestV1, type NoteRecordV1, type PassageAnchorV1, type QuestionReceipt, type ResourceRecord, type UUID,
  type TreeRecordV1, type DeletionTarget, type ForestNodeRef, type ParentChange, type ParentChangePreview,
} from "../shared/forest-contracts";
import type { MarkdownBranchDraft, MarkdownBranchResult } from "../shared/host-contracts";
import { researchNodes } from "../nodes/research";
import { parseImageSource } from "../shared/image-records";
import type { ImageOcrOutput } from "../research/tools/ocr-to-markdown";
import { ForestFiles, missing } from "./files";
import * as records from "./records";
import { locationKey, ResearchDeletion, type DeletionPlan, type EntryDeletionPreview } from "./deletion";
import { PendingMove, refreshChatPaths } from "./relocation";
import { ChatIndex } from "./chat-index";
import { archiveStandaloneAnchors, chatDirectory } from "./layout";
import { readResourceMetadata, writeResourceMetadata } from "./resource-metadata";
import { imageResources, readUserImage } from "./user-images";
import { prepareManagedImages, readImageRecord, readManagedScreenshot,
  saveManagedScreenshot, saveRegionCapture, validRegionPng } from "./managed-images";
import { ForestFileOperations } from "./forest-file-operations";
import { ForestRecords, standaloneAnchor } from "./forest-records";
import { ForestWorkspace } from "./forest-workspace";
import { ForestWrites, json, readJournal, stageJournal } from "./forest-writes";
import { document } from "./document";
import { MarkdownAnchors, MarkdownCursorUnavailable, type MarkdownAnchorPublication } from "./markdown-anchors";
import { MarkdownDocuments, type MarkdownOutput } from "./markdown-documents";
import { ReferenceChanges } from "./reference-changes";
import { ChildNotes } from "./child-markdown-documents";
import { isNodeKind, validateToolPreferences, type ConversationContextMode, type PdfAnchorContext } from "../nodes/shared";

const transactionPath = ".meta/create-chat.pending.json";
export type { MarkdownAnchorPublication } from "./markdown-anchors";
const uuid = () => parseUuid(randomUUID());

export class ForestStore {
  private readyForRecovery = false;
  private readonly storage: ForestRecords;
  private readonly chatIndex: ChatIndex;
  private readonly childNotes: ChildNotes;
  private readonly workspace: ForestWorkspace;
  private readonly writes: ForestWrites;
  private readonly markdownAnchors: MarkdownAnchors;
  private readonly markdownDocuments: MarkdownDocuments;
  private readonly references: ReferenceChanges;
  private readonly fileOperations: ForestFileOperations;
  private readonly explorerDeletion: ExplorerDeletion;
  private readonly researchDeletion: ResearchDeletion;
  private readonly pendingMove = new PendingMove();

  private constructor(private readonly files: ForestFiles) {
    this.storage = new ForestRecords(files);
    this.chatIndex = new ChatIndex(files, this.storage);
    this.markdownAnchors = new MarkdownAnchors(files, this.storage, this.pendingMove);
    this.markdownDocuments = new MarkdownDocuments(files, this.storage, this.chatIndex, id => this.readResource(id), this.pendingMove);
    this.childNotes = new ChildNotes(files, this.storage, this.markdownAnchors, this.pendingMove);
    this.researchDeletion = new ResearchDeletion(files, this.storage, this.chatIndex, this.markdownAnchors, this.pendingMove);
    this.fileOperations = new ForestFileOperations(files, this.storage, this.chatIndex, this.childNotes,
      this.markdownAnchors, this.markdownDocuments, this.pendingMove);
    this.explorerDeletion = new ExplorerDeletion(files, this.storage, this.chatIndex, this.researchDeletion,
      this.pendingMove,
      (path, kind, allowSpecial) => this.fileOperations.placementFingerprint(path, kind, allowSpecial),
      (from, to, kind) => this.fileOperations.relocateRecoveredRecords(from, to, kind));
    this.workspace = new ForestWorkspace(files, this.storage, this.childNotes, this.chatIndex, this.pendingMove);
    this.references = new ReferenceChanges(files, this.storage, this.workspace, this.markdownAnchors, id => this.readResource(id),
      (resource, destination, previousRedirect) => this.fileOperations.detachMarkdown(resource, destination, previousRedirect));
    this.writes = new ForestWrites(files.root, [
      () => this.storage.recoverManifest(),
      () => this.recoverChatCreation(),
      () => this.researchDeletion.recover(),
      () => this.childNotes.recover(),
      () => this.fileOperations.recoverMove(this.readyForRecovery),
      () => this.markdownDocuments.recover(this.readyForRecovery),
      () => this.references.recover(),
      () => this.explorerDeletion.recoverSelectedDeletion(),
    ]);
  }

  static async open(root: string) {
    const files = new ForestFiles(await realpath(root));
    const store = new ForestStore(files);
    await store.writes.open(() => store.storage.prepare(), async () => {
      await store.storage.checkpoints.recover();
      await archiveStandaloneAnchors(files);
      await prepareManagedImages(files);
      await store.childNotes.migrate();
      const forest = await store.storage.manifest();
      await store.storage.migrateSourceContexts(forest);
      if (store.storage.needsUpgrade) {
        const workspace = await store.workspace.explorerSnapshot();
        await store.storage.finishUpgrade(workspace.forest);
      } else {
        await store.chatIndex.list(forest);
      }
      store.readyForRecovery = true;
    });
    return store;
  }

  readSettings() {
    return this.storage.settings();
  }

  async readManifest(): Promise<ForestManifestV1> {
    const forest = await this.storage.manifest();
    return { ...forest, resources: [...forest.resources, ...await imageResources(this.files)] };
  }

  updateResearchSettings(treeId: string | null, patch: Partial<import("../shared/forest-contracts").ForestSettings>, revoke = false) {
    return this.writes.run(async () => {
      const forest = await this.storage.manifest();
      if (treeId === null) {
        const toolPreferences = { ...forest.settings.toolPreferences };
        if ("toolPreferences" in patch) {
          validateToolPreferences(patch.toolPreferences);
          for (const [kind, preferences] of Object.entries(patch.toolPreferences)) {
            if (!isNodeKind(kind)) throw new Error("Unknown workbench content type");
            toolPreferences[kind] = { ...toolPreferences[kind], ...preferences };
          }
        }
        forest.settings = { ...forest.settings, ...patch, ...("toolPreferences" in patch ? { toolPreferences } : {}) };
      }
      else {
        const tree = forest.trees.find(item => item.id === parseUuid(treeId));
        if (!tree) throw new Error("Library entry is unavailable");
        tree.overrides = { ...tree.overrides };
        for (const key of ["webSearch", "otherResources", "exclusions"] as const) {
          if (!(key in patch)) continue;
          if (patch[key] == null) delete tree.overrides[key];
          else Object.assign(tree.overrides, { [key]: patch[key] });
        }
        if (revoke) delete tree.carriedApproval;
      }
      await this.storage.saveManifest(records.manifest(forest).record);
    });
  }

  updatePdfSourceContext(id: string, context: PdfAnchorContext | null, revision?: string) {
    return this.writes.run(async () => {
      const forest = await this.storage.manifest();
      const resource = forest.resources.find(record => record.resourceId === parseUuid(id));
      if (!resource || resource.deleted || resource.kind !== "pdf") throw new Error("PDF document is unavailable.");
      if (context && revision !== resource.revision) throw new Error("The PDF changed. Reopen its Anchor Context settings.");
      const sourceContext = context === null ? undefined : records.pdfAnchorContext(context);
      await writeResourceMetadata(this.files, { ...resource, sourceContext });
    });
  }

  async updateConversationSourceContext(id: string, mode: ConversationContextMode | null) {
    await this.updateChat(id, chat => {
      if (!chat) throw new Error("Conversation is unavailable.");
      return { ...chat, sourceContext: mode === null ? undefined : { kind: "chat", mode } };
    });
  }

  importFile(source: string, destination: string, decision?: FileImportDecision) {
    return this.writes.run(() => importFile(this.files, this.pendingMove, source, destination, decision));
  }

  moveEntry(value: unknown, destination: unknown, kind: "file" | "folder") {
    return this.writes.run(() => this.fileOperations.moveEntry(value, destination, kind));
  }

  renameFile(value: unknown, name: unknown) {
    return this.writes.run(() => this.fileOperations.renameFile(value, name));
  }

  planEntryDeletion(value: unknown, kind: "file" | "folder"): Promise<EntryDeletionPreview> {
    return this.writes.run(() => this.explorerDeletion.planEntryDeletion(value, kind));
  }

  deleteEntry(value: unknown, kind: "file" | "folder", expectedVersion: unknown) {
    return this.writes.run(() => this.explorerDeletion.deleteEntry(value, kind, expectedVersion));
  }

  planSelectedDeletion(selection: Parameters<ExplorerDeletion["planSelectedDeletion"]>[0]) {
    return this.writes.run(() => this.explorerDeletion.planSelectedDeletion(selection));
  }

  deleteSelected(selection: Parameters<ExplorerDeletion["deleteSelected"]>[0], expectedVersion: string) {
    return this.writes.run(() => this.explorerDeletion.deleteSelected(selection, expectedVersion));
  }

  moveChat(id: string, destination: unknown) {
    return this.writes.run(() => this.fileOperations.moveChat(id, destination));
  }

  previewParentChange(change: ParentChange): Promise<ParentChangePreview> {
    return this.writes.run(() => this.references.preview(change));
  }

  confirmParentChange(change: ParentChange, expectedVersion: string) {
    return this.writes.run(() => this.references.confirm(change, expectedVersion));
  }

  createExplorerItem(destination: unknown, name: unknown, kind: unknown) {
    return this.writes.run(() => this.fileOperations.createExplorerItem(destination, name, kind));
  }

  snapshot() {
    return this.writes.run(() => this.workspace.snapshot());
  }

  explorerSnapshot() {
    return this.writes.run(() => this.workspace.explorerSnapshot());
  }

  discoveryDocuments() {
    return this.writes.run(() => this.workspace.discoveryDocuments());
  }

  searchProjection() {
    return this.writes.withCurrentRevision(revision => this.workspace.searchProjection(revision));
  }

  chatSummaries() {
    return this.writes.withCurrentRevision(async () => this.chatIndex.list(await this.storage.manifest()));
  }

  async readImage(id: string) {
    const record = await readImageRecord(this.files, parseUuid(id));
    if (record.storage === "managed" && (record.explorerVisible === true || record.parent)) {
      return { bytes: new Uint8Array(await readManagedScreenshot(this.files, id)), mediaType: record.mediaType };
    }
    const { bytes, mediaType } = await readUserImage(this.files, id, this.pendingMove);
    return { bytes, mediaType };
  }

  async resolveMarkdownRedirect(value: unknown): Promise<ForestNodeRef | undefined> {
    const redirect = await this.markdownAnchors.redirect(value);
    return redirect?.destination ? this.resolveNodePath(redirect.destination) : undefined;
  }

  async resolveNodePath(value: unknown): Promise<ForestNodeRef | undefined> {
    if (typeof value !== "string") return;
    const metadata = /^\.meta\/(conversation|markdown|pdf|images)\/([0-9a-f-]+)\.json$/.exec(value);
    try {
      if (metadata) {
        const id = parseUuid(metadata[2]);
        switch (metadata[1]) {
          case "conversation":
            await this.storage.storedChat(id);
            return { kind: "chat", id };
          case "images":
            await this.readImage(id);
            return { kind: "image", id };
          case "pdf":
          case "markdown": {
            const kind = metadata[1];
            const resource = await readResourceMetadata(this.files, kind, id);
            await this.readFileBackedResource(resource);
            return { kind, id };
          }
        }
      }
      const managed = /^\.meta\/image-store\/([0-9a-f-]+)\.png$/.exec(value);
      if (managed) {
        const id = parseUuid(managed[1]);
        const record = await readImageRecord(this.files, id);
        if (record.storage !== "managed" || record.deleted) return;
        await this.readImage(id);
        return { kind: "image", id };
      }
      const path = parseForestRelativePath(value);
      const manifest = await this.readManifest();
      const target = await this.files.statIfPresent(path);
      if (!target) return;
      for (const node of manifest.resources) {
        if (node.deleted) continue;
        if (node.relativePath !== path) {
          if (node.relativePath.toLowerCase() !== path.toLowerCase()) continue;
          const candidate = await this.files.statIfPresent(node.relativePath);
          if (!candidate || candidate.dev !== target.dev || candidate.ino !== target.ino) continue;
        }
        try {
          if (node.kind === "image") await this.readImage(node.resourceId);
          else await this.readFileBackedResource(node);
          return { kind: node.kind, id: node.resourceId };
        } catch { /* A previous resource at this path can have different content. */ }
      }
    } catch { /* An invalid or unavailable target cannot be opened. */ }
  }

  async readResource(id: string) {
    const resource = await this.storage.resource(id);
    if (!resource) {
      const image = await readImageRecord(this.files, parseUuid(id));
      if (image.storage === "managed" && (image.explorerVisible || image.parent)) {
        const source = parseImageSource({ kind: "image", resourceId: image.id, relativePath: image.relativePath });
        return { content: await readManagedScreenshot(this.files, id), resource: { ...source, revision: image.revision } };
      }
      const { record, bytes } = await readUserImage(this.files, id, this.pendingMove);
      return { content: bytes, resource: { kind: "image", resourceId: record.id, relativePath: record.relativePath, revision: record.revision } as const };
    }
    return this.readFileBackedResource(resource);
  }

  private async readFileBackedResource<T extends Pick<ResourceRecord, "kind" | "relativePath" | "revision" | "deleted">>(resource: T) {
    if (resource.deleted) throw new Error("The forest node was deleted");
    this.pendingMove.assertAvailable(resource.relativePath);
    const { content, revision, encoding } = document(await this.files.read(resource.relativePath), resource.kind);
    const readOnly = encoding || (resource.kind === "markdown" && !await this.files.documentMode(resource.relativePath) ? "permissions" as const : undefined);
    if (resource.kind === "pdf" && revision !== resource.revision) throw new Error("The saved PDF is unavailable at this path");
    return { resource: { ...resource, revision }, content, ...(readOnly && { readOnly }) };
  }

  writeMarkdown(id: string, expectedRevision: string, text: string) {
    return this.writes.run(() => this.markdownDocuments.write(id, expectedRevision, text));
  }

  reviewMarkdownEdit(chatId: string, attemptId: string, decision: "accept" | "discard") {
    return this.writes.run(() => this.markdownDocuments.reviewEdit(chatId, attemptId, decision));
  }

  createMarkdown(path: string, text: string, extraction?: { source: ResourceRecord; signal: AbortSignal }) {
    return this.writes.run(() => this.markdownDocuments.create(path, text, extraction));
  }

  publishMarkdownFile(chatId: UUID, attemptId: UUID, content: string, answer: ChatMessage, output: MarkdownOutput, sourceImage?: ImageOcrOutput) {
    return this.writes.run(() => this.markdownDocuments.publish(chatId, attemptId, content, answer, output, sourceImage));
  }

  clearConversationDiagnostics() {
    return this.writes.run(() => this.storage.clearConversationDiagnostics());
  }

  readChat(id: string) {
    // Polling a Conversation must not race an atomic save. Writers already hold the queue and read storage directly.
    return this.writes.withCurrentRevision(() => this.storage.chat(id));
  }

  checkpointAttempt(receipt: QuestionReceipt, text: string) {
    return this.writes.withCurrentRevision(() => this.storage.checkpoints.write(receipt, text));
  }

  async readTree(id: string) {
    const treeId = parseUuid(id);
    const tree = (await this.storage.manifest()).trees.find(item => item.id === treeId);
    if (!tree) throw new Error("Unknown forest tree");
    return tree;
  }
  readNote(id: string) { return this.childNotes.read(id); }
  readAnchor(id: string) { return this.storage.anchor(id); }
  readScreenshot(id: string) { return readManagedScreenshot(this.files, id); }

  updateChatDetails(id: string, label: string | undefined, bookmarked: boolean | undefined) {
    if ((label === undefined && bookmarked === undefined) || (label !== undefined && (typeof label !== "string" || label.length > 160))
      || (bookmarked !== undefined && typeof bookmarked !== "boolean")) throw new Error("Invalid conversation details");
    return this.updateChat(id, current => {
      if (!current) throw new Error("Unknown chat");
      return { ...current,
        ...(label === undefined ? {} : { label: label.trim() || undefined, labelOrigin: "manual" as const }),
        ...(bookmarked === undefined ? {} : { bookmarked }),
      };
    });
  }

  updateNote(id: string, title: string, body: string) {
    return this.writes.run(async () => {
      if (typeof title !== "string" || typeof body !== "string" || !body.trim()) throw new Error("Enter a note body");
      return this.childNotes.update(id, title, body);
    });
  }

  addHighlight(value: PassageAnchorV1) {
    return this.writes.run(async () => {
      const anchor = await this.canonicalAnchor(records.anchor(value));
      const warnings: string[] = [];
      const existing = await this.storage.listAnchors(warnings);
      if (warnings.length) throw new Error(warnings.join(" "));
      const same = existing.find(record => locationKey(record.anchor) === locationKey(anchor));
      if (same) return same;
      const record = standaloneAnchor({ version: 1, id: uuid(), anchor });
      await this.storage.saveAnchor(record);
      return record;
    });
  }

  planDeletion(anchor: DeletionTarget) {
    return this.writes.run(() => this.researchDeletion.plan(anchor));
  }

  confirmDeletion(anchor: DeletionTarget, expected: DeletionPlan) {
    return this.writes.run(() => this.researchDeletion.confirm(anchor, expected));
  }

  updateChat(id: string, update: (current: ChatRecordV1 | null) => ChatRecordV1) {
    return this.writes.run(async () => {
      let current = null;
      try { current = await this.storage.chat(id); } catch (error) { if (!missing(error)) throw error; }
      const forest = await this.storage.manifest();
      const paths = new Map(forest.resources.map(file => [file.resourceId, file.relativePath]));
      const resolve = (source: Pick<ResourceRecord, "resourceId" | "relativePath">) =>
        paths.get(source.resourceId) ?? source.relativePath;
      const savedReference = structuredClone(current?.reference);
      if (savedReference?.anchor) savedReference.anchor = refreshAnchorPath(savedReference.anchor, resolve);
      const updated = records.chat(update(current));
      const root = forest.trees.find(tree => tree.id === updated.treeId)?.root;
      const result = refreshChatPaths(records.normalizeChat(updated, root), resolve);
      if (result.id !== id) throw new Error("Cannot change chat identity");
      if (current && (!isDeepStrictEqual(result.reference?.parent, savedReference?.parent) ||
          !isDeepStrictEqual(result.reference?.anchor, savedReference?.anchor))) {
        throw new Error("A Conversation's Parent and Anchor are fixed at creation.");
      }
      if (current && result.parentHistoryThrough !== current.parentHistoryThrough) {
        throw new Error("A Conversation's inherited Parent history is fixed at creation.");
      }
      const reference = result.reference;
      if (!current && reference?.parent.kind === "chat" && !reference.anchor) {
        const parent = await this.storage.chat(reference.parent.id);
        const boundary = researchNodes.chat.parentHistoryBoundary(parent);
        if (result.parentHistoryThrough !== undefined && result.parentHistoryThrough !== boundary) {
          throw new Error("The Parent Conversation changed. Send the question again.");
        }
        result.parentHistoryThrough = boundary;
      }
      await this.storage.saveChat(result);
      await this.chatIndex.updated(forest, result);
      return result;
    });
  }

  saveChat(record: ChatRecordV1) { return this.updateChat(record.id, () => record); }
  saveNote(record: NoteRecordV1) {
    return this.writes.run(async () => {
      const note = records.note(record);
      if (!note.body.trim()) throw new Error("Enter a note body");
      const anchor = note.anchor && await this.canonicalAnchor(note.anchor);
      return this.childNotes.create({ ...note, anchor });
    });
  }
  createMarkdownBranch(draft: MarkdownBranchDraft): Promise<MarkdownBranchResult> {
    return this.writes.run(async () => {
      const id = uuid();
      const parent = parseForestNodeRef(draft.parent);
      const { capture } = draft;
      const note = records.note({ version: 1, id, parent, anchor: draft.anchor, title: draft.title, body: draft.body });
      const anchor = note.anchor;
      if (!note.title?.trim()) throw new Error("Enter a document title before saving.");
      if (anchor?.kind === "pdf-region" || anchor?.kind === "image-region") {
        if (capture !== undefined && (!(capture instanceof Uint8Array) || !validRegionPng(capture))) {
          throw new Error("The region Anchor requires a PNG capture.");
        }
        if (capture === undefined && !await readManagedScreenshot(this.files, anchor.screenshotId).catch(() => undefined)) {
          return { status: "anchor-unavailable" };
        }
      } else if (capture !== undefined) throw new Error("A capture requires a region Anchor.");

      try {
        if (parent.kind === "chat") {
          const chat = await this.storage.chat(parent.id).catch(() => undefined);
          if (!chat) return { status: "parent-unavailable" };
          if (anchor && "chatId" in anchor) researchNodes.chat.validateAnchor(chat, anchor);
        } else {
          const source = await this.readResource(parent.id).catch(() => undefined);
          if (source?.resource.kind !== parent.kind) return { status: "parent-unavailable" };
          if (anchor && "source" in anchor) {
            const current = refreshAnchorPath(anchor, () => source.resource.relativePath);
            await researchNodes[parent.kind].verifyDestination(current, source.resource, source.content);
            note.anchor = current;
          }
        }
      } catch {
        return { status: "anchor-unavailable" };
      }

      try {
        await this.childNotes.create(note, capture);
      } catch (reason) {
        if (reason instanceof MarkdownCursorUnavailable) return { status: "anchor-unavailable" };
        throw reason;
      }
      return { status: "saved", id };
    });
  }

  saveAnchor(id: string, anchor: PassageAnchorV1) {
    const record = standaloneAnchor({ id, version: 1, anchor });
    return this.writes.run(async () => {
      try { await this.readAnchor(id); } catch (error) { if (!missing(error)) throw error; }
      await this.storage.saveAnchor({ ...record, anchor: await this.canonicalAnchor(record.anchor) });
    });
  }

  private async canonicalAnchor<A extends PassageAnchorV1>(anchor: A) {
    if (!("source" in anchor)) return anchor;
    const forest = anchor.source.kind === "image" ? await this.readManifest() : await this.storage.manifest();
    const file = forest.resources.find(resource => resource.resourceId === anchor.source.resourceId);
    return file ? refreshAnchorPath(anchor, () => file.relativePath) : anchor;
  }
  saveScreenshot(value: string, png: Uint8Array, source?: unknown) {
    const id = parseUuid(value);
    return this.writes.run(() => {
      if (source === undefined) return saveManagedScreenshot(this.files, id, png);
      const anchor = records.anchor(source);
      if ((anchor.kind !== "pdf-region" && anchor.kind !== "image-region") || anchor.screenshotId !== id) {
        throw new Error("Screenshot does not match its source region");
      }
      return saveRegionCapture(this.files, anchor, png);
    });
  }

  saveTree(tree: TreeRecordV1) {
    return this.writes.run(async () => {
      const record = records.tree(tree);
      const forest = await this.storage.manifest();
      const index = forest.trees.findIndex(t => t.id === record.id);
      if (index < 0) forest.trees.push(record);
      else forest.trees[index] = record;
      await this.storage.saveManifest(forest);
    });
  }

  updateTree(id: string, update: (current: TreeRecordV1) => TreeRecordV1) {
    return this.writes.run(async () => {
      const treeId = parseUuid(id);
      const forest = await this.storage.manifest();
      const index = forest.trees.findIndex(tree => tree.id === treeId);
      if (index < 0) throw new Error("Unknown forest tree");
      const previous = forest.trees[index];
      const next = records.tree(update(previous));
      if (next.id !== treeId) throw new Error("Cannot change tree identity");
      if (json(next) !== json(previous)) {
        forest.trees[index] = next;
        await this.storage.saveManifest(forest);
      }
      return next;
    });
  }

  createChat(record: ChatRecordV1, newTree: TreeRecordV1) {
    return this.writes.run(async () => {
      records.tree(newTree);
      if (record.treeId !== newTree.id) throw new Error("Chat and tree identities differ");
      const forest = await this.storage.manifest();
      const root = newTree.root;
      const tree = forest.trees.find(item => item.id === newTree.id || (root.kind !== "chat"
        && item.root.kind !== "chat" && item.root.resourceId === root.resourceId)) ?? newTree;
      let chat = records.normalizeChat(records.chat({ ...record, treeId: tree.id }), tree.root);
      try {
        await this.storage.chat(chat.id);
        throw new Error("Chat already exists");
      } catch (error) { if (!missing(error)) throw error; }
      const anchor = chat.reference?.anchor;
      const markdown = anchor?.kind === "markdown-text"
        ? await this.markdownAnchors.plan(anchor, `${chatDirectory}/${chat.id}.json`) : undefined;
      if (markdown) chat = { ...chat, reference: referenceAt(markdown.anchor) };
      await stageJournal(this.files, transactionPath, { chat, tree, markdown });
      if (await this.recoverChatCreation() === false) throw new Error("The Markdown document changed. Place the cursor again.");
      return chat;
    });
  }

  previewMarkdownAnchor(value: unknown): Promise<void> {
    return this.writes.run(async () => {
      const anchor = records.anchor(value);
      if (anchor.kind !== "markdown-text") throw new Error("Place the cursor in a Markdown document.");
      return this.markdownAnchors.preview(anchor);
    });
  }

  private async recoverChatCreation() {
    const data = await readJournal(this.files, transactionPath);
    if (data === undefined) return;
    const transaction = data as { chat: unknown; tree: unknown; markdown?: MarkdownAnchorPublication };
    const tree = records.tree(transaction.tree);
    const chat = records.normalizeChat(records.chat(transaction.chat), tree.root);
    if (chat.treeId !== tree.id) throw new Error("Invalid pending chat transaction");
    const forest = await this.storage.manifest();
    if (transaction.markdown) {
      const { anchor, destination, text } = transaction.markdown;
      if (!isDeepStrictEqual(records.anchor(anchor), chat.reference?.anchor) ||
          destination !== `${chatDirectory}/${chat.id}.json` || typeof text !== "string") {
        throw new Error("Invalid pending Markdown Anchor transaction");
      }
      if (!await this.markdownAnchors.publish(forest, transaction.markdown)) {
        await this.files.remove(transactionPath);
        return false;
      }
    }
    const newTree = !forest.trees.some(t => t.id === tree.id);
    if (newTree) forest.trees.push(tree);
    if (newTree || transaction.markdown) await this.storage.saveManifest(forest);
    try {
      const existing = await this.storage.storedChat(chat.id);
      const migrated = records.normalizeChat(existing, tree.root);
      if (!isDeepStrictEqual(migrated, chat)) {
        throw new Error("Pending chat conflicts with its saved record");
      }
      if (migrated !== existing) await this.storage.saveChat(migrated);
    } catch (error) {
      if (!missing(error)) throw error;
      await this.storage.saveChat(chat);
    }
    if (this.readyForRecovery) await this.chatIndex.updated(forest, chat);
    await this.files.remove(transactionPath);
  }
}
