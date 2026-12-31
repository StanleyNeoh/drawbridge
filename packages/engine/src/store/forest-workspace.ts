import { summarizeChat, type ChatSummary } from "../shared/chat-summary";
import { parseForestRelativePath } from "../shared/forest-contracts";
import type { DocumentRevision, UUID } from "../shared/forest-contracts";
import type { ImageRecord } from "../shared/image-records";
import { projectForestSearch } from "../research/discovery/search";
import type { ChildNotes } from "./child-markdown-documents";
import type { ChatIndex } from "./chat-index";
import { document } from "./document";
import type { ForestFiles } from "./files";
import { rebuildLinks, rebuildResourceIndexes, rootEntries } from "./forest-indexes";
import type { ForestRecords } from "./forest-records";
import { json } from "./forest-writes";
import { explorerManagedImages, readImageRecord } from "./managed-images";
import { missing } from "./files";
import type { PendingMove } from "./relocation";
import { reconcile, type ObservedResource } from "./resources";
import { imageFilename, observeUserImage, reconcileUserImages, type ObservedImage } from "./user-images";

export class ForestWorkspace {
  private unavailableDocuments?: Set<UUID>;
  private visibleImages = new Map<UUID, ImageRecord>();
  private markdown = new Map<DocumentRevision, string>();
  private searchIndex?: { revision: number; search: ReturnType<typeof projectForestSearch> };

  constructor(private readonly files: ForestFiles, private readonly records: ForestRecords,
    private readonly childNotes: Pick<ChildNotes, "list">, private readonly chatIndex: ChatIndex,
    private readonly pendingMove: PendingMove) {}

  async snapshot() {
    const workspace = await this.collect();
    const chats = await this.records.listChats(workspace.forest, workspace.warnings);
    await this.refreshIndexes(workspace, chats.map(summarizeChat));
    return { ...workspace, chats };
  }

  async explorerSnapshot() {
    const workspace = await this.collectWithSummaries();
    const links = await this.refreshIndexes(workspace, workspace.chats);
    return { ...workspace, links };
  }

  async collectWithSummaries() {
    const workspace = await this.collect();
    return { ...workspace, chats: await this.chatIndex.list(workspace.forest, workspace.warnings) };
  }

  async discoveryDocuments() {
    const snapshot = await this.collectWithSummaries();
    return { ...snapshot, markdown: this.markdown };
  }

  async searchProjection(revision: number) {
    if (this.searchIndex?.revision === revision) return this.searchIndex.search;
    // Normal session open reconciles the Forest before Search is exposed. Direct Store
    // callers can also search a freshly opened folder.
    if (!this.unavailableDocuments) await this.collect();
    const forest = await this.records.manifest();
    const availableResourceIds = forest.resources.filter(file => !file.deleted && !this.pendingMove.includes(file.relativePath)
      && !this.unavailableDocuments!.has(file.resourceId)).map(file => file.resourceId);
    const warnings: string[] = [];
    const chats = await this.records.listChats(forest, warnings);
    const images = new Map(this.visibleImages);
    for (const tree of forest.trees) {
      if (tree.root.kind !== "image" || images.has(tree.root.resourceId)) continue;
      try {
        const image = await readImageRecord(this.files, tree.root.resourceId);
        if (!image.deleted && image.storage === "user" && !this.pendingMove.includes(image.relativePath)) images.set(image.id, image);
      } catch (error) {
        if (!missing(error)) warnings.push("Unable to read Image");
      }
    }
    // Reuse the text already decoded during reconciliation. Only a local edit
    // since that snapshot requires another read, and only at the saved revision.
    const available = new Set(availableResourceIds);
    const markdown = new Map<DocumentRevision, string>();
    for (const file of forest.resources) {
      if (file.kind !== "markdown" || !available.has(file.resourceId)) continue;
      const cached = this.markdown.get(file.revision);
      if (cached !== undefined) { markdown.set(file.revision, cached); continue; }
      try {
        const read = document(await this.files.read(file.relativePath), file.kind);
        if (read.revision !== file.revision) warnings.push("Markdown changed during Search.");
        else if (typeof read.content === "string" && read.encoding !== "binary") markdown.set(read.revision, read.content);
      } catch { warnings.push("Unable to read " + file.relativePath); }
    }
    this.markdown = markdown;
    const search = projectForestSearch({ forest, chats, images: [...images.values()], availableResourceIds, markdown });
    // An incomplete read can be shown for this request, but must be retried.
    if (!warnings.length) this.searchIndex = { revision, search };
    return search;
  }

