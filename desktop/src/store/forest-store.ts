import { createHash, randomUUID } from "node:crypto";
import { realpath } from "node:fs/promises";
import { extname, posix } from "node:path";
import { isDeepStrictEqual } from "node:util";
import {
  parseDocumentRevision, parseForestNodeRef, parseForestRelativePath, parseResourceRef, parseUuid, referenceAt,
  type ChatAttemptV1, type ChatMessage, type DocumentRevision, type ChatRecordV1, type ForestManifestV1, type NoteRecordV1, type PassageAnchorV1, type ResourceRecord, type UUID,
  type TreeRecordV1, type MarkdownAnchorV1, type DeletionTarget, type ForestNodeRef, type ForestReference, type ForestRelativePath, type ParentChange, type ParentChangePreview,
} from "../shared/forest-contracts";
import { formatMarkdownAnchorLink, markdownAnchorLinks, markdownRedirectDirectory, parseMarkdownRedirectPath, renderMarkdownAnchorLabels,
  type MarkdownAnchorReview } from "../shared/markdown-anchors";
import { pdfPageCount, pdfPageText } from "../research/nodes/pdf";
import { imageMetadataDirectory, managedImagePath, parseImageSource } from "../shared/image-records";
import { conversation } from "../research/nodes/conversation";
import type { ImageOcrOutput } from "../research/tools/ocr-to-markdown";
import { validRange } from "../research/context/ranges";
import { markdownDisplayRange } from "../research/context/quote-matches";
import { fileIdentity, ForestFiles, missing } from "./files";
import * as records from "./records";
import { reconcile, type ObservedResource } from "./resources";
import { beginRemoval, deletionPlan, locationKey, recoverRemoval, removalEntries, removeRecords, type DeletionPlan, type EntryDeletionPreview } from "./deletion";
import { atOrBelow, explorerPath, movedPath, moveJournal, movePlan, refreshAnchorPath, refreshChatPaths } from "./relocation";
import { ChatIndex } from "./chat-index";
import { summarizeChat, type ChatSummary } from "../shared/chat-summary";
import { archiveStandaloneAnchors, chatDirectory, chatIndexFilename, prepareChatDirectory } from "./layout";
import { readResourceMetadata, readStorageManifest, rebuildResourceIndexes, storageVersion, writeResourceMetadata, writeStorageManifest } from "./resource-metadata";
import { rebuildLinks, rootEntries } from "./forest-indexes";
import { deleteUserImagesAt, imageFilename, imageResources, observeUserImage, readUserImage, reconcileUserImages, relocateUserImages,
  type ObservedImage } from "./user-images";
import { discardInterruptedScreenshot, explorerManagedImages, hasImageStorage, prepareManagedImages, readImageRecord, readManagedScreenshot,
  saveManagedScreenshot, writeImageRecord } from "./managed-images";
import { ChildNotes, childFolderMoves, noteParent } from "./child-notes";
import { isNodeKind, validateToolPreferences, type ConversationContextMode, type PdfAnchorContext } from "../shared/nodes";

const manifestPath = ".meta/forest.json";
const backupPath = ".meta/forest.bak";
const transactionPath = ".meta/create-chat.pending.json";
const markdownEditJournal = ".meta/accept-markdown-edit.pending.json";
const cheatsheetJournal = ".meta/create-cheatsheet.pending.json";
// Preserve the journal path used by earlier region Anchor changes.
const parentChangeJournal = ".meta/change-region-parent.pending.json";
const pngSignature = Buffer.from("89504e470d0a1a0a", "hex");
// Retain the journal path and file record format for pending deletions from older versions.
const entryDeletionJournal = ".meta/delete-file.pending.json";
type MarkdownEditAcceptance = { chatId: UUID; attemptId: UUID; revision: DocumentRevision };
type MarkdownOutput = { title: string; evidence: NonNullable<ChatAttemptV1["evidence"]>; conversationTitle?: string };
type CheatsheetPublication = { version: 1; chatId: UUID; attemptId: UUID; file: ResourceRecord; content: string; answer: ChatMessage;
  finishedAt: string; output?: MarkdownOutput; capture?: string };
export type MarkdownAnchorPublication = { anchor: MarkdownAnchorV1 & { redirectPath: string }; text: string; destination: string };
type MarkdownParentPublication = {
  kind: "markdown";
  node: ForestNodeRef;
  reference?: ForestReference;
  markdown?: MarkdownAnchorPublication;
  previousRedirect?: string;
  relocation?: ForestRelativePath;
  originalPath?: ForestRelativePath;
};
const pending = new Map<string, Promise<unknown>>();
const json = (value: unknown) => JSON.stringify(value, null, 2) + "\n";
const uuid = () => parseUuid(randomUUID());

function document(bytes: Buffer, kind: ResourceRecord["kind"]) {
  const content = kind === "markdown" ? bytes.toString("utf8").replace(/\r\n?/g, "\n") : bytes;
  const digest = createHash("sha256").update(content).digest("hex");
  return { content, revision: parseDocumentRevision("sha256:" + digest) };
}

function validRegionPng(bytes: Uint8Array) {
  return bytes.byteLength <= 32 * 1024 * 1024 && Buffer.from(bytes.subarray(0, pngSignature.length)).equals(pngSignature);
}

export class ForestStore {
  private recoveryWarning?: string;
  private readyForRecovery = false;
  private upgradingStorage = false;
  private readonly chatIndex: ChatIndex;
  private readonly childNotes: ChildNotes;
  private constructor(private files: ForestFiles) {
    this.chatIndex = new ChatIndex(files, id => this.readStoredChat(id));
    this.childNotes = new ChildNotes(files, () => this.manifest(), forest => this.writeManifest(forest),
      (forest, publication) => this.publishMarkdownAnchor(forest, publication));
  }

  static async open(root: string) {
    const files = new ForestFiles(await realpath(root));
    const store = new ForestStore(files);
    await store.serial(async () => {
      for (const dir of [".meta", ".meta/notes", ".meta/anchors", markdownRedirectDirectory]) {
        await files.directory(dir);
      }
      await prepareChatDirectory(files);
      let data: Buffer;
      try { data = await files.read(manifestPath); } catch (error) {
        if (!missing(error)) throw error;
        try {
          const backup = await files.read(backupPath);
          const restored = await readStorageManifest(files, JSON.parse(backup.toString("utf8")));
          store.upgradingStorage = restored.needsStorageUpgrade;
          await files.write(manifestPath, backup);
          store.recoveryWarning = "Restored the missing forest manifest from its backup.";
          await store.recoverChatCreation();
          await recoverRemoval(files, store.removeDeletedRoots);
          return;
        } catch (backupError) { if (!missing(backupError)) throw backupError; }
        // A missing manifest in an established forest must not silently replace its identity.
        const oldRecords = await Promise.all([chatDirectory, ".meta/notes", ".meta/anchors", ".meta"].map(dir => files.entries(dir)));
        if (oldRecords.slice(0, 3).some(entries => entries.some(entry => /\.json$/i.test(entry.name)))
          || oldRecords[3].some(entry => /\.(json|bak)$/i.test(entry.name)) || await hasImageStorage(files)) {
          throw new Error("Forest manifest is missing. Restore .meta/forest.json from a backup to reopen it.");
        }
        const forest: ForestManifestV1 = { version: 1, id: uuid(), settings: records.defaultSettings(), resources: [], trees: [] };
        await store.writeManifest(forest);
        return;
      }
      let input: unknown;
      try { input = JSON.parse(data.toString("utf8")); } catch { /* A truncated manifest can be recovered below. */ }
      if (input && typeof input === "object" && "version" in input &&
        input.version !== 0 && input.version !== 1 && input.version !== storageVersion) {
        throw new Error("Unsupported forest manifest version. Open this forest with its matching application version.");
      }
      let decoded;
      try { decoded = await readStorageManifest(files, input); } catch {
        let backup;
        try { backup = await readStorageManifest(files, await store.jsonFile(backupPath)); } catch {
          throw new Error("Unable to read .meta/forest.json or its backup. Restore a valid manifest to reopen this forest.");
        }
        const saved = `.meta/forest.damaged-${uuid()}.bak`;
        await files.write(saved, data);
        store.upgradingStorage = backup.needsStorageUpgrade;
        await store.writeManifest(backup.record);
        store.recoveryWarning = `Restored the forest manifest from its backup. Original data saved at ${saved}.`;
        decoded = backup;
      }
      const { record, migrated, needsStorageUpgrade } = decoded;
      if (needsStorageUpgrade) {
        store.upgradingStorage = true;
        const legacyBackup = migrated ? ".meta/forest.v0.bak" : ".meta/forest.v1.bak";
        if (!await store.entryExists(legacyBackup)) await files.write(legacyBackup, data, { createOnly: true });
        await store.writeManifest(record);
      } else await files.write(backupPath, json(input));
      await store.recoverChatCreation();
      await recoverRemoval(files, store.removeDeletedRoots);
    });
    await store.serial(async () => {
      await store.childNotes.recover();
      await store.recoverMove();
      await store.recoverCheatsheet();
      await store.recoverMarkdownEdit();
      await store.recoverParentChange();
      await store.recoverEntryDeletion();
      await archiveStandaloneAnchors(files);
      await prepareManagedImages(files);
      await store.childNotes.migrate();
      const forest = await store.manifest();
      await store.migrateNodeSourceContexts(forest);
      if (store.upgradingStorage) {
        const workspace = await store.collectWorkspace();
        const chats = await store.chatIndex.list(workspace.forest, workspace.warnings);
        await store.refreshForestIndexes(workspace, chats);
        store.upgradingStorage = false;
        await store.writeManifest(workspace.forest);
      } else {
        await store.chatIndex.list(forest);
      }
    });
    store.readyForRecovery = true;
    return store;
  }

