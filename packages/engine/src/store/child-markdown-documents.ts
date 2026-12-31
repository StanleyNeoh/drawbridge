import { createHash, randomUUID } from "node:crypto";
import { posix } from "node:path";
import { refreshAnchorPath,
  parseDocumentRevision, parseForestRelativePath, parseResourceRef, parseUuid,
  type ForestManifestV1, type ForestNodeRef, type ForestRelativePath, type NoteRecordV1, type PassageAnchorV1,
  type ResourceRecord, type UUID,
} from "../shared/forest-contracts";
import { chatTitle } from "../shared/chat-summary";
import { imageMetadataDirectory, parseImageRecord } from "../shared/image-records";
import { filesystemEntryIdentity, ForestFiles, missing, parseFilesystemEntryIdentity, type FilesystemEntryIdentity } from "./files";
import { chatDirectory } from "./layout";
import { writeChanged } from "./resource-metadata";
import { assertEditableMarkdown, document, markdownReplacement } from "./document";
import type { ForestRecords } from "./forest-records";
import { json, readJournal, stageJournal } from "./forest-writes";
import { MarkdownCursorUnavailable, type MarkdownAnchors, type MarkdownAnchorPublication } from "./markdown-anchors";
import { isDeepStrictEqual } from "node:util";
import { atOrBelow, movedPath, parseDirectoryFingerprint, type DirectoryFingerprint, type PendingMove } from "./relocation";
import * as records from "./records";
import { saveRegionCapture, validRegionPng } from "./managed-images";

export const legacyNotesDirectory = ".meta/notes";
const backupDirectory = ".meta/notes-v1-backup";
const pendingPath = ".meta/child-note.pending.json";
const notePath = (id: string) => `${legacyNotesDirectory}/${parseUuid(id)}.json`;
export const noteMetadataPath = (id: string) => `.meta/markdown/${parseUuid(id)}.json`;
const digest = (value: string | Buffer) => createHash("sha256").update(value).digest("hex");
const revision = (value: string) => parseDocumentRevision("sha256:" + digest(value.replace(/\r\n?/g, "\n")));

function link(anchor: PassageAnchorV1) {
  return "source" in anchor ? { kind: anchor.source.kind, id: anchor.source.resourceId } : { kind: "chat" as const, id: anchor.chatId };
}

export function noteParent(note: Pick<NoteRecordV1, "anchor" | "parent">): ForestNodeRef {
  if (note.parent) return note.parent;
  if (note.anchor) return link(note.anchor);
  throw new Error("The note has no parent");
}

function equalPath(left: string, right: string) {
  return process.platform === "win32" ? left.toLowerCase() === right.toLowerCase() : left === right;
}

