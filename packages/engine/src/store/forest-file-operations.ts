import { createHash, randomUUID } from "node:crypto";
import { extname, posix } from "node:path";
import { refreshAnchorPath, parseUuid, type ForestManifestV1, type ForestRelativePath, type ResourceRecord,
  type UUID } from "../shared/forest-contracts";
import type { ChatIndex } from "./chat-index";
import { childFolderMoves, type ChildNotes } from "./child-markdown-documents";
import { document } from "./document";
import { filesystemEntryIdentity, ForestFiles, missing } from "./files";
import type { ForestRecords } from "./forest-records";
import { json, readJournal, stageJournal } from "./forest-writes";
import type { MarkdownAnchors } from "./markdown-anchors";
import type { MarkdownDocuments } from "./markdown-documents";
import { atOrBelow, explorerPath, moveJournal, movePlan, movedPath, parseDirectoryFingerprint, refreshChatPaths,
  type MoveNodeEvidence, type MovePlacement, type PendingMove } from "./relocation";
import { resourceMetadataPath, writeResourceMetadata } from "./resource-metadata";
import { captureMoveImages, deleteUserImagesAt, imageResources, relocateUserImages } from "./user-images";

const uuid = () => parseUuid(randomUUID());
type EntryKind = "file" | "folder";
type EntryInfo = Awaited<ReturnType<ForestFiles["stat"]>>;
const matchingKind = (entry: EntryInfo, kind: EntryKind) => kind === "folder" ? entry.isDirectory() : entry.isFile();

export class ForestFileOperations {
  constructor(private readonly files: ForestFiles, private readonly storage: ForestRecords,
    private readonly chatIndex: ChatIndex, private readonly childNotes: ChildNotes,
    private readonly markdownAnchors: Pick<MarkdownAnchors, "removeDestination">,
    private readonly markdownDocuments: Pick<MarkdownDocuments, "create">, private readonly pendingMove: PendingMove) {}

  detachMarkdown(resource: ResourceRecord, destination: ForestRelativePath, previousRedirect?: string) {
    return this.relocateEntry(resource.relativePath, destination, "file", { id: resource.resourceId, previousRedirect });
  }

  async moveEntry(value: unknown, destination: unknown, kind: "file" | "folder") {
    const from = explorerPath(value);
    const folder = destination === "" ? "" : explorerPath(destination);
    const name = from.split("/").at(-1)!;
    const to = explorerPath(folder ? `${folder}/${name}` : name);
    if (folder && !(await this.files.stat(folder)).isDirectory()) throw new Error("Choose a destination folder");
    await this.relocateEntry(from, to, kind);
  }

  async renameFile(value: unknown, name: unknown) {
    const from = explorerPath(value);
    if (typeof name !== "string" || !name.trim() || name.includes("/")) throw new Error("Enter a single valid file name");
    const base = explorerPath(name.trim());
    const folder = from.split("/").slice(0, -1).join("/");
    const to = explorerPath(folder ? folder + "/" + base : base);
    const forest = await this.storage.manifest();
    for (const file of forest.resources) {
      if (!file.deleted && atOrBelow(file.relativePath, from)) {
        const extension = file.kind === "pdf" ? /\.pdf$/i : /\.(?:md|markdown)$/i;
        if (!extension.test(to)) throw new Error("Keep the file extension for a " + (file.kind === "pdf" ? "PDF" : "Markdown") + " source");
      }
    }
    await this.relocateEntry(from, to, "file");
  }