  private async serial<T>(fn: () => Promise<T>): Promise<T> {
    const key = process.platform === "win32" ? this.files.root.toLowerCase() : this.files.root;
    const next = (pending.get(key) ?? Promise.resolve()).catch(() => undefined).then(async () => {
      if (this.readyForRecovery) {
        await this.childNotes.recover();
        await this.recoverMove();
        await this.recoverCheatsheet();
        await this.recoverMarkdownEdit();
        await this.recoverParentChange();
        await this.recoverEntryDeletion();
      }
      return fn();
    });
    pending.set(key, next);
    try { return await next; } finally { if (pending.get(key) === next) pending.delete(key); }
  }

  private async jsonFile(path: string): Promise<unknown> {
    return JSON.parse((await this.files.read(path)).toString("utf8"));
  }

  private async manifest() {
    return (await readStorageManifest(this.files, await this.jsonFile(manifestPath))).record;
  }

  async readManifest(): Promise<ForestManifestV1> {
    const forest = await this.manifest();
    return { ...forest, resources: [...forest.resources, ...await imageResources(this.files)] };
  }

  private async migrateNodeSourceContexts(forest: ForestManifestV1) {
    const pdfs = new Map(forest.resources.filter(file => file.kind === "pdf").map(file => [file.resourceId, file]));
    let changed = false;
    for (const tree of forest.trees) {
      const context = tree.overrides.sourceContext;
      if (!context) continue;
      if (tree.root.kind === "pdf" && context.kind === "pdf") {
        const file = pdfs.get(tree.root.resourceId);
        if (!file) continue;
        if ("mode" in context) file.sourceContext ??= context;
      } else if (tree.root.kind === "chat" && context.kind === "chat") {
        const chat = await this.readChat(tree.root.chatId).catch(() => undefined);
        if (!chat) continue;
        if (!chat.sourceContext) {
          await this.files.write(`${chatDirectory}/${chat.id}.json`, json({ ...chat, sourceContext: context }));
        }
      }
      delete tree.overrides.sourceContext;
      changed = true;
    }
    if (changed) await this.writeManifest(forest);
  }

  updateResearchSettings(treeId: string | null, patch: Partial<import("../shared/forest-contracts").ForestSettings>, revoke = false) {
    return this.serial(async () => {
      const forest = await this.manifest();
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
      await this.writeManifest(records.manifest(forest).record);
    });
  }