function folderOf(path: string) { return posix.dirname(path) === "." ? "" : posix.dirname(path); }
function inside(folder: string, name: string) { return parseForestRelativePath(folder ? folder + "/" + name : name); }
function safeLeaf(name: string) {
  const leaf = Array.from(name.replace(/[\\/<>:"|?*\u0000-\u001f]/g, "-").trim()).slice(0, 90).join("").replace(/[. ]+$/, "") || "Note";
  try { parseForestRelativePath(leaf + ".md"); return leaf; }
  catch { return "Note " + leaf; }
}

async function optionalRead(files: ForestFiles, path: string) {
  try { return await files.read(path); }
  catch (error) { if (missing(error)) return undefined; throw error; }
}

async function occupied(files: ForestFiles, path: string) {
  try { await files.stat(path); return true; }
  catch (error) { if (missing(error)) return false; throw error; }
}

export async function readChildNoteMetadata(files: ForestFiles, value: string) {
  const id = parseUuid(value);
  const data = await optionalRead(files, noteMetadataPath(id));
  if (!data) return undefined;
  const input = JSON.parse(data.toString("utf8"));
  if (input?.note !== true) return undefined;
  const ref = parseResourceRef(input);
  const { anchor } = records.note({ ...input, id, body: "" });
  const parent = noteParent({ anchor, parent: input.parent });
  if (input.version !== 1 || ref.kind !== "markdown" || ref.resourceId !== id ||
      input.parent?.kind !== parent.kind || input.parent.id !== parent.id ||
      (input.title !== undefined && typeof input.title !== "string")) throw new Error("Invalid child note metadata");
  return {
    data, anchor, title: input.title as string | undefined, parent,
    path: ref.relativePath, revision: parseDocumentRevision(input.revision), deleted: input.deleted === true,
    recovery: input.recovery && { externalPath: parseForestRelativePath(input.recovery.externalPath),
      draftPath: parseForestRelativePath(input.recovery.draftPath) },
  };
}

type PublishPlan = {
  version: 1; note: NoteRecordV1; parentPath?: string; childFolder?: ForestRelativePath;
  path: ForestRelativePath; expectedBodyDigest?: string; markdown?: MarkdownAnchorPublication; capture?: string;
  identity?: FilesystemEntryIdentity; recoveryId?: UUID;
};
type BranchRecovery = { externalPath: ForestRelativePath; draftPath: ForestRelativePath };
type PublicationResult = { status: "saved" | "selection-unavailable" } | { status: "conflict"; recovery: BranchRecovery };
const stagedBody = (id: UUID) => `.meta/child-markdown-${id}.tmp`;
function recoveryPath(plan: PublishPlan, recoveryId: UUID) {
  const name = posix.basename(plan.path).replace(/\.(?:md|markdown)$/i, "");
  // A recovered update must also be visible when the Branch lives in a hidden child folder.
  return inside(plan.expectedBodyDigest ? "" : folderOf(plan.path), name + ".recovered-" + recoveryId + ".md");
}
class BranchBodyChanged extends Error {}
type ChildFolderMove = { from: ForestRelativePath; to: ForestRelativePath; identity?: FilesystemEntryIdentity; revision?: DirectoryFingerprint };

function validateFolder(path: unknown) {
  const folder = parseForestRelativePath(path);
  if (!/^_.+_childrens$/.test(posix.basename(folder))) throw new Error("Invalid assigned note folder");
  return folder;
}

export function childFolderMoves(value: unknown, from: ForestRelativePath, to: ForestRelativePath, kind: string): ChildFolderMove[] {
  if (value === undefined) return [];
  if (kind !== "file" || !Array.isArray(value)) throw new Error("Invalid pending child folder moves");
  return value.map(item => {
    const source = validateFolder(item?.from);
    const destination = validateFolder(item?.to);
    if (!equalPath(folderOf(source), folderOf(from)) || !equalPath(folderOf(destination), folderOf(to)) || equalPath(source, destination))
      throw new Error("Invalid pending child folder move");
    const identity = item.identity === undefined ? undefined : parseFilesystemEntryIdentity(item.identity);
    const revision = item.revision === undefined ? undefined : parseDirectoryFingerprint(item.revision);
    return { from: source, to: destination, identity, revision };
  });
}


export class ChildNotes {
  constructor(private files: ForestFiles, private storage: Pick<ForestRecords, "manifest" | "saveManifest">,
    private markdownAnchors: Pick<MarkdownAnchors, "publish" | "plan" | "refreshTags">, private readonly pendingMove: PendingMove) {}

  private async assignedFolder(forest: ForestManifestV1, note: NoteRecordV1) {
    const { anchor } = note;
    const parent = noteParent(note);
    let parentPath: string | undefined;
    let start = "";
    let name;
    if (parent.kind === "chat") {
      parentPath = `${chatDirectory}/${parent.id}.json`;
      const chat = await optionalRead(this.files, parentPath);
      if (!chat && !anchor) throw new Error("The parent conversation is unavailable");
      name = chat ? chatTitle(records.chat(JSON.parse(chat.toString("utf8")))) : "Conversation";
    } else if (parent.kind === "image") {
      parentPath = `${imageMetadataDirectory}/${parent.id}.json`;
      const data = await optionalRead(this.files, parentPath);
      if (!data) throw new Error("The parent image is unavailable");
      const image = parseImageRecord(JSON.parse(data.toString("utf8")));
      if (image.id !== parent.id || (image.storage === "user" && image.deleted)) throw new Error("The parent image is unavailable");
      if (image.storage === "user") this.pendingMove.assertAvailable(image.relativePath);
      start = image.storage === "user" ? folderOf(image.relativePath) : "";
      if (start && !await occupied(this.files, start)) start = "";
      name = posix.basename(image.relativePath);
    } else {
      const resource = forest.resources.find(item => item.resourceId === parent.id && item.kind === parent.kind);
      if ((!resource || resource.deleted) && !anchor) throw new Error("The parent file is unavailable");
      if (resource) parentPath = `.meta/${parent.kind}/${parent.id}.json`;
      const path = resource?.relativePath ?? (anchor && "source" in anchor ? anchor.source.relativePath : "");
      this.pendingMove.assertAvailable(path);
      start = folderOf(path);
      if (start && !await occupied(this.files, start)) start = "";
      name = posix.basename(path);
    }
    const metadata = parentPath && await optionalRead(this.files, parentPath);
    if (!metadata) parentPath = undefined;
    const existing = metadata && JSON.parse(metadata.toString("utf8")).childFolder;
    if (existing !== undefined) {
      const path = validateFolder(existing);
      if (!folderOf(path) || await occupied(this.files, folderOf(path))) return { parentPath, path };
    }
    const stem = "_" + safeLeaf(name);
    for (const suffix of ["", "-" + parent.id.slice(0, 8), "-" + parent.id]) {
      const path = inside(start, stem + suffix + "_childrens");
      if (!await occupied(this.files, path)) return { parentPath, path };
    }
    throw new Error("The child note folder is occupied");
  }

  private async publish(plan: PublishPlan): Promise<PublicationResult> {
    const current = await readChildNoteMetadata(this.files, plan.note.id);
    const parent = noteParent(plan.note);
    const recordedRecovery = plan.recoveryId && recoveryPath(plan, plan.recoveryId);
    const matchesPath = (path: string) => equalPath(path, plan.path) || !!recordedRecovery &&
      (equalPath(path, recordedRecovery) || current?.recovery?.externalPath === plan.path && current.recovery.draftPath === path);
    if (current?.deleted || (current && (!matchesPath(current.path) ||
        JSON.stringify(current.anchor) !== JSON.stringify(plan.note.anchor) ||
        current.parent.kind !== parent.kind || current.parent.id !== parent.id))) {
      throw new Error("The note identity is already assigned");
    }
    if (plan.expectedBodyDigest && !current) throw new Error("The note was removed");
    const forest = await this.storage.manifest();
    const entry = forest.resources.find(item => item.resourceId === plan.note.id);
    if ((entry && (!current || entry.kind !== "markdown" || !matchesPath(entry.relativePath) || entry.deleted)) ||
        forest.resources.some(item => !item.deleted && item.resourceId !== plan.note.id && equalPath(item.relativePath, plan.path))) {
      throw new Error("The note destination is already assigned");
    }
    if (plan.capture !== undefined) {
      const anchor = plan.note.anchor;
      const png = Buffer.from(plan.capture, "base64");
      if ((anchor?.kind !== "pdf-region" && anchor?.kind !== "image-region") || !validRegionPng(png)) {
        throw new Error("The region Anchor requires a PNG capture.");
      }
      await saveRegionCapture(this.files, anchor, png);
    }
    const bytes = Buffer.from(plan.note.body, "utf8");
    if (plan.markdown && !await this.markdownAnchors.publish(forest, plan.markdown)) {
      await this.retire(plan);
      return { status: "selection-unavailable" };
    }
    if (plan.childFolder) await this.files.directory(plan.childFolder);
    const conflict = !!recordedRecovery || !await this.placeBody(plan, bytes);
    const draftPath = conflict ? await this.preserveDraft(plan, bytes, forest) : undefined;
    const recovery = draftPath && { externalPath: plan.path, draftPath };
    const recoveredUpdate = !!recovery && plan.expectedBodyDigest !== undefined;
    const path = draftPath && !recoveredUpdate ? draftPath : plan.path;
    if (path !== plan.path && plan.markdown?.anchor.linkId) {
      await this.markdownAnchors.refreshTags(forest, plan.markdown.anchor.source.resourceId,
        new Map([[plan.markdown.anchor.linkId, path]]));
    }
    const external = recoveredUpdate ? await this.regularBody(plan.path) : undefined;
    const resource: ResourceRecord = {
      kind: "markdown", resourceId: plan.note.id, relativePath: path,
      revision: recoveredUpdate ? (external ? document(external, "markdown").revision : current!.revision) : revision(plan.note.body),
      parent, anchor: plan.note.anchor, title: recoveredUpdate ? current!.title : plan.note.title || undefined,
    };
    const record = { ...(current && JSON.parse(current.data.toString("utf8"))), ...resource, version: 1, note: true,
      ...(recovery && { recovery }) };
    if (current) await writeChanged(this.files, noteMetadataPath(plan.note.id), json(record));
    else await this.files.write(noteMetadataPath(plan.note.id), json(record), { createOnly: true });
    if (plan.parentPath && plan.childFolder) {
      const data = await optionalRead(this.files, plan.parentPath);
      if (data) {
        const parentRecord = JSON.parse(data.toString("utf8"));
        await writeChanged(this.files, plan.parentPath, json({ ...parentRecord, childFolder: plan.childFolder }));
      }
    }
    if (entry) Object.assign(entry, resource);
    else forest.resources.push(resource);
    await this.storage.saveManifest(forest);
    await this.retire(plan);
    return recovery ? { status: "conflict", recovery } : { status: "saved" };
  }

  private async regularBody(path: ForestRelativePath) {
    const entry = await this.files.statEntryIfPresent(path);
    if (entry?.isFile() && entry.nlink === 1n) return optionalRead(this.files, path);
  }

  private async placeBody(plan: PublishPlan, bytes: Buffer) {
    const entry = await this.files.statEntryIfPresent(plan.path);
    if (entry && (!entry.isFile() || (plan.identity ? filesystemEntryIdentity(entry) !== plan.identity : entry.nlink !== 1n))) return false;
    if (plan.identity) {
      const rawRevision = parseDocumentRevision("sha256:" + digest(bytes));
      if (!await this.files.publishStagedFile(stagedBody(plan.note.id), plan.path, rawRevision, plan.identity)) return false;
      return !!(await optionalRead(this.files, plan.path))?.equals(bytes);
    }
    const previous = await optionalRead(this.files, plan.path);
    if (previous?.equals(bytes)) return true;
    if (plan.expectedBodyDigest !== undefined) {
      if (!previous || digest(previous) !== plan.expectedBodyDigest ||
          document(previous, "markdown").encoding || !await this.files.documentMode(plan.path)) return false;
      try {
        await this.files.write(plan.path, bytes, { replaceDocument: true, beforeCommit: async () => {
          const body = await this.regularBody(plan.path);
          if (!body || digest(body) !== plan.expectedBodyDigest) throw new BranchBodyChanged();
        } });
      } catch (error) { if (error instanceof BranchBodyChanged) return false; throw error; }
      return true;
    }
    // Journals from before staged publication can identify a completed write only by its bytes.
    if (previous) return false;
    try { await this.files.write(plan.path, bytes, { createOnly: true }); }
    catch (error) { if ((error as NodeJS.ErrnoException).code === "EEXIST") return false; throw error; }
    return true;
  }

  private async preserveDraft(plan: PublishPlan, bytes: Buffer, forest: ForestManifestV1) {
    for (;;) {
      if (!plan.recoveryId) {
        plan.recoveryId = parseUuid(randomUUID());
        await this.files.write(pendingPath, json(plan));
      }
      const path = recoveryPath(plan, plan.recoveryId);
      const reserved = forest.resources.some(file => !file.deleted && file.resourceId !== plan.note.id && equalPath(file.relativePath, path));
      if (!reserved) {
        const previous = await this.files.statEntryIfPresent(path);
        if (previous?.isFile() && previous.nlink === 1n && (await optionalRead(this.files, path))?.equals(bytes)) return path;
        if (!previous) {
          try { await this.files.write(path, bytes, { createOnly: true }); return path; }
          catch (error) { if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error; }
        }
      }
      plan.recoveryId = undefined;
    }
  }

  private async retire(plan: PublishPlan) {
    if (plan.identity) {
      const stage = stagedBody(plan.note.id);
      const entry = await this.files.statIfPresent(stage);
      if (entry && filesystemEntryIdentity(entry) === plan.identity) await this.files.remove(stage, plan.identity);
    }
    await this.files.remove(pendingPath);
  }

  async recover() {
    const value = await readJournal(this.files, pendingPath) as Partial<PublishPlan> | null | undefined;
    if (value === undefined) return;
    if (value?.version !== 1) throw new Error("Invalid pending child note");
    const note = records.note(value.note);
    const path = parseForestRelativePath(value.path);
    const childFolder = value.expectedBodyDigest === undefined ? validateFolder(value.childFolder) : undefined;
    if ((childFolder && !equalPath(folderOf(path), childFolder)) || !/\.(md|markdown)$/i.test(path) ||
        (value.expectedBodyDigest !== undefined && !/^[a-f\d]{64}$/.test(value.expectedBodyDigest))) {
      throw new Error("Invalid pending note path");
    }
    const parent = noteParent(note);
    const directory = parent.kind === "chat" ? chatDirectory : parent.kind === "image" ? imageMetadataDirectory : `.meta/${parent.kind}`;
    const parentPath = `${directory}/${parent.id}.json`;
    if (value.parentPath !== undefined && value.parentPath !== parentPath) throw new Error("Invalid pending parent path");
    const markdown = value.markdown;
    if (markdown && (!isDeepStrictEqual(records.anchor(markdown.anchor), note.anchor) ||
        markdown.destination !== noteMetadataPath(note.id) || typeof markdown.text !== "string")) {
      throw new Error("Invalid pending Markdown Anchor transaction");
    }
    const identity = value.identity === undefined ? undefined : parseFilesystemEntryIdentity(value.identity);
    if (identity && value.expectedBodyDigest !== undefined) throw new Error("Invalid staged Branch update");
    const recoveryId = value.recoveryId === undefined ? undefined : parseUuid(value.recoveryId);
    await this.publish({ version: 1, note, path, childFolder, parentPath: value.parentPath, expectedBodyDigest: value.expectedBodyDigest,
      markdown, capture: value.capture, identity, recoveryId });
  }

  create(note: NoteRecordV1, capture?: Uint8Array) {
    return this.createDocument(note, "new", capture);
  }

  private async createDocument(note: NoteRecordV1, origin: "new" | "legacy", capture?: Uint8Array) {
    if (!note.body.trim() && !note.title?.trim()) throw new Error("Enter a note body");
    const forest = await this.storage.manifest();
    if (noteParent(note).id === note.id || forest.resources.some(item => item.resourceId === note.id) ||
        await occupied(this.files, noteMetadataPath(note.id)) || await occupied(this.files, `${chatDirectory}/${note.id}.json`) ||
        await occupied(this.files, `${imageMetadataDirectory}/${note.id}.json`))
      throw new Error("The note identity is already assigned");
    const folder = await this.assignedFolder(forest, note);
    const name = safeLeaf(note.title?.replace(/\.(md|markdown)$/i, "") || "Note");
    const candidates = ["", "-" + note.id.slice(0, 8), "-" + note.id];
    for (const suffix of candidates) {
      const path = inside(folder.path, name + suffix + ".md");
      this.pendingMove.assertAvailable(path);
      if (await occupied(this.files, path) || forest.resources.some(item => !item.deleted && equalPath(item.relativePath, path))) continue;
      const markdown = origin === "new" && note.anchor?.kind === "markdown-text"
        ? await this.markdownAnchors.plan(note.anchor, noteMetadataPath(note.id), path) : undefined;
      if (markdown) note = { ...note, anchor: markdown.anchor };
      const plan: PublishPlan = { version: 1, note, path, childFolder: folder.path, parentPath: folder.parentPath, markdown, capture: capture && Buffer.from(capture).toString("base64") };
      const stage = stagedBody(note.id);
      await this.files.write(stage, note.body);
      plan.identity = filesystemEntryIdentity(await this.files.stat(stage));
      try { await stageJournal(this.files, pendingPath, plan); }
      catch (error) { await this.files.remove(stage, plan.identity); throw error; }
      const result = await this.publish(plan);
      if (result.status === "selection-unavailable") throw new MarkdownCursorUnavailable("The Markdown document changed. Place the cursor again.");
      return;
    }
    throw new Error("The note filename is occupied");
  }

  async update(id: string, title: string, body: string) {
    const metadata = await readChildNoteMetadata(this.files, id);
    if (!metadata || metadata.deleted) throw new Error("Unknown or deleted note");
    this.pendingMove.assertAvailable(metadata.path);
    const previous = await this.files.read(metadata.path);
    await assertEditableMarkdown(this.files, metadata.path, previous);
    const note = records.note({ version: 1, id, anchor: metadata.anchor, parent: metadata.parent, title: title.trim() || undefined,
      body: markdownReplacement(previous, body) });
    const plan: PublishPlan = { version: 1, note, path: metadata.path, expectedBodyDigest: digest(previous) };
    await stageJournal(this.files, pendingPath, plan);
    const result = await this.publish(plan);
    if (result.status === "conflict") throw new Error(`The Markdown Document changed. Your edit was saved in ${result.recovery.draftPath}.`);
    return this.read(id);
  }

  async read(id: string): Promise<NoteRecordV1> {
    const metadata = await readChildNoteMetadata(this.files, id);
    if (metadata) return this.readPublished(id, metadata);
    const legacy = records.note(JSON.parse((await this.files.read(notePath(id))).toString("utf8")));
    if (legacy.id !== id) throw new Error("Note metadata ID differs from its filename");
    return legacy;
  }

  private async readPublished(id: string, metadata: NonNullable<Awaited<ReturnType<typeof readChildNoteMetadata>>>) {
    if (metadata.deleted) throw Object.assign(new Error("Unknown or deleted note"), { code: "ENOENT" });
    this.pendingMove.assertAvailable(metadata.path);
    const body = (await this.files.read(metadata.path)).toString("utf8");
    const relationship = metadata.anchor ? { anchor: metadata.anchor } : { parent: metadata.parent };
    return records.note({ version: 1, id, ...relationship, relativePath: metadata.path, body,
      ...(metadata.title ? { title: metadata.title } : {}) });
  }

  async list(forest: ForestManifestV1, warnings: string[]) {
    const notes: NoteRecordV1[] = [];
    for (const file of forest.resources) {
      if (file.kind !== "markdown" || file.deleted) continue;
      if (this.pendingMove.includes(file.relativePath)) continue;
      try {
        const id = file.resourceId;
        const metadata = await readChildNoteMetadata(this.files, id);
        if (!metadata || metadata.deleted || this.pendingMove.includes(metadata.path)) continue;
        notes.push(await this.readPublished(id, metadata));
        if (metadata.recovery) warnings.push(`Conflicting Markdown changes were preserved in ${metadata.recovery.externalPath} and ${metadata.recovery.draftPath}.`);
      } catch { warnings.push(`Unable to read ${file.relativePath}`); }
    }
    for (const file of await this.files.entries(legacyNotesDirectory)) {
      if (!file.name.endsWith(".json")) continue;
      try {
        const id = parseUuid(file.name.slice(0, -5));
        if (!forest.resources.some(resource => resource.resourceId === id)) notes.push(await this.read(id));
      } catch { warnings.push(`Unable to read ${legacyNotesDirectory}/${file.name}`); }
    }
    return notes;
  }

  async migrate() {
    for (const file of (await this.files.entries(legacyNotesDirectory)).sort((a, b) => a.name.localeCompare(b.name))) {
      if (!file.name.endsWith(".json")) continue;
      let note;
      let source;
      try {
        const id = parseUuid(file.name.slice(0, -5));
        source = notePath(id);
        note = records.note(JSON.parse((await this.files.read(source)).toString("utf8")));
        if (note.id !== id || !note.body.trim()) continue;
      } catch { continue; }
      const migrated = await readChildNoteMetadata(this.files, note.id);
      if (!migrated) {
        // Preserve existing tag identities and historical excerpts verbatim.
        // A migration must never insert a guessed tag into the Parent document.
        await this.createDocument(note, "legacy");
      }
      await this.files.directory(backupDirectory);
      const backup = `${backupDirectory}/${note.id}.json`;
      const original = await this.files.read(source);
      const saved = await optionalRead(this.files, backup);
      if (saved && !saved.equals(original)) throw new Error("Legacy note backup is occupied");
      if (!saved) await this.files.write(backup, original, { createOnly: true });
      await this.files.remove(source);
    }
  }

  private async fileParents(forest: ForestManifestV1, includeManaged = false) {
    const parents = forest.resources.filter(resource => !resource.deleted).map(resource => ({
      id: resource.resourceId,
      path: resource.relativePath,
      metaPath: `.meta/${resource.kind}/${resource.resourceId}.json`,
    }));
    for (const entry of await this.files.entries(imageMetadataDirectory)) {
      if (!entry.isFile() || entry.name === "index.json" || !entry.name.endsWith(".json")) continue;
      const metaPath = `${imageMetadataDirectory}/${entry.name}`;
      try {
        const image = parseImageRecord(JSON.parse((await this.files.read(metaPath)).toString("utf8")));
        if ((image.storage === "user" ? image.available !== false : includeManaged) && !image.deleted && entry.name === image.id + ".json")
          parents.push({ id: image.id, path: image.relativePath as ForestRelativePath, metaPath });
      } catch { /* Image discovery reports damaged records independently. */ }
    }
    return parents;
  }

  async planFolderMoves(forest: ForestManifestV1, from: ForestRelativePath, to: ForestRelativePath, kind: "file" | "folder") {
    const moves: ChildFolderMove[] = [];
    if (kind === "folder" || equalPath(folderOf(from), folderOf(to))) return moves;
    for (const parent of await this.fileParents(forest)) {
      if (!equalPath(parent.path, from)) continue;
      const metadata = await optionalRead(this.files, parent.metaPath);
      const assigned = metadata && JSON.parse(metadata.toString("utf8")).childFolder;
      if (assigned === undefined) continue;
      const source = validateFolder(assigned);
      if (!equalPath(folderOf(source), folderOf(from))) continue;
      const entry = await this.files.statIfPresent(source);
      if (!entry) continue;
      if (!entry.isDirectory()) throw new Error("The assigned child folder changed");
      const basename = posix.basename(source);
      const stem = basename.slice(0, -"_childrens".length);
      let destination;
      for (const name of [basename, stem + "-" + parent.id.slice(0, 8) + "_childrens", stem + "-" + parent.id + "_childrens"]) {
        const candidate = inside(folderOf(to), name);
        if (!moves.some(move => equalPath(move.to, candidate)) && !await occupied(this.files, candidate) &&
            !forest.resources.some(file => !file.deleted && atOrBelow(file.relativePath, candidate))) {
          destination = candidate;
          break;
        }
      }
      if (!destination) throw new Error("The destination is occupied by a child folder");
      moves.push({ from: source, to: destination, identity: filesystemEntryIdentity(entry) });
    }
    return moves;
  }

  relocate(path: ForestRelativePath, moves: ChildFolderMove[]) {
    return moves.reduce((name, move) => movedPath(name, move.from, move.to), path);
  }

  async refreshAfterMove(forest: ForestManifestV1, redirectParents: Set<string>, relocate: (path: ForestRelativePath) => ForestRelativePath,
    resolve: Parameters<typeof refreshAnchorPath>[1], lostFolders: readonly ForestRelativePath[] = []) {
    const resources = new Map(forest.resources.map(resource => [resource.resourceId, resource]));
    const links = new Map<string, Map<string, string>>();
    for (const id of redirectParents) links.set(id, new Map());
    for (const parent of await this.fileParents(forest, true)) {
      const { metaPath: path, id } = parent;
      const data = await optionalRead(this.files, path);
      if (!data) continue;
      const current = JSON.parse(data.toString("utf8"));
      const resource = resources.get(id);
      const previousAnchor = resource?.anchor ?? (current.anchor === undefined ? undefined : records.anchor(current.anchor));
      const anchor = previousAnchor && refreshAnchorPath(previousAnchor, resolve);
      if (resource && anchor) resource.anchor = anchor;
      if (anchor?.kind === "markdown-text" && anchor.linkId) {
        const targets = links.get(anchor.source.resourceId) ?? new Map<string, string>();
        targets.set(anchor.linkId, parent.path);
        links.set(anchor.source.resourceId, targets);
      }
      let childFolder;
      if (current.childFolder !== undefined) {
        const previous = validateFolder(current.childFolder);
        if (!lostFolders.some(path => equalPath(path, previous))) childFolder = relocate(previous);
      }
      if (anchor !== previousAnchor || childFolder !== current.childFolder) {
        await writeChanged(this.files, path, json({ ...current, ...(anchor && { anchor }), childFolder }));
      }
    }
    for (const [id, targets] of links) await this.markdownAnchors.refreshTags(forest, id, targets);
  }
}