  private async relocateEntry(from: ReturnType<typeof explorerPath>, to: typeof from, kind: "file" | "folder",
    detachment?: { id: UUID; previousRedirect?: string }) {
    if (kind !== "file" && kind !== "folder") throw new Error("Invalid item type");
    if (from === to) return;
    this.pendingMove.assertAvailable(from, kind === "folder");
    this.pendingMove.assertAvailable(to, kind === "folder");
    const detach = detachment?.id;
    const detachedRevision = detach && await this.files.contentRevision(from);
    const entry = await this.files.stat(from);
    const entryIdentity = filesystemEntryIdentity(entry);
    const plan = movePlan({ from, to, kind, detach, detachedRevision, detachedIdentity: detach && entryIdentity, entryIdentity,
      detachedRedirect: detachment?.previousRedirect });
    if (!matchingKind(entry, kind)) throw new Error("The selected item changed");
    const caseChange = to.toLowerCase() === from.toLowerCase();
    const destination = await this.files.statIfPresent(to);
    if (destination && (!caseChange || filesystemEntryIdentity(destination) !== entryIdentity)) throw new Error("That destination is occupied");
    const forest = await this.storage.manifest();
    if (forest.resources.some(file => !file.deleted && atOrBelow(file.relativePath, to) && !atOrBelow(file.relativePath, from))) {
      throw new Error("The destination is reserved for an existing forest node");
    }
    await this.moveRecords(forest);
    const folders = await this.childNotes.planFolderMoves(forest, from, to, kind);
    const childFolders = detach ? folders : await Promise.all(folders.map(async folder => ({
      ...folder, revision: await this.directoryFingerprint(folder.from).catch(() => undefined),
    })));
    const forestIdentity = detach ? undefined : filesystemEntryIdentity(await this.files.stat(""));
    const entryRevision = detach ? undefined : await this.placementFingerprint(from, kind).catch(() => undefined);
    const unverifiedFolders = childFolders.filter(folder => folder.revision === undefined).map(folder => folder.from);
    if (kind === "folder" && entryRevision === undefined) unverifiedFolders.push(from);
    // Keep the original paths even if recovery already published the moved records.
    const sourceNodes = !detach && unverifiedFolders.length ? await this.captureSourceNodes(forest, unverifiedFolders) : undefined;
    const sourceImages = detach ? undefined : await captureMoveImages(this.files, from);
    await stageJournal(this.files, moveJournal, { ...plan, forestIdentity, entryRevision,
      sourceNodes, sourceImages, childFolders: childFolders.length ? childFolders : undefined });
    if (await this.recoverMove() === false) {
      throw new Error(detach ? "The detachment source or destination changed." : "The move source or destination changed.");
    }
  }

  async relocateRecoveredRecords(from: ForestRelativePath, to: ForestRelativePath, kind: EntryKind) {
    if (!await relocateUserImages(this.files, from, to)) throw new Error("The recovered Image changed");
    const forest = await this.storage.manifest();
    const relocate = (path: ForestRelativePath) => movedPath(path, from, to);
    await this.updateRelocatedRecords(forest, kind, relocate, []);
    await this.storage.saveManifest(forest);
  }

  private async updateRelocatedRecords(forest: ForestManifestV1, kind: EntryKind,
    relocate: (path: ForestRelativePath) => ForestRelativePath, lostFolders: ForestRelativePath[]) {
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
    const redirectParents = new Set<string>();
    for (const chat of chats) {
      const anchor = chat.reference?.anchor;
      if (anchor?.kind === "markdown-text" && anchor.redirectPath) redirectParents.add(anchor.source.resourceId);
      const updated = refreshChatPaths(chat, resolve);
      if (kind === "folder" && updated.folder) updated.folder = relocate(updated.folder);
      if (json(updated) !== json(chat)) await this.storage.saveChat(updated);
    }
    for (const note of notes) {
      if (!note.anchor) continue;
      const anchor = refreshAnchorPath(note.anchor, resolve);
      if (anchor !== note.anchor) await this.storage.saveLegacyNote({ ...note, anchor });
    }
    for (const record of anchors) {
      const anchor = refreshAnchorPath(record.anchor, resolve);
      if (anchor !== record.anchor) await this.storage.saveAnchor({ ...record, anchor });
    }
    await this.childNotes.refreshAfterMove(forest, redirectParents, relocate, resolve, lostFolders);
  }

  async moveChat(id: string, destination: unknown) {
    const folder = destination === "" ? undefined : explorerPath(destination);
    if (folder && !(await this.files.stat(folder)).isDirectory()) throw new Error("Choose a destination folder");
    const forest = await this.storage.manifest();
    const chat = await this.storage.chat(id);
    if (chat.reference) throw new Error("Only standalone chats can be moved between folders");
    if (chat.folder !== folder) {
      const next = { ...chat, folder };
      await this.storage.saveChat(next);
      await this.chatIndex.updated(forest, next);
    }
  }