  private async refreshIndexes(workspace: Awaited<ReturnType<ForestWorkspace["collect"]>>, chats: ChatSummary[]) {
    const available = new Set(workspace.availableResourceIds);
    const resources = workspace.forest.resources;
    const visible = resources.filter(item => available.has(item.resourceId));
    await rebuildResourceIndexes(this.files, visible);
    const children = rootEntries(workspace.folders, workspace.otherFiles, visible, workspace.images, chats);
    if (json(children) !== json(workspace.forest.children)) {
      await this.records.saveChildren(children);
      workspace.forest.children = children;
    }
    return rebuildLinks(this.files, chats, workspace.notes, resources, workspace.images);
  }

  private async collect() {
    const forest = await this.records.manifest();
    const warnings: string[] = this.records.recoveryWarning ? [this.records.recoveryWarning] : [];
    if (this.pendingMove.active) warnings.push("A copied Forest has a pending move whose original placement could not be verified.");
    const pending = (path: string) => this.pendingMove.includes(path);
    const files: ObservedResource[] = [];
    const markdown = new Map<DocumentRevision, string>();
    const foundImages: ObservedImage[] = [];
    const folders: string[] = [];
    const otherFiles: string[] = [];
    const visit = async (dir: string) => {
      let entries;
      try { entries = await this.files.entries(dir); }
      catch { warnings.push(`Unable to list ${dir || "."}`); return; }
      for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
        if (entry.isSymbolicLink() || (entry.isDirectory() && (
          (!dir && /^\.(meta|chats)$/i.test(entry.name)) || /^\.(git|hg|svn)$/i.test(entry.name)
        ))) continue;
        const path = dir ? dir + "/" + entry.name : entry.name;
        try {
          const relativePath = parseForestRelativePath(path);
          if (entry.isDirectory()) { folders.push(relativePath); await visit(path); continue; }
          if (!entry.isFile() || pending(path)) continue;
          if (imageFilename(relativePath)) { foundImages.push(await observeUserImage(this.files, relativePath)); continue; }
          if (!/\.(md|markdown|pdf)$/i.test(path)) {
            if (!/^\.drawbridge-.*\.tmp$/i.test(entry.name)) otherFiles.push(relativePath);
            continue;
          }
          const kind = /\.pdf$/i.test(path) ? "pdf" : "markdown";
          const { revision, content, encoding } = document(await this.files.read(path), kind);
          if (typeof content === "string" && encoding !== "binary") markdown.set(revision, content);
          files.push({ relativePath, revision, kind });
        } catch { warnings.push(`Unable to read ${path}`); }
      }
    };
    await visit("");
    const { changed, availableResourceIds } = reconcile(forest.resources, files, warnings, pending);
    if (changed) await this.records.saveManifest(forest);
    const notes = await this.childNotes.list(forest, warnings);
    const anchors = await this.records.listAnchors(warnings);
    const images = [...await reconcileUserImages(this.files, foundImages, warnings, pending), ...await explorerManagedImages(this.files)];
    const available = new Set(availableResourceIds);
    this.unavailableDocuments = new Set(forest.resources.filter(file => !available.has(file.resourceId)).map(file => file.resourceId));
    this.visibleImages = new Map(images.map(image => [image.id, image]));
    this.markdown = markdown;
    return { forest, notes, anchors, warnings, availableResourceIds, folders, otherFiles, images };
  }
}
