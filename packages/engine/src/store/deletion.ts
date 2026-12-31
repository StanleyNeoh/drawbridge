import { markdownAnchorKey } from "../shared/markdown-anchors";
import { cascadeIdentity } from "./cascade-identity";
import { createHash, randomUUID } from "node:crypto";
import { parseForestRelativePath, parseUuid, referenceAt, type DeletionTarget, type ForestNodeRef, type PassageAnchorV1 } from "../shared/forest-contracts";
import { ForestRelationships, forestNodeKey as nodeKey } from "../shared/forest-relationships";
import { filesystemEntryIdentity, ForestFiles, missing, parseFilesystemEntryIdentity } from "./files";
import { chatDirectory } from "./layout";
import { noteMetadataPath, noteParent, readChildNoteMetadata } from "./child-markdown-documents";
import { readJournal, stageJournal } from "./forest-writes";
import type { ChatIndex } from "./chat-index";
import type { ForestRecords } from "./forest-records";
import { anchor as parseAnchor } from "./records";
import type { MarkdownAnchors } from "./markdown-anchors";
import { imageMetadataDirectory, managedImagePath, type ImageRecord } from "../shared/image-records";
import { readImageRecord, rebuildImageIndex, writeImageRecord } from "./managed-images";
import { readResourceMetadata, resourceDirectory } from "./resource-metadata";
import { imageExtension } from "./user-images";
import { atOrBelow, type PendingMove } from "./relocation";
import type { DeletionPlan } from "../shared/host-contracts";

export type { DeletionPlan } from "../shared/host-contracts";
export interface EntryDeletionPreview { version: string; research?: DeletionPlan }
const removalJournal = ".meta/remove-highlight.pending.json";
const digest = (bytes: string | Buffer) => createHash("sha256").update(bytes).digest("hex");

export class ResearchDeletion {
  constructor(private readonly files: ForestFiles, private readonly storage: ForestRecords,
    private readonly index: Pick<ChatIndex, "list">,
    private readonly markdown: Pick<MarkdownAnchors, "removeDestination">,
    private readonly pendingMove: PendingMove) {}

  async plan(value: DeletionTarget) {
    return (await this.linked(value)).preview;
  }

  planForEntry(path: string) { return this.planForEntries([path]); }

  planForEntries(paths: string[]) { return this.linked(undefined, paths); }

  async confirm(value: DeletionTarget, expected: DeletionPlan) {
    const { preview, entries } = await this.linked(value);
    if (!expected || expected.revision !== preview.revision || (["chats", "notes", "anchors", "files"] as const)
      .some(kind => JSON.stringify(expected[kind]) !== JSON.stringify(preview[kind]))) {
      throw new Error("The affected research changed. Review the removal again.");
    }
    if (!entries.length) throw new Error("This saved item has already been removed");
    await stageJournal(this.files, removalJournal, { version: 1, entries });
    await this.recover();
    if (preview.chats.length) await this.index.list(await this.storage.manifest());
  }

  remove(entries: unknown, stagedPaths: string[] = []) {
    return removeRecords(this.files, entries, this.finishRemoval, this.markdown, stagedPaths);
  }

  async cascadeStarted(entries: unknown, group: string[]) {
    if (!Array.isArray(entries)) throw new Error("Invalid pending record removal");
    const members = entries.filter(entry => group.includes(cascadeIdentity(entry)));
    return this.hasDeletedMember(members);
  }

  private async hasDeletedMember(entries: unknown) {
    if (!Array.isArray(entries)) throw new Error("Invalid pending record removal");
    const resources = new Set(entries.filter(entry => entry?.kind === "markdown" || entry?.kind === "pdf")
      .map(entry => parseUuid(entry.id)));
    if ((await this.storage.manifest()).resources.some(resource => resources.has(resource.resourceId) && resource.deleted)) return true;
    for (const entry of entries) {
      if (entry?.kind === "markdown" || entry?.kind === "pdf") {
        const record = await readResourceMetadata(this.files, entry.kind, parseUuid(entry.id)).catch(error => {
          if (!missing(error)) throw error;
        });
        if (record?.deleted) return true;
      } else if (entry?.kind === "images") {
        const image = await readImageRecord(this.files, parseUuid(entry.id)).catch(error => {
          if (!missing(error)) throw error;
        });
        if (image?.deleted) return true;
      } else if (entry?.kind === "notes" && entry.noteFile) {
        const note = await readChildNoteMetadata(this.files, parseUuid(entry.id)).catch(error => {
          if (!missing(error)) throw error;
        });
        if (note?.deleted) return true;
      }
    }
    return false;
  }