  async createExplorerItem(destination: unknown, name: unknown, kind: unknown) {
    if (kind !== "file" && kind !== "folder") throw new Error("Invalid item type");
    if (typeof name !== "string" || !name.trim() || name.includes("/")) throw new Error("Enter a single valid name");
    const base = explorerPath(name.trim());
    const folder = destination === "" ? "" : explorerPath(destination);
    const filename = kind === "file" && !extname(base) ? base + ".md" : base;
    const path = explorerPath(folder ? folder + "/" + filename : filename);
    this.pendingMove.assertAvailable(path, kind === "folder");
    if (await this.files.exists(path)) throw new Error("That name is already in use");
    const forest = await this.storage.manifest();
    if (forest.resources.some(resource => !resource.deleted && atOrBelow(path, resource.relativePath) && atOrBelow(resource.relativePath, path))) {
      throw new Error("That name is reserved for a forest node");
    }
    if (kind === "folder") {
      await this.files.createDirectory(path);
      return;
    }
    if (/\.(md|markdown)$/i.test(path)) {
      await this.markdownDocuments.create(path, "");
      return;
    }
    await this.files.write(path, "", { createOnly: true });
    if (/\.pdf$/i.test(path)) {
      forest.resources.push({ kind: "pdf", resourceId: uuid(), relativePath: path, revision: document(Buffer.alloc(0), "pdf").revision });
      await this.storage.saveManifest(forest);
    }
  }

  async recoverMove(refreshSummaries = true) {
    const raw = await readJournal(this.files, moveJournal);
    if (raw === undefined) {
      this.pendingMove.clear();
      return;
    }
    const plan = movePlan(raw);
    const childFolders = childFolderMoves(raw && typeof raw === "object" && "childFolders" in raw ? raw.childFolders : undefined,
      plan.from, plan.to, plan.kind);
    const { from, to, kind, detach, detachedRevision, detachedIdentity, detachedRedirect } = plan;
    const copied = plan.forestIdentity !== undefined && filesystemEntryIdentity(await this.files.stat("")) !== plan.forestIdentity;
    const placements = [{ from, to }, ...childFolders];
    const pending = () => {
      this.pendingMove.hold(placements);
      return false;
    };
    if (detach) {
      const forest = await this.storage.manifest();
      const current = forest.resources.find(file => file.resourceId === detach);
      if (current?.kind !== "markdown" || (current.relativePath !== from && current.relativePath !== to)) {
        throw new Error("The pending detached Markdown Document changed");
      }
      if (current.deleted || !detachedRevision || !await this.files.relocateDetachedFile(from, to, detachedRevision, detachedIdentity)) {
        if (current.relativePath === to) {
          // The placement was already saved, but the destination no longer
          // holds that file. Keep its record from claiming the replacement.
          if (!current.deleted) {
            current.deleted = true;
            await this.storage.saveManifest(forest);
          }
          if (detachedRedirect) await this.markdownAnchors.removeDestination(detachedRedirect, resourceMetadataPath("markdown", detach));
        }
        await this.files.remove(moveJournal);
        return false;
      }
    } else {
      const result = await this.recoverPlacement(plan, copied, plan.sourceNodes);
      if (result !== "moved") {
        if (copied) return pending();
        if (result === "lost") await this.removeUnavailablePlacements(from, to);
        await this.files.remove(moveJournal);
        return false;
      }
    }
    const movedFolders: typeof childFolders = [];
    const lostFolders: ForestRelativePath[] = [];
    for (const folder of childFolders) {
      const placement = { from: folder.from, to: folder.to, kind: "folder" as const, entryIdentity: folder.identity, entryRevision: folder.revision };
      const result = await this.recoverPlacement(placement, copied, plan.sourceNodes);
      if (copied && result !== "moved") return pending();
      if (result === "moved") movedFolders.push(folder);
      if (result === "lost") {
        await this.removeUnavailablePlacements(folder.from, folder.to);
        lostFolders.push(folder.from, folder.to);
      }
    }
    const imagesRelocated = await relocateUserImages(this.files, from, to, plan.sourceImages).catch(error => {
      this.pendingMove.hold(placements);
      throw error;
    });
    if (!imagesRelocated) return pending();
    const forest = await this.storage.manifest();
    const relocate = (path: typeof from) => this.childNotes.relocate(movedPath(path, from, to), movedFolders);
    await this.updateRelocatedRecords(forest, kind, relocate, lostFolders);
    if (detach) {
      const resource = forest.resources.find(file => file.resourceId === detach)!;
      resource.parent = resource.anchor = undefined;
      await writeResourceMetadata(this.files, resource, true);
    }
    await this.storage.saveManifest(forest);
    if (detach && detachedRedirect) await this.markdownAnchors.removeDestination(detachedRedirect, resourceMetadataPath("markdown", detach));
    if (refreshSummaries) await this.chatIndex.list(forest);
    await this.files.remove(moveJournal);
    this.pendingMove.clear();
  }