  updatePdfSourceContext(id: string, context: PdfAnchorContext | null, revision?: string) {
    return this.serial(async () => {
      const forest = await this.manifest();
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

  private async writeManifest(forest: ForestManifestV1) {
    const upgraded = await writeStorageManifest(this.files, forest);
    const data = this.upgradingStorage ? json(forest) : upgraded;
    await this.files.write(manifestPath, data);
    if (!this.upgradingStorage) await this.files.write(backupPath, data);
  }

  moveEntry(value: unknown, destination: unknown, kind: "file" | "folder") {
    return this.serial(async () => {
      const from = explorerPath(value);
      const folder = destination === "" ? "" : explorerPath(destination);
      const name = from.split("/").at(-1)!;
      const to = explorerPath(folder ? `${folder}/${name}` : name);
      if (folder && !(await this.files.stat(folder)).isDirectory()) throw new Error("Choose a destination folder");
      await this.relocateEntry(from, to, kind);
    });
  }

  renameFile(value: unknown, name: unknown) {
    return this.serial(async () => {
      const from = explorerPath(value);
      if (typeof name !== "string" || !name.trim() || name.includes("/")) throw new Error("Enter a single valid file name");
      const base = explorerPath(name.trim());
      const folder = from.split("/").slice(0, -1).join("/");
      const to = explorerPath(folder ? folder + "/" + base : base);
      const forest = await this.manifest();
      for (const file of forest.resources) {
        if (!file.deleted && atOrBelow(file.relativePath, from)) {
          const extension = file.kind === "pdf" ? /\.pdf$/i : /\.(?:md|markdown)$/i;
          if (!extension.test(to)) throw new Error("Keep the file extension for a " + (file.kind === "pdf" ? "PDF" : "Markdown") + " source");
        }
      }
      await this.relocateEntry(from, to, "file");
    });
  }

  private async relocateEntry(from: ReturnType<typeof explorerPath>, to: typeof from, kind: "file" | "folder", detach?: UUID) {
    if (from === to) return;
    const detachedRevision = detach && "sha256:" + createHash("sha256").update(await this.files.read(from)).digest("hex");
    const entry = await this.files.stat(from);
    const plan = movePlan({ from, to, kind, detach, detachedRevision, detachedIdentity: detach && fileIdentity(entry) });
    if (kind === "folder" ? !entry.isDirectory() : !entry.isFile()) throw new Error("The selected item changed");
    const caseChange = atOrBelow(to, from) && atOrBelow(from, to);
    if (await this.entryExists(to)) {
      if (!caseChange) throw new Error("That destination is occupied");
      const destination = await this.files.stat(to);
      if (destination.dev !== entry.dev || destination.ino !== entry.ino) throw new Error("That destination is occupied");
    }
    const forest = await this.manifest();
    if (forest.resources.some(file => !file.deleted && atOrBelow(file.relativePath, to) && !atOrBelow(file.relativePath, from))) {
      throw new Error("The destination is reserved for an existing forest node");
    }
    await this.moveRecords(forest);
    const childFolders = await this.childNotes.planFolderMoves(forest, from, to, kind);
    await this.files.write(moveJournal, json({ ...plan, childFolders: childFolders.length ? childFolders : undefined }));
    if (await this.recoverMove() === false) throw new Error("The detachment source or destination changed.");
  }

  planEntryDeletion(value: unknown, kind: "file" | "folder"): Promise<EntryDeletionPreview> {
    return this.serial(async () => (await this.entryDeletion(explorerPath(value), kind)).preview);
  }

  private async entryDeletion(path: string, kind: "file" | "folder") {
    const version = await this.readEntryVersion(path, kind);
    const forest = await this.manifest();
    const resources = forest.resources.filter(file => !file.deleted && atOrBelow(file.relativePath, path));
    const pdfs = kind === "file" ? resources.filter(file => file.kind === "pdf" && atOrBelow(path, file.relativePath)) : [];
    // A replaced PDF can leave multiple resource IDs at the same path.
    const revision = pdfs.length ? document(await this.files.read(path), "pdf").revision : undefined;
    const pdf = pdfs.find(file => file.revision === revision);
    const research = pdf ? await this.linkedRecords({ kind: "pdf-file", id: pdf.resourceId }) : undefined;
    const preview = { version: research ? `${version}:${research.revision}` : version, research };
    return { forest, resources, version, preview };
  }

  private async readEntryVersion(path: string, kind: "file" | "folder") {
    if (kind !== "file" && kind !== "folder") throw new Error("Invalid item type");
    const entry = await this.files.stat(path);
    const stamp = (stat: typeof entry) => [stat.dev, stat.ino, stat.size, stat.mtimeNs, stat.ctimeNs].join(":");
    if (kind === "file") {
      if (!entry.isFile()) throw new Error("The selected item is not a file");
      return stamp(entry);
    }
    if (!entry.isDirectory()) throw new Error("The selected item is not a folder");
    const digest = createHash("sha256").update(stamp(entry));
    const visit = async (folder: string) => {
      const names = (await this.files.entries(folder)).map(entry => entry.name).sort();
      for (const name of names) {
        const child = explorerPath(`${folder}/${name}`);
        const stat = await this.files.stat(child);
        digest.update(JSON.stringify([child, stamp(stat)]));
        if (stat.isDirectory()) await visit(child);
      }
    };
    try { await visit(path); }
    catch (error) { if (missing(error)) throw new Error("The folder changed. Review the deletion again."); throw error; }
    return digest.digest("hex");
  }

  deleteEntry(value: unknown, kind: "file" | "folder", expectedVersion: unknown) {
    return this.serial(async () => {
      const path = explorerPath(value);
      const { version, preview, forest, resources } = await this.entryDeletion(path, kind);
      if (expectedVersion !== preview.version) throw new Error(`The ${kind} changed or its linked research changed. Review the deletion again.`);
      const research = preview.research && await removalEntries(this.files, preview.research);
      const resourceIds = resources.map(file => file.resourceId);
      const chatIds = kind === "folder" ? (await this.chatIndex.list(forest))
        .filter(chat => chat.location.kind === "standalone" && atOrBelow(chat.location.folder, path))
        .map(chat => chat.id) : [];
      await this.files.write(entryDeletionJournal, json({ path, kind, version, resourceIds, chatIds, research, stagedId: uuid() }));
      await this.recoverEntryDeletion(true);
    });
  }

  private async recoverEntryDeletion(confirming = false) {
    let plan: { path: unknown; kind?: unknown; version: unknown; resourceIds: unknown; chatIds?: unknown; research?: unknown; stagedId: unknown };
    try { plan = await this.jsonFile(entryDeletionJournal) as typeof plan; }
    catch (error) { if (missing(error)) return; throw error; }
    const path = explorerPath(plan.path);
    const kind = plan.kind ?? "file";
    const chatIds = plan.chatIds ?? [];
    if ((kind !== "file" && kind !== "folder") || typeof plan.version !== "string" ||
      !Array.isArray(plan.resourceIds) || !Array.isArray(chatIds)) throw new Error("Invalid pending Explorer deletion");
    const staged = `.meta/delete-${kind}-${parseUuid(plan.stagedId)}.tmp`;
    const ids = new Set(plan.resourceIds.map(parseUuid));
    const chats = chatIds.map(parseUuid);
    // The staged entry distinguishes a completed move from a pre-move conflict.
    // Keep it until the manifest records the deletion, even if the path is reused.
    if (!await this.entryExists(staged)) {
      const version = await this.readEntryVersion(path, kind).catch(async error => {
        if (missing(error)) return undefined;
        await this.files.remove(entryDeletionJournal);
        throw error;
      });
      if (version !== undefined && version !== plan.version) {
        await this.files.remove(entryDeletionJournal);
        if (confirming) throw new Error(`The ${kind} changed. Review the deletion again.`);
        return;
      }
      try {
        if (version !== undefined) await this.files.move(path, staged);
      } catch (error) {
        if (!missing(error)) {
          await this.files.remove(entryDeletionJournal);
          throw error;
        }
      }
    }
    if (ids.size) {
      const forest = await this.manifest();
      if (kind === "folder") await this.childNotes.preserveStagedNotes(forest, path, staged, ids);
      for (const file of forest.resources) {
        if (ids.has(file.resourceId) && atOrBelow(file.relativePath, path)) file.deleted = true;
      }
      await this.writeManifest(forest);
    }
    if (plan.research !== undefined) await removeRecords(this.files, plan.research, this.removeDeletedRoots);
    await deleteUserImagesAt(this.files, path);
    for (const id of chats) {
      const chat = await this.readChat(id).catch(error => { if (!missing(error)) throw error; });
      if (chat?.folder && atOrBelow(chat.folder, path)) {
        delete chat.folder;
        await this.files.write(`${chatDirectory}/${id}.json`, json(chat));
      }
    }
    try {
      if (kind === "folder") await this.files.removeStagedFolder(staged);
      else await this.files.remove(staged);
    } catch (error) { if (!missing(error)) throw error; }
    await this.files.remove(entryDeletionJournal);
  }

  moveChat(id: string, destination: unknown) {
    return this.serial(async () => {
      const folder = destination === "" ? undefined : explorerPath(destination);
      if (folder && !(await this.files.stat(folder)).isDirectory()) throw new Error("Choose a destination folder");
      const forest = await this.manifest();
      const chat = await this.readChat(id);
      if (chat.reference) throw new Error("Only standalone chats can be moved between folders");
      if (chat.folder !== folder) {
        const next = { ...chat, folder };
        await this.files.write(`${chatDirectory}/${chat.id}.json`, json(next));
        await this.chatIndex.updated(forest, next);
      }
    });
  }

  previewParentChange(change: ParentChange): Promise<ParentChangePreview> {
    return this.serial(async () => {
      const { version, markdownReview } = await this.parentChangePlan(change);
      return { version, ...(markdownReview && { markdownLabel: markdownReview.label }) };
    });
  }

  confirmParentChange(change: ParentChange, expectedVersion: string) {
    return this.serial(async () => {
      const plan = await this.parentChangePlan(change);
      if (plan.version !== expectedVersion) throw new Error("The forest hierarchy changed. Review the destination again.");
      if (!plan.capture) {
        const anchor = plan.reference?.anchor;
        const markdown = anchor?.kind === "markdown-text"
          ? await this.planMarkdownAnchor(anchor, markdownParentDestination(plan.node), plan.markdownReview?.version)
          : undefined;
        if (!markdown && !plan.previousRedirect) return this.commitParentChange(plan);
        const pending: MarkdownParentPublication = {
          kind: "markdown", node: plan.node, reference: markdown ? referenceAt(markdown.anchor) : plan.reference, markdown,
          previousRedirect: plan.previousRedirect,
          ...(plan.relocation && { relocation: plan.relocation, originalPath: plan.resource?.relativePath }),
        };
        await this.files.write(parentChangeJournal, json(pending), { createOnly: true });
        if (!await this.publishMarkdownParentChange(pending)) throw new Error("The Markdown selection has changed. Select it again.");
        return;
      }
      const { anchor, bytes } = plan.capture;
      if (await this.entryExists(managedImagePath(anchor.screenshotId))
        || await this.entryExists(`${imageMetadataDirectory}/${anchor.screenshotId}.json`)) {
        throw new Error("The Anchor capture already exists. Select the destination again.");
      }
      await this.files.write(parentChangeJournal, json({
        change: { node: change.node, parent: change.parent, anchor }, capture: bytes.toString("base64"),
        previousRedirect: plan.previousRedirect,
      }), { createOnly: true });
      await this.publishRegionParentChange(plan, plan.node, plan.previousRedirect);
    });
  }

  private async commitParentChange({ image, resource, reference, relocation }:
    Pick<Awaited<ReturnType<ForestStore["parentChangePlan"]>>, "image" | "resource" | "reference" | "relocation">) {
    if (resource) {
      if (relocation) await this.relocateEntry(resource.relativePath, relocation, "file", resource.resourceId);
      else await writeResourceMetadata(this.files, { ...resource, parent: reference?.parent, anchor: reference?.anchor });
    } else if (image) {
      const next = { ...image, parent: reference?.parent, anchor: reference?.anchor };
      await writeImageRecord(this.files, next.storage === "managed" ? { ...next, explorerVisible: true } : next);
    }
  }

  private async recoverParentChange() {
    let pending;
    try { pending = await this.jsonFile(parentChangeJournal); } catch (error) { if (missing(error)) return; throw error; }
    if ((pending as Partial<MarkdownParentPublication>).kind === "markdown") {
      await this.publishMarkdownParentChange(pending as MarkdownParentPublication);
      return;
    }
    const { change, capture, previousRedirect } = pending as { change: ParentChange; capture: string; previousRedirect?: string };
    const node = parseForestNodeRef(change.node);
    const parent = parseForestNodeRef(change.parent);
    const anchor = records.anchor(change.anchor);
    const bytes = typeof capture === "string" ? Buffer.from(capture, "base64") : Buffer.alloc(0);
    if ((anchor.kind !== "pdf-region" && anchor.kind !== "image-region") ||
        !isDeepStrictEqual(parent, referenceAt(anchor).parent) || !validRegionPng(bytes)) {
      throw new Error("Invalid pending region Anchor capture");
    }
    if (node.kind === "chat") {
      // Older versions could journal Conversation edits. Keep an already saved
      // Anchor and its capture, and discard a change that never reached the record.
      const chat = await this.readChat(node.id).catch(error => { if (!missing(error)) throw error; });
      const savedAnchor = chat?.reference?.anchor;
      if (!savedAnchor || !("screenshotId" in savedAnchor) || savedAnchor.screenshotId !== anchor.screenshotId) {
        await discardInterruptedScreenshot(this.files, anchor.screenshotId, bytes);
      }
      await this.files.remove(parentChangeJournal);
      return;
    }
    // Confirmation already validated the Reference, even if its destination is now unavailable.
    const forest = await this.manifest();
    const image = node.kind === "image"
      ? await readImageRecord(this.files, node.id).catch(error => { if (!missing(error)) throw error; return undefined; }) : undefined;
    const resource = forest.resources.find(file => !file.deleted && file.kind === node.kind && file.resourceId === node.id);
    if (!resource && (!image || image.storage === "user" && image.deleted)) {
      await discardInterruptedScreenshot(this.files, anchor.screenshotId, bytes);
      await this.files.remove(parentChangeJournal);
      return;
    }
    await this.publishRegionParentChange({ resource, image, reference: { parent, anchor }, capture: { anchor, bytes } }, node, previousRedirect);
  }

  private async publishRegionParentChange(plan: Pick<Awaited<ReturnType<ForestStore["parentChangePlan"]>>,
    "image" | "resource" | "reference" | "capture">, node: ForestNodeRef, previousRedirect?: string) {
    if (!plan.capture) throw new Error("Missing pending region Anchor capture");
    const { anchor, bytes } = plan.capture;
    await this.writeRegionCapture(anchor, bytes);
    await this.commitParentChange({ ...plan, relocation: undefined });
    if (previousRedirect) await this.removeMarkdownRedirectDestination(previousRedirect, node);
    await this.files.remove(parentChangeJournal);
  }

  private async publishMarkdownParentChange(pending: MarkdownParentPublication) {
    const node = parseForestNodeRef(pending.node);
    if (node.kind === "chat") throw new Error("Invalid pending file-backed Anchor change");
    const parent = pending.reference && parseForestNodeRef(pending.reference.parent);
    const anchor = pending.reference?.anchor && records.anchor(pending.reference.anchor);
    if (anchor && !isDeepStrictEqual(parent, referenceAt(anchor).parent)) throw new Error("Invalid pending Anchor Parent");
    const reference = parent && { parent, ...(anchor && { anchor }) };
    const { markdown, previousRedirect } = pending;
    if (markdown && (!isDeepStrictEqual(records.anchor(markdown.anchor), reference?.anchor) ||
        markdown.destination !== markdownParentDestination(node) || typeof markdown.text !== "string")) {
      throw new Error("Invalid pending Markdown Anchor transaction");
    }
    if (previousRedirect) parseMarkdownRedirectPath(previousRedirect);
    const forest = await this.manifest();
    const image = node.kind === "image"
      ? await readImageRecord(this.files, node.id).catch(error => { if (!missing(error)) throw error; return undefined; }) : undefined;
    const resource = forest.resources.find(file => !file.deleted && file.kind === node.kind && file.resourceId === node.id);
    if (!resource && (!image || image.storage === "user" && image.deleted)) {
      await this.files.remove(parentChangeJournal);
      return false;
    }
    let relocation: ForestRelativePath | undefined;
    if (pending.relocation !== undefined) {
      const target = parseForestRelativePath(pending.relocation);
      const original = parseForestRelativePath(pending.originalPath);
      if (reference || markdown || resource?.kind !== "markdown" ||
          resource.relativePath !== original && resource.relativePath !== target) {
        throw new Error("Invalid pending detached Markdown Document location");
      }
      if (resource.relativePath !== target) relocation = target;
    }
    if (markdown) {
      if (!await this.publishMarkdownAnchor(forest, markdown)) {
        await this.files.remove(parentChangeJournal);
        return false;
      }
      await this.writeManifest(forest);
    }
    await this.commitParentChange({ image, resource, reference, relocation });
    if (previousRedirect && previousRedirect !== markdown?.anchor.redirectPath) {
      await this.removeMarkdownRedirectDestination(previousRedirect, node);
    }
    await this.files.remove(parentChangeJournal);
    return true;
  }

  private async removeMarkdownRedirectDestination(value: string, node: ForestNodeRef) {
    const path = parseMarkdownRedirectPath(value);
    let previous: Buffer;
    try { previous = await this.files.read(path); } catch (error) { if (missing(error)) return; throw error; }
    let destinations: unknown;
    try { destinations = JSON.parse(previous.toString("utf8")); } catch { return; }
    if (!Array.isArray(destinations)) return;
    const destination = markdownParentDestination(node);
    const remaining = destinations.filter(entry => entry !== destination);
    if (remaining.length === destinations.length) return;
    await this.files.write(path, json(remaining), { beforeCommit: async () => {
      if (!previous.equals(await this.files.read(path))) throw new Error("The Markdown Anchor redirect changed while saving.");
    } });
  }

  private async parentChangePlan(change: ParentChange) {
    const node = parseForestNodeRef(change.node);
    if (node.kind === "chat") throw new Error("A Conversation's Parent and Anchor are fixed at creation.");
    const parent = change.parent === null ? null : parseForestNodeRef(change.parent);
    const workspace = await this.collectWorkspace();
    const { forest } = workspace;
    const chats = await this.chatIndex.list(forest, workspace.warnings);

    const nodes = new Map<string, { kind: ForestNodeRef["kind"]; reference?: ForestReference; path?: string }>();
    for (const item of chats) nodes.set(item.id, { kind: "chat", reference: item.reference });
    const available = new Set(workspace.availableResourceIds);
    for (const item of forest.resources) {
      if (available.has(item.resourceId)) nodes.set(item.resourceId, {
        kind: item.kind, reference: item.parent && { parent: item.parent, anchor: item.anchor }, path: item.relativePath,
      });
    }
    for (const item of workspace.notes) {
      nodes.set(item.id, { kind: "markdown", reference: { parent: noteParent(item), anchor: item.anchor }, path: item.relativePath });
    }
    for (const item of workspace.images) nodes.set(item.id, {
      kind: "image", reference: item.parent && { parent: item.parent, anchor: item.anchor }, path: item.relativePath,
    });

    let image = node.kind === "image" ? workspace.images.find(item => item.id === node.id) : undefined;
    if (node.kind === "image" && !image) {
      try {
        const managed = await readImageRecord(this.files, node.id);
        if (managed.storage === "managed") {
          await readManagedScreenshot(this.files, managed.id);
          image = managed;
          nodes.set(image.id, { kind: "image", reference: image.parent && { parent: image.parent, anchor: image.anchor },
            path: image.relativePath });
        }
      } catch (error) { if (!missing(error)) throw error; }
    }
    const resource = forest.resources.find(item => item.resourceId === node.id && item.kind === node.kind && available.has(node.id));
    const source = nodes.get(node.id);
    if ((!resource && !image) || source?.kind !== node.kind) throw new Error("The selected Forest Node is unavailable.");
    let relocation: ForestRelativePath | undefined;
    const managed = resource?.kind === "markdown" && workspace.notes.some(note => note.id === node.id);
    if (!parent && managed) {
      if (typeof change.destinationFolder !== "string") throw new Error("Choose a folder for the detached Markdown Document.");
      const folder = change.destinationFolder === "" ? "" : explorerPath(change.destinationFolder);
      if (folder && (!workspace.folders.includes(folder) || folder.split("/").some(part => part.startsWith("_")))) {
        throw new Error("Choose an Explorer-visible destination folder.");
      }
      const destination = explorerPath(posix.join(folder, posix.basename(resource.relativePath)));
      if (destination === resource.relativePath) throw new Error("Choose a different destination folder.");
      if (await this.entryExists(destination) || forest.resources.some(file => !file.deleted &&
          atOrBelow(file.relativePath, destination) && atOrBelow(destination, file.relativePath))) {
        throw new Error("That destination is occupied");
      }
      relocation = destination;
    } else if (change.destinationFolder !== undefined) {
      throw new Error("Only detached app-managed Markdown Documents can select a folder.");
    }

    const ancestors = new Set<string>();
    const ancestry: unknown[] = [];
    for (let current = parent; current; ) {
      if (current.id === node.id) throw new Error(ancestors.size ? "A node cannot move under its descendant." : "A node cannot parent itself.");
      if (ancestors.has(current.id)) throw new Error("The destination has a cyclic ancestry.");
      ancestors.add(current.id);
      const entry = nodes.get(current.id);
      if (!entry || entry.kind !== current.kind) throw new Error("The destination or one of its Parents is unavailable.");
      ancestry.push([current, entry.reference, entry.path]);
      current = entry.reference?.parent ?? null;
    }
    const anchor = change.anchor === undefined ? undefined : await this.parentChangeAnchor(parent, change.anchor);
    const reference = parent ? { parent, ...(anchor && { anchor }) } : undefined;
    const markdownReview = anchor?.kind === "markdown-text" ? (await this.markdownAnchorSelection(anchor)).review : undefined;
    const previous = source.reference?.anchor;
    const previousRedirect = previous?.kind === "markdown-text" ? previous.redirectPath : undefined;
    let capture;
    if (anchor?.kind === "pdf-region" || anchor?.kind === "image-region") {
      if (!(change.capture instanceof Uint8Array) || !validRegionPng(change.capture)) {
        throw new Error("The region Anchor requires a PNG capture.");
      }
      capture = { anchor, bytes: Buffer.from(change.capture) };
    } else if (change.capture !== undefined) throw new Error("A capture requires a region Anchor.");
    const captureRevision = capture && createHash("sha256").update(capture.bytes).digest("hex");
    const version = createHash("sha256").update(json([forest.id, node, source, resource?.revision ?? image?.revision,
      reference, relocation, ancestry, captureRevision, markdownReview])).digest("hex");
    return { node, image, resource, reference, capture, version, relocation, previousRedirect, markdownReview };
  }

  private async parentChangeAnchor(parent: ForestNodeRef | null, value: PassageAnchorV1) {
    const anchor = records.anchor(value);
    const target = referenceAt(anchor).parent;
    if (parent?.kind !== target.kind || parent.id !== target.id) throw new Error("The Anchor must belong to the chosen Parent.");
    const stale = () => new Error("The Anchor changed or is unavailable. Select the destination again.");
    if (anchor.kind === "chat-text" || anchor.kind === "whole-answer") {
      try { conversation(await this.readChat(anchor.chatId), anchor.messageId, anchor); }
      catch { throw stale(); }
      return anchor;
    }
    const { resource, content } = await this.readResource(parent.id).catch(() => { throw stale(); });
    if (resource.revision !== anchor.revision || resource.relativePath !== anchor.source.relativePath) throw stale();
    if (anchor.kind === "image-region" && resource.kind === "image") return anchor;
    if (anchor.kind === "pdf-region" && resource.kind === "pdf" && typeof content !== "string") {
      if (anchor.pageIndex >= await pdfPageCount(content).catch(() => { throw stale(); })) throw stale();
      return anchor;
    }
    let text: string;
    if (anchor.kind === "markdown-text" && typeof content === "string") text = content;
    else if (anchor.kind === "pdf-text" && typeof content !== "string" && anchor.extractionVersion === "pdfjs-textlayer-v1") {
      text = await pdfPageText(content, anchor.pageIndex).catch(() => { throw stale(); });
    } else throw stale();
    if (!validRange(text, anchor.text)) throw stale();
    return anchor;
  }

  createExplorerItem(destination: unknown, name: unknown, kind: unknown) {
    return this.serial(async () => {
      if (kind !== "file" && kind !== "folder") throw new Error("Invalid item type");
      if (typeof name !== "string" || !name.trim() || name.includes("/")) throw new Error("Enter a single valid name");
      const base = explorerPath(name.trim());
      const folder = destination === "" ? "" : explorerPath(destination);
      const filename = kind === "file" && !extname(base) ? base + ".md" : base;
      const path = explorerPath(folder ? folder + "/" + filename : filename);
      if (await this.entryExists(path)) throw new Error("That name is already in use");
      const forest = await this.manifest();
      if (forest.resources.some(resource => !resource.deleted && atOrBelow(path, resource.relativePath) && atOrBelow(resource.relativePath, path))) {
        throw new Error("That name is reserved for a forest node");
      }
      if (kind === "folder") await this.files.createDirectory(path);
      else {
        await this.files.write(path, "", { createOnly: true });
        if (/\.(md|markdown|pdf)$/i.test(path)) {
          const type = /\.pdf$/i.test(path) ? "pdf" : "markdown";
          forest.resources.push({ kind: type, resourceId: uuid(), relativePath: path, revision: document(Buffer.alloc(0), type).revision });
          await this.writeManifest(forest);
        }
      }
    });
  }

  private async entryExists(path: string) {
    try { await this.files.stat(path); return true; }
    catch (error) { if (missing(error)) return false; throw error; }
  }

  private async recoverMove() {
    let plan;
    let childFolders;
    try {
      const raw = await this.jsonFile(moveJournal);
      plan = movePlan(raw);
      childFolders = childFolderMoves(raw && typeof raw === "object" && "childFolders" in raw ? raw.childFolders : undefined,
        plan.from, plan.to, plan.kind);
    }
    catch (error) { if (missing(error)) return; throw error; }
    const { from, to, kind, detach, detachedRevision, detachedIdentity } = plan;
    if (detach) {
      const forest = await this.manifest();
      const current = forest.resources.find(file => file.resourceId === detach);
      if (current?.kind !== "markdown" || (current.relativePath !== from && current.relativePath !== to)) {
        throw new Error("The pending detached Markdown Document changed");
      }
      if (current.deleted || !detachedRevision || !await this.files.relocateDetachedFile(from, to, detachedRevision, detachedIdentity)) {
        if (!current.deleted && current.relativePath === to) {
          // The placement was already saved, but the destination no longer
          // holds that file. Keep its record from claiming the replacement.
          current.deleted = true;
          await this.writeManifest(forest);
        }
        await this.files.remove(moveJournal);
        return false;
      }
    } else if (await this.entryExists(from)) {
      const entry = await this.files.stat(from);
      if (kind === "folder" ? !entry.isDirectory() : !entry.isFile()) throw new Error("The pending move source changed");
      await this.files.move(from, to);
    } else {
      const entry = await this.files.stat(to);
      if (kind === "folder" ? !entry.isDirectory() : !entry.isFile()) throw new Error("The pending move destination changed");
    }
    await this.childNotes.moveFolders(childFolders);
    await relocateUserImages(this.files, from, to);
    const forest = await this.manifest();
    const relocate = (path: typeof from) => this.childNotes.relocate(movedPath(path, from, to), childFolders);
    const deleted = new Set(forest.resources.filter(file => file.deleted).map(file => file.resourceId));
    const resolve = (source: Pick<ResourceRecord, "relativePath" | "resourceId">) =>
      deleted.has(source.resourceId) ? source.relativePath : relocate(source.relativePath);
    forest.resources = forest.resources.map(file => ({ ...file, relativePath: resolve(file) }));
    for (const tree of forest.trees) {
      if (tree.root.kind !== "chat") tree.root.relativePath = resolve(tree.root);
      if (tree.overrides.exclusions) tree.overrides.exclusions.directories = tree.overrides.exclusions.directories.map(relocate);
    }
    forest.settings.exclusions.directories = forest.settings.exclusions.directories.map(relocate);

    const { chats, notes, anchors } = await this.moveRecords(forest);
    for (const chat of chats) {
      const updated = refreshChatPaths(chat, resolve);
      if (kind === "folder" && updated.folder) updated.folder = relocate(updated.folder);
      if (json(updated) !== json(chat)) await this.files.write(`${chatDirectory}/${updated.id}.json`, json(updated));
    }
    for (const [directory, records] of [[".meta/notes", notes], [".meta/anchors", anchors]] as const) {
      for (const record of records) {
        if (!record.anchor) continue;
        const anchor = refreshAnchorPath(record.anchor, resolve);
        if (anchor !== record.anchor) await this.files.write(`${directory}/${record.id}.json`, json({ ...record, anchor }));
      }
    }
    await this.childNotes.refreshAfterMove(forest, relocate, resolve);
    if (detach) {
      const resource = forest.resources.find(file => file.resourceId === detach)!;
      resource.parent = resource.anchor = undefined;
      await writeResourceMetadata(this.files, resource, true);
    }
    await this.writeManifest(forest);
    if (this.readyForRecovery) await this.chatIndex.list(forest);
    await this.files.remove(moveJournal);
  }

  private async moveRecords(forest: ForestManifestV1) {
    const warnings: string[] = [];
    const [chats, notes, anchors] = await Promise.all([
      this.gatherChats(forest, warnings),
      this.gather(".meta/notes", records.note, warnings),
      this.gather(".meta/anchors", standaloneAnchor, warnings),
    ]);
    if (warnings.length) throw new Error("Resolve unreadable research records before moving forest items");
    return { chats, notes, anchors };
  }

  private removeDeletedRoots = async (chatIds: Set<string>) => {
    const forest = await this.manifest();
    const trees = forest.trees.filter(tree => tree.root.kind !== "chat" || !chatIds.has(tree.root.chatId));
    if (trees.length !== forest.trees.length) await this.writeManifest({ ...forest, trees });
  };

  private async record<T extends { id: string }>(dir: string, id: string, parse: (value: unknown) => T) {
    const record = parse(await this.jsonFile(`${dir}/${parseUuid(id)}.json`));
    if (record.id !== id) throw new Error("Record identity does not match its filename");
    return record;
  }

  private async gather<T extends { id: string }>(dir: string, parse: (value: unknown) => T, warnings: string[]) {
    const result: T[] = [];
    try {
      const entries = await this.files.entries(dir);
      for (const name of entries.map(entry => entry.name)
        .filter(name => name.endsWith(".json") && (dir !== chatDirectory || name !== chatIndexFilename)).sort()) {
        try { result.push(await this.record(dir, name.slice(0, -5), parse)); }
        catch { warnings.push(`Unable to read ${dir}/${name}`); }
      }
    } catch { warnings.push(`Unable to list ${dir}`); }
    return result;
  }

  private async gatherChats(forest: ForestManifestV1, warnings: string[]) {
    const roots = new Map(forest.trees.map(tree => [tree.id, tree.root]));
    const chats = await this.gather(chatDirectory, records.chat, warnings);
    return chats.map(chat => records.normalizeChat(chat, roots.get(chat.treeId)));
  }

  snapshot() {
    return this.serial(async () => {
      const workspace = await this.collectWorkspace();
      const chats = await this.gatherChats(workspace.forest, workspace.warnings);
      await this.refreshForestIndexes(workspace, chats.map(summarizeChat));
      return { ...workspace, chats };
    });
  }

  explorerSnapshot() {
    return this.serial(async () => {
      const workspace = await this.collectWorkspace();
      const chats = await this.chatIndex.list(workspace.forest, workspace.warnings);
      const links = await this.refreshForestIndexes(workspace, chats);
      return { ...workspace, chats, links };
    });
  }

  private async refreshForestIndexes(workspace: Awaited<ReturnType<ForestStore["collectWorkspace"]>>, chats: ChatSummary[]) {
    const available = new Set(workspace.availableResourceIds);
    const children = rootEntries(workspace.folders, workspace.otherFiles,
      workspace.forest.resources.filter(item => available.has(item.resourceId)), workspace.images, chats);
    if (json(children) !== json(workspace.forest.children)) {
      workspace.forest.children = children;
      await this.writeManifest(workspace.forest);
    }
    return rebuildLinks(this.files, chats, workspace.notes, workspace.forest.resources, workspace.images);
  }

  chatSummaries() {
    return this.serial(async () => this.chatIndex.list(await this.manifest()));
  }

  private async collectWorkspace() {
      await this.recoverChatCreation();
      await recoverRemoval(this.files, this.removeDeletedRoots);
      const forest = await this.manifest();
      const warnings: string[] = this.recoveryWarning ? [this.recoveryWarning] : [];
      const files: ObservedResource[] = [];
      const foundImages: ObservedImage[] = [];
      const folders: string[] = [];
      const otherFiles: string[] = [];
      const visit = async (dir: string) => {
        let entries;
        try { entries = await this.files.entries(dir); } catch { warnings.push(`Unable to list ${dir || "."}`); return; }
        for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
          if (entry.isSymbolicLink() || (entry.isDirectory() && (
            (!dir && /^\.(meta|chats)$/i.test(entry.name)) || /^\.(git|hg|svn)$/i.test(entry.name)
          ))) continue;
          const path = dir ? dir + "/" + entry.name : entry.name;
          try {
            const relativePath = parseForestRelativePath(path);
            if (entry.isDirectory()) { folders.push(relativePath); await visit(path); continue; }
            if (!entry.isFile()) continue;
            if (imageFilename(relativePath)) { foundImages.push(await observeUserImage(this.files, relativePath)); continue; }
            if (!/\.(md|markdown|pdf)$/i.test(path)) {
              if (!/^\.drawbridge-.*\.tmp$/i.test(entry.name)) otherFiles.push(relativePath);
              continue;
            }
            const kind = /\.pdf$/i.test(path) ? "pdf" : "markdown";
            const { revision } = document(await this.files.read(path), kind);
            files.push({ relativePath, revision, kind });
          } catch { warnings.push(`Unable to read ${path}`); }
        }
      };
      await visit("");
      const { changed, availableResourceIds } = reconcile(forest.resources, files, warnings);
      if (changed) await this.writeManifest(forest);
      const available = new Set(availableResourceIds);
      await rebuildResourceIndexes(this.files, forest.resources.filter(resource => available.has(resource.resourceId)));
      const notes = await this.childNotes.list(forest, warnings);
      const anchors = await this.gather(".meta/anchors", standaloneAnchor, warnings);
      const images = [...await reconcileUserImages(this.files, foundImages, warnings), ...await explorerManagedImages(this.files)];
      return { forest, notes, anchors, warnings, availableResourceIds, folders, otherFiles, images };
  }

  async readImage(id: string) {
    const record = await readImageRecord(this.files, parseUuid(id));
    if (record.storage === "managed" && (record.explorerVisible === true || record.parent)) {
      return { bytes: new Uint8Array(await readManagedScreenshot(this.files, id)), mediaType: record.mediaType };
    }
    const { bytes, mediaType } = await readUserImage(this.files, id);
    return { bytes, mediaType };
  }

  async resolveMarkdownRedirect(value: unknown): Promise<{ path: string; node?: ForestNodeRef }[]> {
    const redirect = await this.readMarkdownRedirect(parseMarkdownRedirectPath(value));
    return Promise.all((redirect?.destinations ?? []).map(async path => {
      const node = await this.resolveNodePath(path);
      return { path, ...(node && { node }) };
    }));
  }

  private async readMarkdownRedirect(path: string) {
    let bytes: Buffer;
    try { bytes = await this.files.read(path); } catch (error) { if (missing(error)) return; throw error; }
    const destinations: unknown = JSON.parse(bytes.toString("utf8"));
    if (!Array.isArray(destinations) || !destinations.every((destination): destination is string => typeof destination === "string")) {
      throw new Error("Invalid Markdown Anchor redirect record");
    }
    return { bytes, destinations };
  }

  async resolveNodePath(value: unknown): Promise<ForestNodeRef | undefined> {
    if (typeof value !== "string") return;
    const metadata = /^\.meta\/(conversation|markdown|pdf|images)\/([0-9a-f-]+)\.json$/.exec(value);
    try {
      if (metadata) {
        const id = parseUuid(metadata[2]);
        switch (metadata[1]) {
          case "conversation":
            await this.readStoredChat(id);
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
      const path = parseForestRelativePath(value).toLowerCase();
      const manifest = await this.readManifest();
      for (const node of manifest.resources) {
        if (node.deleted || node.relativePath.toLowerCase() !== path) continue;
        try {
          if (node.kind === "image") await this.readImage(node.resourceId);
          else await this.readFileBackedResource(node);
          return { kind: node.kind, id: node.resourceId };
        } catch { /* A previous resource at this path can have different content. */ }
      }
    } catch { /* An invalid or unavailable target cannot be opened. */ }
  }

  async readResource(id: string) {
    const resource = (await this.manifest()).resources.find(item => item.resourceId === parseUuid(id));
    if (!resource) {
      const image = await readImageRecord(this.files, parseUuid(id));
      if (image.storage === "managed" && (image.explorerVisible || image.parent)) {
        const source = parseImageSource({ kind: "image", resourceId: image.id, relativePath: image.relativePath });
        return { content: await readManagedScreenshot(this.files, id), resource: { ...source, revision: image.revision } };
      }
      const { record, bytes } = await readUserImage(this.files, id);
      return { content: bytes, resource: { kind: "image", resourceId: record.id, relativePath: record.relativePath, revision: record.revision } as const };
    }
    return this.readFileBackedResource(resource);
  }

  private async readFileBackedResource<T extends Pick<ResourceRecord, "kind" | "relativePath" | "revision" | "deleted">>(resource: T) {
    if (resource.deleted) throw new Error("The forest node was deleted");
    const { content, revision } = document(await this.files.read(resource.relativePath), resource.kind);
    if (resource.kind === "pdf" && revision !== resource.revision) throw new Error("The saved PDF is unavailable at this path");
    return { resource: { ...resource, revision }, content };
  }

  private async markdownForWriting(id: string, expectedRevision: string) {
    parseDocumentRevision(expectedRevision);
    const resourceId = parseUuid(id);
    const forest = await this.manifest();
    const resource = forest.resources.find(item => item.resourceId === resourceId);
    if (!resource || resource.deleted || resource.kind !== "markdown") throw new Error("Markdown document is unavailable");
    const bytes = await this.files.read(resource.relativePath);
    const { content, revision } = document(bytes, "markdown");
    if (revision !== expectedRevision) throw new Error("Markdown changed on disk. Reopen the file before saving.");
    return { forest, resource, bytes, content: content as string };
  }

  private async saveMarkdownRevision(current: Awaited<ReturnType<ForestStore["markdownForWriting"]>>, text: string,
    prepare?: (revision: DocumentRevision) => Promise<void>) {
    const { forest, resource, bytes } = current;
    const revision = await this.replaceMarkdown(resource.relativePath, bytes, text, prepare);
    resource.revision = revision;
    await this.writeManifest(forest);
    return revision;
  }

  private async replaceMarkdown(path: ForestRelativePath, bytes: Buffer, text: string,
    prepare?: (revision: DocumentRevision) => Promise<void>) {
    const normalized = text.replace(/\r\n?/g, "\n");
    const original = bytes.toString("utf8");
    const replacement = original.includes("\r\n") && !/(?<!\r)\n/.test(original) ? normalized.replace(/\n/g, "\r\n") : normalized;
    const { revision } = document(Buffer.from(replacement), "markdown");
    await prepare?.(revision);
    await this.files.write(path, replacement, { beforeCommit: async () => {
      if (!bytes.equals(await this.files.read(path))) throw new Error("Markdown changed while saving");
    } });
    return revision;
  }

  writeMarkdown(id: string, expectedRevision: string, text: string) {
    return this.serial(async () => {
      if (typeof text !== "string") throw new Error("Expected Markdown text");
      return this.saveMarkdownRevision(await this.markdownForWriting(id, expectedRevision), text);
    });
  }

  reviewMarkdownEdit(chatId: string, attemptId: string, decision: "accept" | "discard") {
    return this.serial(async () => {
      if (decision !== "accept" && decision !== "discard") throw new Error("Invalid Markdown edit decision");
      const { chat, parent, proposal } = await this.markdownEdit(chatId, attemptId);
      const status = decision === "accept" ? "accepted" : "discarded";
      if (proposal.status === status) return;
      if (proposal.status !== "pending") throw new Error("The Markdown edit was already reviewed.");
      if (decision === "discard") {
        proposal.status = status;
        await this.writeReviewedChat(chat);
        return;
      }
      const current = await this.markdownForWriting(parent.id, proposal.baseRevision);
      let offset = 0;
      let replacement = "";
      for (const edit of proposal.edits) {
        if (current.content.slice(edit.from, edit.to) !== edit.before) throw new Error("The proposed Markdown change no longer matches.");
        replacement += current.content.slice(offset, edit.from) + edit.replacement;
        offset = edit.to;
      }
      replacement += current.content.slice(offset);
      await this.saveMarkdownRevision(current, replacement, async revision => {
        const plan: MarkdownEditAcceptance = { chatId: chat.id, attemptId: parseUuid(attemptId), revision };
        await this.files.write(markdownEditJournal, json(plan));
      });
      proposal.status = status;
      await this.writeReviewedChat(chat);
      await this.files.remove(markdownEditJournal);
    });
  }

  private async markdownEdit(chatId: string, attemptId: string) {
    const id = parseUuid(attemptId);
    const chat = await this.readChat(parseUuid(chatId));
    const parent = chat.reference?.parent;
    const attempt = chat.turns.find(turn => turn.attempt.id === id)?.attempt;
    if (parent?.kind !== "markdown" || attempt?.status !== "completed" || !attempt.markdownEdit) {
      throw new Error("The Markdown edit is unavailable.");
    }
    return { chat, parent, proposal: attempt.markdownEdit };
  }

  private writeReviewedChat(chat: ChatRecordV1) {
    return this.files.write(chatDirectory + "/" + chat.id + ".json", json(chat));
  }

  private async recoverMarkdownEdit() {
    const plan = await this.jsonFile(markdownEditJournal).catch(error => {
      if (!missing(error)) throw error;
    }) as MarkdownEditAcceptance | undefined;
    if (!plan) return;
    const revision = parseDocumentRevision(plan.revision);
    const { chat, parent, proposal } = await this.markdownEdit(plan.chatId, plan.attemptId);
    if (proposal.status === "pending") {
      const current = await this.readResource(parent.id).catch(error => {
        if (!missing(error)) throw error;
      });
      if (current?.resource.revision === revision) {
        proposal.status = "accepted";
        await this.writeReviewedChat(chat);
      }
    }
    // If the Parent write did not land, leave its proposal open for review.
    await this.files.remove(markdownEditJournal);
  }

  createMarkdown(path: string, text: string, extraction?: { source: ResourceRecord; signal: AbortSignal }) {
    return this.serial(async () => {
      const forest = await this.manifest();
      const resource = this.newMarkdown(forest, path, text);
      const beforeCommit = extraction ? async () => {
        const { source, signal } = extraction;
        signal.throwIfAborted();
        const current = forest.resources.find(item => item.resourceId === source.resourceId);
        if (!current || current.deleted || current.relativePath !== source.relativePath || current.kind !== "markdown" ||
          document(await this.files.read(current.relativePath), "markdown").revision !== source.revision) {
          throw new Error("The source changed before the Markdown section could be extracted.");
        }
        signal.throwIfAborted();
      } : undefined;
      await this.files.write(resource.relativePath, text, { createOnly: true, beforeCommit });
      forest.resources.push(resource);
      await this.writeManifest(forest);
      return resource;
    });
  }

  private newMarkdown(forest: ForestManifestV1, path: string, text: string): ResourceRecord {
    const relativePath = parseForestRelativePath(path);
    if (!/\.(md|markdown)$/i.test(path) || typeof text !== "string") throw new Error("Expected a Markdown filename and text");
    // Reserve missing registered paths as well as existing files.
    const samePath = (other: string) => process.platform === "win32" ? other.toLowerCase() === path.toLowerCase() : other === path;
    if (forest.resources.some(item => !item.deleted && samePath(item.relativePath))) throw new Error("A forest node already uses this filename");
    return { kind: "markdown", relativePath, resourceId: uuid(), revision: document(Buffer.from(text), "markdown").revision };
  }

  publishCheatsheet(chatId: UUID, attemptId: UUID, path: string, content: string, answer: ChatMessage) {
    return this.publishMarkdown(chatId, attemptId, path, content, answer);
  }

  publishMarkdownFile(chatId: UUID, attemptId: UUID, content: string, answer: ChatMessage, output: MarkdownOutput, sourceImage?: ImageOcrOutput) {
    return this.publishMarkdown(chatId, attemptId, undefined, content, answer, output, sourceImage);
  }

  private publishMarkdown(chatId: UUID, attemptId: UUID, requestedPath: string | undefined, content: string, answer: ChatMessage,
    output?: MarkdownOutput, sourceImage?: ImageOcrOutput) {
    return this.serial(async () => {
      const chat = await this.readChat(chatId);
      if (!chat.turns.some(turn => turn.attempt.id === attemptId && turn.attempt.status === "running")) {
        throw new Error("The Markdown request is no longer active");
      }
      const forest = await this.manifest();
      const path = requestedPath ?? await this.availableMarkdownPath(forest, output!.title);
      const file = this.newMarkdown(forest, path, content);
      if (output) {
        file.title = output.title;
        file.parent = { kind: "chat", id: chatId };
      }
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
      if (await this.entryExists(path)) throw new Error("A file already uses this filename");
      const parent = path.split("/").slice(0, -1).join("/");
      if (parent && !(await this.files.stat(parent)).isDirectory()) throw new Error("The destination folder is unavailable");
      const plan: CheatsheetPublication = { version: 1, chatId, attemptId, file, content, answer,
        finishedAt: new Date().toISOString(), output, capture };
      await this.files.write(cheatsheetJournal, json(plan));
      await this.recoverCheatsheet();
    });
  }

  private async availableMarkdownPath(forest: ForestManifestV1, title: string) {
    const name = title.replace(/[<>:"/\\|?*\x00-\x1f]/g, " ").replace(/\s+/g, " ").trim()
      .replace(/\.(md|markdown)$/i, "").slice(0, 100).replace(/[. ]+$/, "");
    let stem = name || "Untitled";
    try { parseForestRelativePath(stem + ".md"); } catch { stem = "Document " + stem; }
    let base = stem + ".md";
    for (let suffix = 2; forest.resources.some(file => !file.deleted && file.relativePath.toLowerCase() === base.toLowerCase()) ||
      await this.entryExists(base); suffix++) base = stem + " (" + suffix + ").md";
    return base;
  }

  private async recoverCheatsheet() {
    let plan: CheatsheetPublication;
    try { plan = await this.jsonFile(cheatsheetJournal) as CheatsheetPublication; }
    catch (error) { if (missing(error)) return; throw error; }
    const reference = parseResourceRef(plan.file);
    if (plan.version !== 1 || reference.kind !== "markdown" || typeof plan.content !== "string" ||
      plan.file.revision !== document(Buffer.from(plan.content), "markdown").revision) throw new Error("Invalid pending cheatsheet");
    const chat = await this.readChat(parseUuid(plan.chatId));
    const parent = plan.output && parseForestNodeRef(plan.file.parent);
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
      (turn.attempt.markdownFile ?? turn.attempt.cheatsheet)?.resourceId === reference.resourceId))) {
      throw new Error("The pending Markdown file no longer matches its Conversation");
    }
    const saved = plan.output ? { markdownFile: reference, evidence: plan.output.evidence } : { cheatsheet: reference };
    chat.turns[index] = { ...turn, attempt: { ...turn.attempt, status: "completed", finishedAt: plan.finishedAt, answer: plan.answer, ...saved } };
    if (plan.output && chat.labelOrigin === "pending") {
      chat.label = plan.output.conversationTitle;
      chat.labelOrigin = chat.label ? "generated" : undefined;
    }
    records.chat(chat);
    const forest = await this.manifest();
    const existing = forest.resources.find(file => file.resourceId === reference.resourceId);
    if (existing && existing.relativePath !== reference.relativePath) throw new Error("The pending cheatsheet location changed");
    const bytes = Buffer.from(plan.content, "utf8");
    try {
      if (!(await this.files.read(reference.relativePath)).equals(bytes)) {
        if (!existing) await this.files.remove(cheatsheetJournal);
        throw new Error("A different file occupies the pending cheatsheet path");
      }
    } catch (error) {
      if (!missing(error)) throw error;
      try { await this.files.write(reference.relativePath, bytes, { createOnly: true }); }
      catch (writeError) {
        // A write that never published a file can be abandoned without touching the destination.
        if (!existing && !await this.entryExists(reference.relativePath)) await this.files.remove(cheatsheetJournal);
        throw writeError;
      }
    }
    if (anchor?.kind === "image-region" && capture) await this.writeRegionCapture(anchor, capture);
    if (!existing) forest.resources.push({ ...reference, revision: plan.file.revision, parent, anchor,
      ...(plan.output && { title: plan.output.title }) });
    await this.writeManifest(forest);
    await this.files.write(`${chatDirectory}/${chat.id}.json`, json(chat));
    if (this.readyForRecovery) await this.chatIndex.updated(forest, chat);
    await this.files.remove(cheatsheetJournal);
  }

  private readStoredChat(id: string) { return this.record(chatDirectory, id, records.chat); }

  async readChat(id: string) {
    const chat = await this.readStoredChat(id);
    const root = chat.parent === null && !chat.reference
      ? (await this.manifest()).trees.find(tree => tree.id === chat.treeId)?.root : undefined;
    return records.normalizeChat(chat, root);
  }
  async readTree(id: string) {
    const treeId = parseUuid(id);
    const tree = (await this.manifest()).trees.find(item => item.id === treeId);
    if (!tree) throw new Error("Unknown forest tree");
    return tree;
  }
  readNote(id: string) { return this.childNotes.read(id); }
  readAnchor(id: string) { return this.record(".meta/anchors", id, standaloneAnchor); }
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
    return this.serial(async () => {
      if (typeof title !== "string" || typeof body !== "string" || !body.trim()) throw new Error("Enter a note body");
      return this.childNotes.update(id, title, body);
    });
  }

  addHighlight(value: PassageAnchorV1) {
    return this.serial(async () => {
      const anchor = await this.canonicalAnchor(records.anchor(value));
      const warnings: string[] = [];
      const existing = await this.gather(".meta/anchors", standaloneAnchor, warnings);
      if (warnings.length) throw new Error(warnings.join(" "));
      const same = existing.find(record => locationKey(record.anchor) === locationKey(anchor));
      if (same) return same;
      const record = standaloneAnchor({ version: 1, id: uuid(), anchor });
      await this.files.write(`.meta/anchors/${record.id}.json`, json(record));
      return record;
    });
  }

  private async affectedRecords(value: DeletionTarget) {
    const target = value && (value.kind === "conversation" || value.kind === "note" || value.kind === "highlight")
      ? { kind: value.kind, id: parseUuid(value.id) } : records.anchor(value);
    return this.linkedRecords(target);
  }

  private async linkedRecords(target: Parameters<typeof deletionPlan>[0]) {
    const warnings: string[] = [];
    const forest = await this.manifest();
    const chats = await this.gatherChats(forest, warnings);
    const notes = await this.childNotes.list(forest, warnings);
    const anchors = await this.gather(".meta/anchors", standaloneAnchor, warnings);
    if (warnings.length) throw new Error("Resolve unreadable research records before deleting linked research.");
    return deletionPlan(target, chats, notes, anchors);
  }

  planDeletion(anchor: DeletionTarget) {
    return this.serial(() => this.affectedRecords(anchor));
  }

  confirmDeletion(anchor: DeletionTarget, expected: DeletionPlan) {
    return this.serial(async () => {
      const current = await this.affectedRecords(anchor);
      if (!expected || expected.revision !== current.revision || (["chats", "notes", "anchors"] as const)
        .some(kind => JSON.stringify(expected[kind]) !== JSON.stringify(current[kind]))) {
        throw new Error("The affected research changed. Review the removal again.");
      }
      await beginRemoval(this.files, current, this.removeDeletedRoots);
      if (current.chats.length) await this.chatIndex.list(await this.manifest());
    });
  }

  updateChat(id: string, update: (current: ChatRecordV1 | null) => ChatRecordV1) {
    return this.serial(async () => {
      let current = null;
      try { current = await this.readChat(id); } catch (error) { if (!missing(error)) throw error; }
      const forest = await this.manifest();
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
        const parent = await this.readChat(reference.parent.id);
        const latest = parent.turns.findLast(turn => turn.attempt.status === "completed")?.attempt;
        result.parentHistoryThrough = latest?.status === "completed" ? latest.answer.id : null;
      }
      await this.files.write(`${chatDirectory}/${parseUuid(id)}.json`, json(result));
      await this.chatIndex.updated(forest, result);
      return result;
    });
  }

  saveChat(record: ChatRecordV1) { return this.updateChat(record.id, () => record); }
  saveNote(record: NoteRecordV1, useMarkdownRedirect = false, markdownApproval?: string) {
    return this.serial(async () => {
      const note = records.note(record);
      const anchor = note.anchor && await this.canonicalAnchor(note.anchor);
      if (useMarkdownRedirect && anchor?.kind === "markdown-text") {
        const markdown = await this.planMarkdownAnchor(anchor, `.meta/markdown/${note.id}.json`, markdownApproval);
        return this.childNotes.create({ ...note, anchor: markdown.anchor }, markdown);
      }
      return this.childNotes.create({ ...note, anchor });
    });
  }
  saveAnchor(id: string, anchor: PassageAnchorV1) {
    const record = standaloneAnchor({ id, version: 1, anchor });
    return this.serial(async () => {
      try { await this.readAnchor(id); } catch (error) { if (!missing(error)) throw error; }
      await this.files.write(`.meta/anchors/${record.id}.json`, json({ ...record, anchor: await this.canonicalAnchor(record.anchor) }));
    });
  }

  private async canonicalAnchor<A extends PassageAnchorV1>(anchor: A) {
    if (!("source" in anchor)) return anchor;
    const forest = anchor.source.kind === "image" ? await this.readManifest() : await this.manifest();
    const file = forest.resources.find(resource => resource.resourceId === anchor.source.resourceId);
    return file ? refreshAnchorPath(anchor, () => file.relativePath) : anchor;
  }
  saveScreenshot(value: string, png: Uint8Array, source?: unknown) {
    const id = parseUuid(value);
    return this.serial(() => {
      if (source === undefined) return saveManagedScreenshot(this.files, id, png);
      const anchor = records.anchor(source);
      if ((anchor.kind !== "pdf-region" && anchor.kind !== "image-region") || anchor.screenshotId !== id) {
        throw new Error("Screenshot does not match its source region");
      }
      return this.writeRegionCapture(anchor, png);
    });
  }

  private writeRegionCapture(anchor: Extract<PassageAnchorV1, { kind: "pdf-region" | "image-region" }>, png: Uint8Array) {
    const { source: { resourceId }, revision, region } = anchor;
    const sourceRegion = { sourceId: resourceId, sourceRevision: revision, region };
    return saveManagedScreenshot(this.files, anchor.screenshotId, png, anchor.kind === "pdf-region"
      ? { ...sourceRegion, kind: "pdf-region", pageIndex: anchor.pageIndex }
      : { ...sourceRegion, kind: "image-region" });
  }

  saveTree(tree: TreeRecordV1) {
    return this.serial(async () => {
      const record = records.tree(tree);
      const forest = await this.manifest();
      const index = forest.trees.findIndex(t => t.id === record.id);
      if (index < 0) forest.trees.push(record);
      else forest.trees[index] = record;
      await this.writeManifest(forest);
    });
  }

  updateTree(id: string, update: (current: TreeRecordV1) => TreeRecordV1) {
    return this.serial(async () => {
      const treeId = parseUuid(id);
      const forest = await this.manifest();
      const index = forest.trees.findIndex(tree => tree.id === treeId);
      if (index < 0) throw new Error("Unknown forest tree");
      const previous = forest.trees[index];
      const next = records.tree(update(previous));
      if (next.id !== treeId) throw new Error("Cannot change tree identity");
      if (json(next) !== json(previous)) {
        forest.trees[index] = next;
        await this.writeManifest(forest);
      }
      return next;
    });
  }

  createChat(record: ChatRecordV1, newTree: TreeRecordV1, markdownApproval?: string) {
    return this.serial(async () => {
      await this.recoverChatCreation();
      records.tree(newTree);
      if (record.treeId !== newTree.id) throw new Error("Chat and tree identities differ");
      const forest = await this.manifest();
      const root = newTree.root;
      const tree = forest.trees.find(item => item.id === newTree.id || (root.kind !== "chat"
        && item.root.kind !== "chat" && item.root.resourceId === root.resourceId)) ?? newTree;
      let chat = records.normalizeChat(records.chat({ ...record, treeId: tree.id }), tree.root);
      try {
        await this.readChat(chat.id);
        throw new Error("Chat already exists");
      } catch (error) { if (!missing(error)) throw error; }
      const anchor = chat.reference?.anchor;
      const markdown = anchor?.kind === "markdown-text"
        ? await this.planMarkdownAnchor(anchor, `${chatDirectory}/${chat.id}.json`, markdownApproval) : undefined;
      if (markdown) chat = { ...chat, reference: referenceAt(markdown.anchor) };
      await this.files.write(transactionPath, json({ chat, tree, markdown }));
      if (await this.recoverChatCreation() === false) throw new Error("The Markdown selection has changed. Select it again.");
      return chat;
    });
  }

  previewMarkdownAnchor(value: unknown): Promise<MarkdownAnchorReview | undefined> {
    return this.serial(async () => {
      const anchor = records.anchor(value);
      if (anchor.kind !== "markdown-text") throw new Error("Select a Markdown passage.");
      return (await this.markdownAnchorSelection(anchor)).review;
    });
  }

  private async markdownAnchorSelection(anchor: MarkdownAnchorV1) {
    const source = (await this.manifest()).resources.find(item =>
      item.resourceId === anchor.source.resourceId && item.kind === "markdown" && !item.deleted);
    if (!source) throw new Error("Markdown document is unavailable");
    const { resource, content } = await this.readFileBackedResource(source);
    if (typeof content !== "string" || resource.relativePath !== anchor.source.relativePath || resource.revision !== anchor.revision ||
        !validRange(content, anchor.text)) throw new Error("The Markdown selection has changed. Select it again.");
    const { from, to, quote, visibleQuote } = anchor.text;
    const links = markdownAnchorLinks(content).filter(link => link.from < to && from < link.to);
    if (links.length > 1) throw new Error("Select a passage that overlaps only one Markdown Anchor link.");
    const [link] = links;
    if (!link) {
      const label = visibleQuote && visibleQuote === markdownDisplayRange(content, anchor.text) ? visibleQuote : quote;
      return { content, from, to, label };
    }
    if (from >= link.labelTo || to <= link.labelFrom) throw new Error("Select the Markdown Anchor label to share its link.");
    const start = Math.min(from, link.from);
    const end = Math.max(to, link.to);
    const { text: label } = renderMarkdownAnchorLabels(content.slice(start, end));
    const identical = from >= link.from && from <= link.labelFrom && to >= link.labelTo && to <= link.to;
    const review = identical ? undefined : { currentLabel: link.label, label,
      version: createHash("sha256").update(json([source.resourceId, anchor.revision, from, to, link.path])).digest("hex") };
    return { content, from: start, to: end, label, redirectPath: link.path, review, unchanged: label === link.label };
  }

  private async planMarkdownAnchor(anchor: MarkdownAnchorV1, destination: string, approval?: string): Promise<MarkdownAnchorPublication> {
    const { content, from, to, label, redirectPath = `${markdownRedirectDirectory}/${uuid()}.json`, review, unchanged } =
      await this.markdownAnchorSelection(anchor);
    if (review?.version !== approval) throw new Error("Approve the proposed Markdown Anchor span before creating the branch.");
    const text = unchanged ? content : content.slice(0, from) + formatMarkdownAnchorLink(redirectPath, label) + content.slice(to);
    return { anchor: { ...anchor, redirectPath }, text, destination };
  }

  private async publishMarkdownAnchor(forest: ForestManifestV1, publication: MarkdownAnchorPublication) {
    const { anchor, text, destination } = publication;
    const redirectPath = parseMarkdownRedirectPath(anchor.redirectPath);
    const redirect = await this.readMarkdownRedirect(redirectPath);
    const alreadyPublished = redirect?.destinations.includes(destination) ?? false;
    const resource = forest.resources.find(item => item.resourceId === anchor.source.resourceId && item.kind === "markdown" && !item.deleted);
    // Once the redirect reaches disk, finish publishing its destination even if
    // the Parent was removed or edited externally. Leave its current content intact.
    if (!resource) return alreadyPublished;
    let current;
    try { current = await this.files.read(resource.relativePath); }
    catch (error) { if (missing(error)) return alreadyPublished; throw error; }
    const { content, revision } = document(current, "markdown");
    if (content !== text && revision !== anchor.revision && !alreadyPublished) return false;
    resource.revision = content !== text && !alreadyPublished
      ? await this.replaceMarkdown(resource.relativePath, current, text) : revision;
    if (!alreadyPublished) {
      const destinations = [...(redirect?.destinations ?? []), destination];
      await this.files.write(redirectPath, json(destinations), redirect ? { beforeCommit: async () => {
        if (!redirect.bytes.equals(await this.files.read(redirectPath))) throw new Error("Markdown Anchor destinations changed while saving");
      } } : { createOnly: true });
    }
    return true;
  }

  private async recoverChatCreation() {
    let data;
    try { data = await this.jsonFile(transactionPath); } catch (error) { if (missing(error)) return; throw error; }
    const transaction = data as { chat: unknown; tree: unknown; markdown?: MarkdownAnchorPublication };
    const tree = records.tree(transaction.tree);
    const chat = records.normalizeChat(records.chat(transaction.chat), tree.root);
    if (chat.treeId !== tree.id) throw new Error("Invalid pending chat transaction");
    const forest = await this.manifest();
    if (transaction.markdown) {
      const { anchor, destination, text } = transaction.markdown;
      if (!isDeepStrictEqual(records.anchor(anchor), chat.reference?.anchor) ||
          destination !== `${chatDirectory}/${chat.id}.json` || typeof text !== "string") {
        throw new Error("Invalid pending Markdown Anchor transaction");
      }
      if (!await this.publishMarkdownAnchor(forest, transaction.markdown)) {
        await this.files.remove(transactionPath);
        return false;
      }
    }
    const newTree = !forest.trees.some(t => t.id === tree.id);
    if (newTree) forest.trees.push(tree);
    if (newTree || transaction.markdown) await this.writeManifest(forest);
    try {
      const existing = await this.readStoredChat(chat.id);
      const migrated = records.normalizeChat(existing, tree.root);
      if (!isDeepStrictEqual(migrated, chat)) {
        throw new Error("Pending chat conflicts with its saved record");
      }
      if (migrated !== existing) await this.files.write(`${chatDirectory}/${chat.id}.json`, json(migrated));
    } catch (error) {
      if (!missing(error)) throw error;
      await this.files.write(`${chatDirectory}/${chat.id}.json`, json(chat));
    }
    if (this.readyForRecovery) await this.chatIndex.updated(forest, chat);
    await this.files.remove(transactionPath);
  }
}

function markdownParentDestination(node: ForestNodeRef) {
  const directory = node.kind === "image" ? imageMetadataDirectory : ".meta/" + node.kind;
  return `${directory}/${node.id}.json`;
}

function standaloneAnchor(value: unknown) {
  if (!value || typeof value !== "object" || !("version" in value) || value.version !== 1
    || !("id" in value) || !("anchor" in value)) throw new Error("Invalid saved anchor");
  return { version: 1, id: parseUuid(value.id), anchor: records.anchor(value.anchor) };
}