  async recover() {
    const pending = await readJournal(this.files, removalJournal) as { version?: unknown; entries?: unknown } | null | undefined;
    if (pending === undefined) return;
    if (pending?.version !== 1) throw new Error("Invalid pending research removal");
    await this.remove(pending.entries);
    await this.files.remove(removalJournal);
  }

  private async linked(value?: DeletionTarget, entryPaths?: string[]) {
    const warnings: string[] = [];
    const forest = await this.storage.manifest();
    const images = await this.images(warnings);
    if (entryPaths && warnings.length) {
      // An empty directory cannot contain unidentified Image bytes, but a registered
      // Node can still refer to a missing file beneath it and must remain protected.
      const unrelated = !forest.resources.some(resource => !resource.deleted && entryPaths.some(path => atOrBelow(resource.relativePath, path))) &&
        !images.some(image => entryPaths.some(path => atOrBelow(image.relativePath, path)));
      const empty = unrelated && (await Promise.all(entryPaths.map(async path => {
        try {
          const before = await this.files.stat(path);
          if (!before.isDirectory() || (await this.files.entries(path)).length) return false;
          const after = await this.files.stat(path);
          return after.isDirectory() && filesystemEntryIdentity(before) === filesystemEntryIdentity(after) &&
            before.mtimeNs === after.mtimeNs && before.ctimeNs === after.ctimeNs;
        } catch { return false; }
      }))).every(Boolean);
      if (!empty) throw new Error(`Resolve unreadable research records before deleting: ${warnings.join("; ")}.`);
      return { preview: { chats: [], notes: [], files: [], anchors: [], revision: digest(JSON.stringify([])) }, entries: [] };
    }
    if (entryPaths &&
        !forest.resources.some(resource => !resource.deleted && entryPaths.some(path => atOrBelow(resource.relativePath, path))) &&
        !images.some(image => entryPaths.some(path => atOrBelow(image.relativePath, path)))) {
      return { preview: { chats: [], notes: [], files: [], anchors: [], revision: digest(JSON.stringify([])) }, entries: [] };
    }
    const chats = await this.storage.listChats(forest, warnings);
    const notes = await this.storage.listLegacyNotes(warnings);
    const anchors = await this.storage.listAnchors(warnings);
    if (warnings.length) throw new Error("Resolve unreadable research records before deleting linked research.");

    const target = entryPaths ? undefined
      : value && "id" in value ? { kind: value.kind, id: parseUuid(value.id) } : parseAnchor(value);
    const location = target && !("id" in target) ? locationKey(target) : undefined;
    const resourceIds = new Set<string>(forest.resources.map(resource => resource.resourceId));
    const imagePathKey = (image: ImageRecord) => JSON.stringify([process.platform === "win32" ? image.relativePath.toLowerCase()
      : image.relativePath, image.revision]);
    const activeImagePaths = new Set(images.filter(image => image.storage === "user" && image.available !== false).map(imagePathKey));
    const nodes: Node[] = [
      ...chats.map(chat => ({ node: { kind: "chat" as const, id: chat.id }, entry: "chats" as const, ...chat.reference })),
      ...notes.flatMap(note => resourceIds.has(note.id) ? [] : [{
        node: { kind: "markdown" as const, id: note.id }, entry: "notes" as const, parent: noteParent(note), anchor: note.anchor,
      }]),
      ...forest.resources.flatMap(file => file.deleted || file.kind === "image" ? [] : [{
        node: { kind: file.kind, id: file.resourceId }, entry: file.kind, parent: file.parent, anchor: file.anchor,
        path: file.relativePath, expectedDigest: file.kind === "pdf" ? file.revision.slice(7) : undefined,
      }]),
      ...images.map(image => ({
        node: { kind: "image" as const, id: image.id }, entry: "images" as const, parent: image.parent, anchor: image.anchor,
        path: image.relativePath, expectedDigest: image.revision.slice(7),
        shadowed: image.storage === "user" && image.available === false && activeImagePaths.has(imagePathKey(image)),
      })),
    ];
    const relationships = new ForestRelationships(nodes);
    const selected = new Set<Node>();
    const covered = new Map<Node, NonNullable<Removal["content"]>>();
    for (const node of nodes) {
      const nodePath = node.path;
      if (nodePath && entryPaths?.some(path => atOrBelow(nodePath, path))) {
        const content = await this.content(node);
        if (content) {
          selected.add(node);
          covered.set(node, content);
        }
      }
      if (target && "id" in target && target.id === node.node.id &&
          (target.kind === "conversation" && node.entry === "chats" ||
           target.kind === "note" && (node.entry === "notes" || node.entry === "markdown" &&
             await readChildNoteMetadata(this.files, node.node.id)) ||
           target.kind === "image" && node.entry === "images")) selected.add(node);
      if (location && node.anchor && locationKey(node.anchor) === location) selected.add(node);
    }
    // Each selected node applies the same rule to its direct children.
    for (const node of selected) {
      for (const child of relationships.childrenOf(node.node)) selected.add(child);
    }
    const deleted = new Set([...selected].map(node => nodeKey(node.node)));
    const removedChats = chats.filter(chat => deleted.has(nodeKey({ kind: "chat", id: chat.id })));
    if (removedChats.some(chat => chat.turns.some(turn => turn.attempt.status === "running" || turn.attempt.status === "queued"))) {
      throw new Error("Cancel the running conversation before deleting it.");
    }
    const visible = [...selected].filter(node => !covered.has(node));
    for (const node of visible) {
      if (node.entry === "markdown") node.note = !!await readChildNoteMetadata(this.files, node.node.id);
    }
    const preview = {
      chats: removedChats.map(chat => chat.id).sort(),
      notes: visible.filter(node => node.note || node.entry === "notes").map(node => node.node.id).sort(),
      files: visible.flatMap(({ node, path, note }) => path && !note && node.kind !== "chat" ? [{ kind: node.kind, id: node.id, path }] : [])
        .sort((left, right) => left.id.localeCompare(right.id)),
      anchors: anchors.filter(mark => target?.kind === "highlight" && mark.id === target.id ||
        location && locationKey(mark.anchor) === location || deleted.has(nodeKey(referenceAt(mark.anchor).parent)))
        .map(mark => mark.id).sort(),
    };
    const entries: Removal[] = [];
    for (const node of [...selected].sort((left, right) => nodeKey(left.node).localeCompare(nodeKey(right.node)))) {
      if (node.path && this.pendingMove.includes(node.path)) {
        throw new Error("An affected Forest Node's move is still pending");
      }
      const entry = await this.record(node.entry, node.node.id, node.anchor);
      if (node.path) {
        entry.content = covered.get(node) ?? await this.content(node);
        entry.covered = covered.has(node);
      }
      entries.push(entry);
    }
    for (const id of preview.anchors) entries.push(await this.record("anchors", id));
    return { preview: { ...preview, revision: digest(JSON.stringify(entries)) }, entries };
  }