  private async recoverPlacement(placement: MovePlacement, copied: boolean, sourceNodes?: MoveNodeEvidence[]) {
    const { from, to, kind, entryIdentity: identity, entryRevision: fingerprint } = placement;
    if (identity === undefined) {
      // A legacy journal has only the original path and destination.
      const source = await this.files.statIfPresent(from);
      const entry = source ?? await this.files.stat(to);
      if (!matchingKind(entry, kind)) throw new Error("The pending move entry changed");
      if (source) await this.files.move(from, to);
      return "moved";
    }
    const stat = (path: ForestRelativePath) => {
      const entry = this.files.statIfPresent(path);
      return copied ? entry.catch(() => null) : entry;
    };
    const destination = await stat(to);
    if (destination === null) return "blocked";
    const matches = async (path: ForestRelativePath, entry?: EntryInfo) => {
      if (!entry || !matchingKind(entry, kind)) return false;
      if (!copied) return filesystemEntryIdentity(entry) === identity;
      if (fingerprint !== undefined) return this.placementFingerprint(path, kind).then(current => current === fingerprint, () => undefined);
      if (kind !== "folder") return false;
      return sourceNodes === undefined ? this.matchesLegacyFolder(from, to, path) : this.matchesSourceNodes(from, path, sourceNodes);
    };
    const destinationMatches = await matches(to, destination);
    const caseOnlyName = to.toLowerCase() === from.toLowerCase();
    if (!caseOnlyName && destinationMatches && !copied) return "moved";
    const source = await stat(from);
    if (source === null) return "blocked";
    const caseChange = caseOnlyName && destination && source && filesystemEntryIdentity(source) === filesystemEntryIdentity(destination);
    if (!caseChange && destinationMatches && !copied) return "moved";
    // Without a full fingerprint, even one matching set of Nodes cannot establish which of two folders was moved.
    if (copied && fingerprint === undefined && source && destination && !caseChange) return "blocked";
    const sourceMatches = await matches(from, source);
    if (!caseChange && destinationMatches && sourceMatches === false) return "moved";
    if (!sourceMatches || !source) return "lost";
    const currentIdentity = filesystemEntryIdentity(source);
    if (destination && (!caseChange || filesystemEntryIdentity(destination) !== currentIdentity)) return "blocked";
    const directory = posix.dirname(to);
    if (directory !== "." && !(await this.files.statIfPresent(directory))?.isDirectory()) return "blocked";
    await this.files.move(from, to, currentIdentity);
    const moved = await this.files.statIfPresent(to);
    return moved && matchingKind(moved, kind) && filesystemEntryIdentity(moved) === currentIdentity ? "moved" : "lost";
  }

  private nodeRevision(kind: MoveNodeEvidence["kind"], path: ForestRelativePath) {
    if (kind !== "markdown") return this.files.contentRevision(path);
    return this.files.read(path).then(bytes => document(bytes, kind).revision);
  }

  private async captureSourceNodes(forest: ForestManifestV1, folders: ForestRelativePath[]) {
    const records = [...forest.resources.filter(record => !record.deleted), ...await imageResources(this.files)];
    const sourceNodes: MoveNodeEvidence[] = [];
    for (const { kind, revision: saved, relativePath } of records) {
      if (!folders.some(folder => atOrBelow(relativePath, folder))) continue;
      try {
        const revision = await this.nodeRevision(kind, relativePath);
        if (kind === "markdown" || revision === saved) sourceNodes.push({ kind, relativePath, revision });
      } catch (error) {
        if (!missing(error)) {
          if (kind === "image") throw error;
          return [];
        }
        sourceNodes.push({ kind, relativePath, revision: null });
      }
    }
    return sourceNodes;
  }

