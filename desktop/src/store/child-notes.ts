import { createHash } from "node:crypto";
import { posix } from "node:path";
import {
  parseDocumentRevision, parseForestRelativePath, parseResourceRef, parseUuid,
  type ForestManifestV1, type ForestNodeRef, type ForestRelativePath, type NoteRecordV1, type PassageAnchorV1, type ResourceRecord, type UUID,
} from "../shared/forest-contracts";
import { chatTitle } from "../shared/chat-summary";
import { imageMetadataDirectory, parseImageRecord } from "../shared/image-records";
import { ForestFiles, missing } from "./files";
import { chatDirectory } from "./layout";
import { writeChanged } from "./resource-metadata";
import type { MarkdownAnchorPublication } from "./forest-store";
import { isDeepStrictEqual } from "node:util";
import { atOrBelow, movedPath, refreshAnchorPath } from "./relocation";
import * as records from "./records";

export const legacyNotesDirectory = ".meta/notes";
const backupDirectory = ".meta/notes-v1-backup";
const pendingPath = ".meta/child-note.pending.json";
const notePath = (id: string) => `${legacyNotesDirectory}/${parseUuid(id)}.json`;
export const noteMetadataPath = (id: string) => `.meta/markdown/${parseUuid(id)}.json`;
const json = (value: unknown) => JSON.stringify(value, null, 2) + "\n";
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
  };
}

type PublishPlan = {
  version: 1; note: NoteRecordV1; parentPath?: string; childFolder?: ForestRelativePath;
  path: ForestRelativePath; expectedBodyDigest?: string; markdown?: MarkdownAnchorPublication;
};
type ChildFolderMove = { from: ForestRelativePath; to: ForestRelativePath };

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
    return { from: source, to: destination };
  });
}