  private async images(warnings: string[]) {
    const result: ImageRecord[] = [];
    const records = await this.files.entries(imageMetadataDirectory).catch(error => {
      if (missing(error)) return [];
      throw error;
    });
    for (const record of records) {
      if (!record.isFile() || record.name === "index.json" || !record.name.endsWith(".json")) continue;
      try {
        const image = await readImageRecord(this.files, parseUuid(record.name.slice(0, -5)));
        if (!image.deleted && (image.storage === "user" || image.parent || image.explorerVisible)) {
          result.push({ ...image, anchor: image.anchor && parseAnchor(image.anchor) });
        }
      } catch { warnings.push(`Unable to read ${record.name}`); }
    }
    return result;
  }

  private async content(node: Node): Promise<Removal["content"]> {
    if (!node.path || node.shadowed) return;
    try {
      const stat = await this.files.stat(node.path);
      if (!stat.isFile()) return;
      const hash = digest(await this.files.read(node.path));
      if (node.expectedDigest && hash !== node.expectedDigest) return;
      return { path: node.path, digest: hash, identity: filesystemEntryIdentity(stat) };
    } catch (error) { if (!missing(error)) throw error; }
  }

  private async record(kind: Removal["kind"], id: string, anchor?: PassageAnchorV1) {
    const entry: Removal = { kind, id, digest: "" };
    const path = fileOf(entry);
    entry.digest = digest(await this.files.read(path));
    if (anchor?.kind === "markdown-text") {
      const key = markdownAnchorKey(anchor);
      if (key) entry.redirect = { path: key, sourceId: anchor.source.resourceId, destination: path };
    }
    return entry;
  }