  private async matchesSourceNodes(from: ForestRelativePath, path: ForestRelativePath, sourceNodes: MoveNodeEvidence[]) {
    const nodes = sourceNodes.filter(node => atOrBelow(node.relativePath, from));
    let verified = false;
    for (const { kind, relativePath, revision } of nodes) {
      const candidate = movedPath(relativePath, from, path);
      try {
        if (revision === null) {
          if (await this.files.statIfPresent(candidate)) return false;
        } else {
          if (await this.nodeRevision(kind, candidate) !== revision) return false;
          verified = true;
        }
      } catch { return false; }
    }
    return verified;
  }

  private async matchesLegacyFolder(from: ForestRelativePath, to: ForestRelativePath, path: ForestRelativePath) {
    const forest = await this.storage.manifest();
    // A saved Document reserves the destination during staging. Image history
    // can predate the move, so destination Image records cannot prove a move.
    const records = forest.resources.filter(record => !record.deleted &&
      (atOrBelow(record.relativePath, from) || atOrBelow(record.relativePath, to)));
    const images = (await imageResources(this.files, { availableOnly: true })).filter(record => atOrBelow(record.relativePath, from));
    const sources = [...records, ...images];
    const evidence = new Map<ForestRelativePath, typeof sources>();
    for (const record of sources) {
      const previous = atOrBelow(record.relativePath, from) ? from : to;
      const candidate = movedPath(record.relativePath, previous, path);
      const group = evidence.get(candidate);
      if (group) group.push(record);
      else evidence.set(candidate, [record]);
    }
    let verified = false;
    for (const [candidate, recordsAtPath] of evidence) {
      const kind = recordsAtPath[0].kind;
      try {
        const revision = await this.nodeRevision(kind, candidate);
        if (!recordsAtPath.some(record => revision === record.revision)) return false;
        verified = true;
      } catch (error) {
        if (!missing(error)) return false;
      }
    }
    return verified;
  }

  placementFingerprint(path: string, kind: EntryKind, allowSpecial = false) {
    return kind === "file" ? this.files.contentRevision(path) : this.directoryFingerprint(path, allowSpecial);
  }

  private async directoryFingerprint(path: string, allowSpecial = false) {
    const hash = createHash("sha256");
    const visit = async (folder: string, prefix: string) => {
      const entries = await this.files.entries(folder);
      entries.sort((a, b) => a.name === b.name ? 0 : a.name < b.name ? -1 : 1);
      for (const entry of entries) {
        const relative = prefix + entry.name;
        const child = `${folder}/${entry.name}`;
        if (entry.isDirectory() && !entry.isSymbolicLink()) {
          hash.update(json(["folder", relative]));
          await visit(child, relative + "/");
        } else {
          const stat = await this.files.statChild(folder, entry.name);
          if (stat.isFile() && stat.nlink === 1n) {
            hash.update(json(["file", relative, await this.files.contentRevision(child)]));
          } else {
            if (!allowSpecial) throw new Error("Cannot verify the copied folder contents.");
            // Record the entry itself, never its target or contents. Metadata and
            // identity detect replacement or changes while deletion is pending.
            hash.update(json(["special", relative, [stat.dev, stat.ino, stat.mode, stat.nlink,
              stat.size, stat.mtimeNs, stat.ctimeNs].map(String)]));
          }
        }
      }
    };
    await visit(path, "");
    return parseDirectoryFingerprint("sha256:" + hash.digest("hex"));
  }

  private async removeUnavailablePlacements(from: ForestRelativePath, to: ForestRelativePath) {
    const forest = await this.storage.manifest();
    const records = forest.resources.filter(file => !file.deleted &&
      (atOrBelow(file.relativePath, from) || atOrBelow(file.relativePath, to)));
    if (records.length) {
      for (const file of records) file.deleted = true;
      await this.storage.saveManifest(forest);
    }
    await deleteUserImagesAt(this.files, from);
    await deleteUserImagesAt(this.files, to);
  }

  private async moveRecords(forest: ForestManifestV1) {
    const warnings: string[] = [];
    const [chats, notes, anchors] = await Promise.all([
      this.storage.listChats(forest, warnings),
      this.storage.listLegacyNotes(warnings),
      this.storage.listAnchors(warnings),
    ]);
    if (warnings.length) throw new Error("Resolve unreadable research records before moving forest items");
    return { chats, notes, anchors };
  }
}