export class ChildNotes {
  constructor(private files: ForestFiles, private manifest: () => Promise<ForestManifestV1>,
    private saveManifest: (value: ForestManifestV1) => Promise<void>,
    private publishMarkdownAnchor: (forest: ForestManifestV1, publication: MarkdownAnchorPublication) => Promise<boolean>) {}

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
      start = image.storage === "user" ? folderOf(image.relativePath) : "";
      if (start && !await occupied(this.files, start)) start = "";
      name = posix.basename(image.relativePath);
    } else {
      const resource = forest.resources.find(item => item.resourceId === parent.id && item.kind === parent.kind);
      if ((!resource || resource.deleted) && !anchor) throw new Error("The parent file is unavailable");
      if (resource) parentPath = `.meta/${parent.kind}/${parent.id}.json`;
      const path = resource?.relativePath ?? (anchor && "source" in anchor ? anchor.source.relativePath : "");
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

  private async publish(plan: PublishPlan) {
    const current = await readChildNoteMetadata(this.files, plan.note.id);
    const parent = noteParent(plan.note);
    if (current?.deleted || (current && (!equalPath(current.path, plan.path) ||
        JSON.stringify(current.anchor) !== JSON.stringify(plan.note.anchor) ||
        current.parent.kind !== parent.kind || current.parent.id !== parent.id))) {
      throw new Error("The note identity is already assigned");
    }
    if (plan.expectedBodyDigest && !current) throw new Error("The note was removed");
    const forest = await this.manifest();
    const entry = forest.resources.find(item => item.resourceId === plan.note.id);
    if ((entry && (!current || entry.kind !== "markdown" || !equalPath(entry.relativePath, plan.path) || entry.deleted)) ||
        forest.resources.some(item => !item.deleted && item.resourceId !== plan.note.id && equalPath(item.relativePath, plan.path))) {
      throw new Error("The note destination is already assigned");
    }
    const bytes = Buffer.from(plan.note.body, "utf8");
    const previous = await optionalRead(this.files, plan.path);
    if (!previous?.equals(bytes)) {
      if (plan.expectedBodyDigest !== undefined) {
        if (!previous || digest(previous) !== plan.expectedBodyDigest) throw new Error("The note changed. Reopen the current version before editing.");
        await this.files.write(plan.path, bytes, { beforeCommit: async () => {
          if (digest(await this.files.read(plan.path)) !== plan.expectedBodyDigest) throw new Error("The note changed during save");
        } });
      } else {
        if (previous) throw new Error("The note destination is occupied");
        if (plan.markdown && !await this.publishMarkdownAnchor(forest, plan.markdown)) {
          await this.files.remove(pendingPath);
          return false;
        }
        if (plan.childFolder) await this.files.directory(plan.childFolder);
        await this.files.write(plan.path, bytes, { createOnly: true });
      }
    }
    const resource: ResourceRecord = {
      kind: "markdown", resourceId: plan.note.id, relativePath: plan.path, revision: revision(plan.note.body),
      parent, anchor: plan.note.anchor, title: plan.note.title || undefined,
    };
    const record = { ...(current && JSON.parse(current.data.toString("utf8"))), ...resource, version: 1, note: true };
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
    await this.saveManifest(forest);
    await this.files.remove(pendingPath);
    return true;
  }

  async recover() {
    const data = await optionalRead(this.files, pendingPath);
    if (!data) return;
    const value = JSON.parse(data.toString("utf8")) as Partial<PublishPlan>;
    if (value.version !== 1) throw new Error("Invalid pending child note");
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
    await this.publish({ version: 1, note, path, childFolder, parentPath: value.parentPath, expectedBodyDigest: value.expectedBodyDigest, markdown });
  }

  async create(note: NoteRecordV1, markdown?: MarkdownAnchorPublication) {
    if (!note.body.trim()) throw new Error("Enter a note body");
    const forest = await this.manifest();
    if (noteParent(note).id === note.id || forest.resources.some(item => item.resourceId === note.id) ||
        await occupied(this.files, noteMetadataPath(note.id)) || await occupied(this.files, `${chatDirectory}/${note.id}.json`) ||
        await occupied(this.files, `${imageMetadataDirectory}/${note.id}.json`))
      throw new Error("The note identity is already assigned");
    const folder = await this.assignedFolder(forest, note);
    const name = safeLeaf(note.title?.replace(/\.(md|markdown)$/i, "") || "Note");
    const candidates = ["", "-" + note.id.slice(0, 8), "-" + note.id];
    for (const suffix of candidates) {
      const path = inside(folder.path, name + suffix + ".md");
      if (await occupied(this.files, path) || forest.resources.some(item => !item.deleted && equalPath(item.relativePath, path))) continue;
      const plan: PublishPlan = { version: 1, note, path, childFolder: folder.path, parentPath: folder.parentPath, markdown };
      await this.files.write(pendingPath, json(plan), { createOnly: true });
      if (!await this.publish(plan)) throw new Error("The Markdown selection has changed. Select it again.");
      return;
    }
    throw new Error("The note filename is occupied");
  }

  async update(id: string, title: string, body: string) {
    const metadata = await readChildNoteMetadata(this.files, id);
    if (!metadata || metadata.deleted) throw new Error("Unknown or deleted note");
    const previous = await this.files.read(metadata.path);
    const note = records.note({ version: 1, id, anchor: metadata.anchor, parent: metadata.parent, title: title.trim() || undefined, body });
    const plan: PublishPlan = { version: 1, note, path: metadata.path, expectedBodyDigest: digest(previous) };
    await this.files.write(pendingPath, json(plan), { createOnly: true });
    await this.publish(plan);
    return this.read(id);
  }

  async read(id: string): Promise<NoteRecordV1> {
    const metadata = await readChildNoteMetadata(this.files, id);
    if (metadata) {
      if (metadata.deleted) throw Object.assign(new Error("Unknown or deleted note"), { code: "ENOENT" });
      const body = (await this.files.read(metadata.path)).toString("utf8");
      const relationship = metadata.anchor ? { anchor: metadata.anchor } : { parent: metadata.parent };
      return records.note({ version: 1, id, ...relationship, relativePath: metadata.path, body,
        ...(metadata.title ? { title: metadata.title } : {}) });
    }
    const legacy = records.note(JSON.parse((await this.files.read(notePath(id))).toString("utf8")));
    if (legacy.id !== id) throw new Error("Note metadata ID differs from its filename");
    return legacy;
  }

  async list(forest: ForestManifestV1, warnings: string[]) {
    const notes: NoteRecordV1[] = [];
    for (const file of forest.resources) {
      if (file.kind !== "markdown" || file.deleted) continue;
      try {
        if (await readChildNoteMetadata(this.files, file.resourceId)) notes.push(await this.read(file.resourceId));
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
      if (!migrated) await this.create(note);
      await this.files.directory(backupDirectory);
      const backup = `${backupDirectory}/${note.id}.json`;
      const original = await this.files.read(source);
      const saved = await optionalRead(this.files, backup);
      if (saved && !saved.equals(original)) throw new Error("Legacy note backup is occupied");
      if (!saved) await this.files.write(backup, original, { createOnly: true });
      await this.files.remove(source);
    }
  }

  private async fileParents(forest: ForestManifestV1) {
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
        if (image.storage === "user" && !image.deleted && image.available !== false && entry.name === image.id + ".json")
          parents.push({ id: image.id, path: image.relativePath, metaPath });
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
      if (!equalPath(folderOf(source), folderOf(from)) || !await occupied(this.files, source)) continue;
      const basename = posix.basename(source);
      const stem = basename.slice(0, -"_childrens".length);
      let destination;
      for (const name of [basename, stem + "-" + parent.id.slice(0, 8) + "_childrens", stem + "-" + parent.id + "_childrens"]) {
        const candidate = inside(folderOf(to), name);
        if (!moves.some(move => equalPath(move.to, candidate)) && !await occupied(this.files, candidate)) {
          destination = candidate;
          break;
        }
      }
      if (!destination) throw new Error("The destination is occupied by a child folder");
      moves.push({ from: source, to: destination });
    }
    return moves;
  }

  async moveFolders(moves: ChildFolderMove[]) {
    for (const { from, to } of moves) {
      if (await occupied(this.files, from)) {
        if (!(await this.files.stat(from)).isDirectory()) throw new Error("The assigned child folder changed");
        await this.files.move(from, to);
      } else if (!(await this.files.stat(to)).isDirectory()) throw new Error("The assigned child folder changed");
    }
  }

  relocate(path: ForestRelativePath, moves: ChildFolderMove[]) {
    return moves.reduce((name, move) => movedPath(name, move.from, move.to), path);
  }

  async refreshAfterMove(forest: ForestManifestV1, relocate: (path: ForestRelativePath) => ForestRelativePath,
    resolve: Parameters<typeof refreshAnchorPath>[1]) {
    const resources = new Map(forest.resources.map(resource => [resource.resourceId, resource]));
    for (const parent of await this.fileParents(forest)) {
      const { metaPath: path, id } = parent;
      const data = await optionalRead(this.files, path);
      if (!data) continue;
      const current = JSON.parse(data.toString("utf8"));
      const resource = resources.get(id);
      const previousAnchor = resource?.anchor ?? (current.anchor === undefined ? undefined : records.anchor(current.anchor));
      const anchor = previousAnchor && refreshAnchorPath(previousAnchor, resolve);
      if (resource && anchor) resource.anchor = anchor;
      const childFolder = current.childFolder === undefined ? undefined : relocate(validateFolder(current.childFolder));
      if (anchor !== previousAnchor || childFolder !== current.childFolder) {
        await writeChanged(this.files, path, json({ ...current, ...(anchor && { anchor }), childFolder }));
      }
    }
  }

  async preserveStagedNotes(forest: ForestManifestV1, from: string, staged: string, ids: Set<UUID>) {
    const moved = new Map<UUID, ForestRelativePath>();
    const folder = parseForestRelativePath("_Recovered notes_childrens");
    for (const resource of forest.resources) {
      if (resource.kind !== "markdown" || resource.deleted || !ids.has(resource.resourceId) || !atOrBelow(resource.relativePath, from)) continue;
      const note = await readChildNoteMetadata(this.files, resource.resourceId);
      if (!note) continue;
      const previous = await optionalRead(this.files, staged + resource.relativePath.slice(from.length));
      if (!previous) continue;
      await this.files.directory(folder);
      const path = inside(folder, resource.resourceId + ".md");
      const existing = await optionalRead(this.files, path);
      if (!existing) await this.files.write(path, previous, { createOnly: true });
      else if (!existing.equals(previous)) throw new Error("The recovered note path is occupied");
      ids.delete(resource.resourceId);
      moved.set(resource.resourceId, path);
      resource.relativePath = path;
      resource.revision = revision(previous.toString("utf8"));
    }
    if (!moved.size) return;
    for (const tree of forest.trees) {
      if (tree.root.kind !== "chat") tree.root.relativePath = moved.get(tree.root.resourceId) ?? tree.root.relativePath;
    }
    await this.refreshAfterMove(forest, path => path, ref => moved.get(ref.resourceId) ?? ref.relativePath);
  }
}