  private finishRemoval = async (chatIds: Set<string>, resourceIds: Set<string>) => {
    if (!chatIds.size && !resourceIds.size) return;
    const forest = await this.storage.manifest();
    const trees = forest.trees.filter(tree => tree.root.kind === "chat" ? !chatIds.has(tree.root.chatId)
      : !resourceIds.has(tree.root.resourceId));
    const resources = forest.resources.filter(resource => !resource.deleted && resourceIds.has(resource.resourceId));
    for (const resource of resources) resource.deleted = true;
    if (resources.length || trees.length !== forest.trees.length) await this.storage.saveManifest({ ...forest, trees });
  };
}

type Node = { node: ForestNodeRef; entry: Removal["kind"]; parent?: ForestNodeRef; anchor?: PassageAnchorV1;
  path?: string; expectedDigest?: string; note?: boolean; shadowed?: boolean };

// Source paths and capture IDs can change while the referenced passage remains the same.
export function locationKey(anchor: PassageAnchorV1) {
  if (anchor.kind === "markdown-text" && markdownAnchorKey(anchor)) return JSON.stringify([anchor.kind, anchor.source.resourceId, markdownAnchorKey(anchor)]);
  const source = "source" in anchor ? anchor.source.resourceId : [anchor.chatId, anchor.messageId];
  const range = "text" in anchor ? [anchor.text.from, anchor.text.to, anchor.text.quote] : undefined;
  const page = "pageIndex" in anchor ? anchor.pageIndex : undefined;
  const box = "region" in anchor ? [anchor.region.x, anchor.region.y, anchor.region.width, anchor.region.height] : undefined;
  return JSON.stringify([anchor.kind, source, anchor.revision, page, range, box, anchor.kind === "pdf-text" ? anchor.extractionVersion : undefined]);
}

const directories = { chats: chatDirectory, notes: ".meta/notes", anchors: ".meta/anchors",
  markdown: resourceDirectory("markdown"), pdf: resourceDirectory("pdf"), images: imageMetadataDirectory };
type Removal = { kind: keyof typeof directories; id: string; digest: string; noteFile?: { path: string; digest: string };
  content?: { path: string; digest: string; identity: string }; covered?: boolean;
  redirect?: { path: string; sourceId: string; destination: string } };
const fileOf = (entry: Removal) => `${directories[entry.kind]}/${parseUuid(entry.id)}.json`;

type FinishRemoval = (chatIds: Set<string>, resourceIds: Set<string>) => Promise<void>;
type MarkdownCleanup = Pick<MarkdownAnchors, "removeDestination">;
async function removeRecords(files: ForestFiles, entries: unknown, finish: FinishRemoval, markdown: MarkdownCleanup, stagedPaths: string[]) {
  if (!Array.isArray(entries)) throw new Error("Invalid pending record removal");
  for (const entry of entries) {
    if (!entry || !Object.hasOwn(directories, entry.kind) || !/^[a-f0-9]{64}$/.test(entry.digest)) throw new Error("Invalid pending record removal");
    parseUuid(entry.id);
  }
  const deletedMarkdown = new Set(entries.filter(entry => entry.kind === "markdown" || entry.noteFile).map(entry => entry.id));
  const deletedChats = new Set<string>();
  const deletedResources = new Set<string>();
  let imagesChanged = false;
  for (const entry of entries) {
    const name = fileOf(entry);
    if (entry.kind === "markdown" || entry.kind === "pdf" || entry.kind === "images") {
      await removeFileNode(files, entry, markdown, deletedMarkdown, stagedPaths);
      if (entry.kind === "images") imagesChanged = true;
      deletedResources.add(entry.id);
      continue;
    }
    if (entry.redirect) {
      const expected = entry.kind === "notes" && entry.noteFile ? noteMetadataPath(entry.id) : fileOf(entry);
      if (entry.redirect.destination !== expected) throw new Error("Invalid pending redirect removal");
      try {
        const bytes = await files.read(expected);
        const tombstone = entry.kind === "notes" && entry.noteFile && JSON.parse(bytes.toString("utf8")).deleted === true;
        if (!tombstone && digest(bytes) !== entry.digest) throw new Error("A record changed during removal");
      } catch (error) { if (!missing(error)) throw error; }
      if (entry.noteFile) {
        try {
          if (digest(await files.read(parseForestRelativePath(entry.noteFile.path))) !== entry.noteFile.digest) {
            throw new Error("A note file changed during removal");
          }
        } catch (error) { if (!missing(error)) throw error; }
      }
      await markdown.removeDestination(entry.redirect.path, expected, parseUuid(entry.redirect.sourceId),
        !deletedMarkdown.has(entry.redirect.sourceId));
    }
    if (entry.kind === "notes" && entry.noteFile !== undefined) {
      await removeChildNote(files, entry);
      continue;
    }
    if (entry.kind === "chats") deletedChats.add(entry.id);
    try {
      if (digest(await files.read(name)) !== entry.digest) throw new Error("A record changed during removal");
      await files.remove(name);
    } catch (error) { if (!missing(error)) throw error; }
  }
  await finish(deletedChats, deletedResources);
  if (imagesChanged) await rebuildImageIndex(files);
}

async function removeFileNode(files: ForestFiles, entry: Removal, markdown: MarkdownCleanup,
  deletedMarkdown: Set<string>, stagedPaths: string[]) {
  const name = fileOf(entry);
  const metadata = await files.read(name).catch(error => { if (!missing(error)) throw error; });
  const id = parseUuid(entry.id);
  const image = entry.kind === "images" && metadata ? await readImageRecord(files, id) : undefined;
  const managed = image?.storage === "managed";
  if (!metadata) {
    if (entry.kind === "images") return;
    throw new Error("A Forest Node record disappeared during removal");
  }
  const saved = JSON.parse(metadata.toString("utf8"));
  if (saved.deleted === true && !managed) return;
  if (!saved.deleted && digest(metadata) !== entry.digest) throw new Error("A Forest Node record changed during removal");
  if (entry.redirect) {
    if (entry.redirect.destination !== name) throw new Error("Invalid pending redirect removal");
    await markdown.removeDestination(entry.redirect.path, name, parseUuid(entry.redirect.sourceId),
      !deletedMarkdown.has(entry.redirect.sourceId));
  }
  if (managed && !image.deleted) {
    // Record progress before removing bytes so recovery can finish the cascade.
    await writeImageRecord(files, { ...image, deleted: true });
  }
  if (entry.content) {
    const path = managed ? managedImagePath(id) : parseForestRelativePath(entry.content.path);
    if (entry.content.path !== path || saved.relativePath !== path || !/^[a-f0-9]{64}$/.test(entry.content.digest)) {
      throw new Error("Invalid pending Forest Node file removal");
    }
    const identity = parseFilesystemEntryIdentity(entry.content.identity);
    // Explorer stages this file or its containing folder before applying the cascade.
    if (!entry.covered || !stagedPaths.some(stagedPath => atOrBelow(path, stagedPath))) {
      const current = await files.statIfPresent(path);
      if (current?.isFile() && (managed || filesystemEntryIdentity(current) === identity)) {
        const currentIdentity = filesystemEntryIdentity(current);
        const bytes = await files.read(path);
        if (currentIdentity === identity && digest(bytes) === entry.content.digest) {
          await files.remove(path, currentIdentity);
        } else if (managed) {
          // Managed Image files live under metadata, so publish later edits in the Forest.
          await files.move(path, `Recovered image-${randomUUID()}${imageExtension(bytes) ?? ".bin"}`, currentIdentity);
        }
        // A changed user file remains at its original path and is rediscovered as a Root Node.
      }
    }
  }
  if (managed) {
    // Older Forests may still hold the original screenshot used by migration.
    const legacy = `.meta/screenshots/${id}.png`;
    const bytes = await files.read(legacy).catch(error => { if (!missing(error)) throw error; });
    if (bytes && digest(bytes) === image.revision.slice(7)) await files.remove(legacy);
  } else if (image?.storage === "user") {
    await writeImageRecord(files, { ...image, deleted: true, available: false });
  }
}

async function removeChildNote(files: ForestFiles, entry: Removal) {
  const file = entry.noteFile!;
  const path = parseForestRelativePath(file.path);
  if (!/^[a-f0-9]{64}$/.test(file.digest)) throw new Error("Invalid pending note removal");
  const metadata = await readChildNoteMetadata(files, entry.id);
  if (metadata?.deleted) return;
  if (!metadata || metadata.path !== path || digest(metadata.data) !== entry.digest) {
    throw new Error("A note record changed during removal");
  }
  try {
    if (digest(await files.read(path)) !== file.digest) throw new Error("A note file changed during removal");
    await files.remove(path);
  } catch (error) { if (!missing(error)) throw error; }
  // The forest manifest still references this resource ID. Retain its tombstone
  // so recovery can distinguish a completed removal from a missing record.
  await files.write(noteMetadataPath(entry.id), JSON.stringify({
    ...JSON.parse(metadata.data.toString("utf8")), deleted: true,
  }, null, 2) + "\n");
}
