import { createHash } from "node:crypto";
import { posix } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { researchNodes } from "../nodes/research";
import {
  parseForestNodeRef, parseForestRelativePath, referenceAt, type ForestManifestV1, type ForestNodeRef, type ForestReference,
  type ForestRelativePath, type ParentChange, type ParentChangePreview, type PassageAnchorV1, type ResourceRecord,
} from "../shared/forest-contracts";
import { imageMetadataDirectory, type ImageRecord } from "../shared/image-records";
import { markdownAnchorKey, parseMarkdownAnchorKey } from "../shared/markdown-anchors";
import { ForestRelationships, forestRelationshipNodes } from "../shared/forest-relationships";
import { ForestFiles, missing } from "./files";
import type { ForestRecords } from "./forest-records";
import type { ForestWorkspace } from "./forest-workspace";
import { json, readJournal, stageJournal } from "./forest-writes";
import { discardInterruptedScreenshot, readImageRecord, readManagedScreenshot, regionCaptureExists, saveRegionCapture,
  validRegionPng, writeImageRecord, type RegionAnchor } from "./managed-images";
import type { MarkdownAnchors, MarkdownAnchorPublication } from "./markdown-anchors";
import * as records from "./records";
import { atOrBelow, explorerPath } from "./relocation";
import { writeResourceMetadata } from "./resource-metadata";

// Preserve the journal path used by earlier region Anchor changes.
const parentChangeJournal = ".meta/change-region-parent.pending.json";
type MarkdownParentPublication = {
  kind: "markdown";
  node: ForestNodeRef;
  reference?: ForestReference;
  markdown?: MarkdownAnchorPublication;
  previousRedirect?: string;
  // Older detachment journals staged the move as a separate transaction.
  relocation?: ForestRelativePath;
  originalPath?: ForestRelativePath;
};
type ReferenceWrite = { image?: ImageRecord; resource?: ResourceRecord; reference?: ForestReference };
type RegionCapture = { anchor: RegionAnchor; bytes: Buffer };

export class ReferenceChanges {
  constructor(private readonly files: ForestFiles, private readonly storage: Pick<ForestRecords, "manifest" | "saveManifest" | "chat">,
    private readonly workspace: Pick<ForestWorkspace, "collectWithSummaries">,
    private readonly markdown: Pick<MarkdownAnchors, "preview" | "plan" | "publish" | "removeDestination">,
    private readonly readResource: (id: string) => Promise<{ resource: ResourceRecord; content: string | Uint8Array }>,
    private readonly detachMarkdown: (resource: ResourceRecord, destination: ForestRelativePath, previousRedirect?: string) => Promise<void>) {}

  async preview(change: ParentChange): Promise<ParentChangePreview> {
    const { version } = await this.plan(change);
    return { version };
  }

  async confirm(change: ParentChange, expectedVersion: string) {
    const plan = await this.plan(change);
    if (plan.version !== expectedVersion) throw new Error("The forest hierarchy changed. Review the destination again.");
    if (plan.relocation && plan.resource) {
      return this.detachMarkdown(plan.resource, plan.relocation, plan.previousRedirect);
    }
    if (!plan.capture) {
      const anchor = plan.reference?.anchor;
      const markdown = anchor?.kind === "markdown-text"
        ? await this.markdown.plan(anchor, markdownParentDestination(plan.node), plan.image?.relativePath ?? plan.resource!.relativePath)
        : undefined;
      if (!markdown && !plan.previousRedirect) return this.commitParentChange(plan);
      const pending: MarkdownParentPublication = {
        kind: "markdown", node: plan.node, reference: markdown ? referenceAt(markdown.anchor) : plan.reference, markdown,
        previousRedirect: plan.previousRedirect,
      };
      await stageJournal(this.files, parentChangeJournal, pending);
      if (!await this.publishMarkdownParentChange(pending)) throw new Error("The Markdown document changed. Place the cursor again.");
      return;
    }
    const { anchor, bytes } = plan.capture;
    if (await regionCaptureExists(this.files, anchor.screenshotId)) {
      throw new Error("The Anchor capture already exists. Select the destination again.");
    }
    await stageJournal(this.files, parentChangeJournal, {
      change: { node: plan.node, parent: referenceAt(anchor).parent, anchor }, capture: bytes.toString("base64"),
      previousRedirect: plan.previousRedirect,
    });
    await this.publishRegionParentChange(plan, plan.capture, plan.node, plan.previousRedirect);
  }

  private async commitParentChange({ image, resource, reference }: ReferenceWrite) {
    if (resource) {
      await writeResourceMetadata(this.files, { ...resource, parent: reference?.parent, anchor: reference?.anchor });
    } else if (image) {
      const next = { ...image, parent: reference?.parent, anchor: reference?.anchor };
      await writeImageRecord(this.files, next.storage === "managed" ? { ...next, explorerVisible: true } : next);
    }
  }

  async recover() {
    const pending = await readJournal(this.files, parentChangeJournal);
    if (pending === undefined) return;
    if (!pending || typeof pending !== "object") throw new Error("Invalid pending Reference change");
    if ("kind" in pending && pending.kind === "markdown") {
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
      const chat = await this.storage.chat(node.id).catch(error => { if (!missing(error)) throw error; });
      const savedAnchor = chat?.reference?.anchor;
      if (!savedAnchor || !("screenshotId" in savedAnchor) || savedAnchor.screenshotId !== anchor.screenshotId) {
        await discardInterruptedScreenshot(this.files, anchor.screenshotId, bytes);
      }
      await this.files.remove(parentChangeJournal);
      return;
    }
    if (previousRedirect !== undefined) parseMarkdownAnchorKey(previousRedirect);
    // Confirmation already validated the Reference, even if its destination is now unavailable.
    const forest = await this.storage.manifest();
    const target = await this.readTarget(forest, node);
    if (!target) {
      await discardInterruptedScreenshot(this.files, anchor.screenshotId, bytes);
      await this.files.remove(parentChangeJournal);
      return;
    }
    await this.publishRegionParentChange({ ...target, reference: { parent, anchor } }, { anchor, bytes }, node, previousRedirect);
  }

  private async publishRegionParentChange(plan: ReferenceWrite, { anchor, bytes }: RegionCapture, node: ForestNodeRef,
    previousRedirect?: string) {
    await saveRegionCapture(this.files, anchor, bytes);
    await this.commitParentChange(plan);
    if (previousRedirect) await this.markdown.removeDestination(previousRedirect, markdownParentDestination(node));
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
    if (previousRedirect) parseMarkdownAnchorKey(previousRedirect);
    const forest = await this.storage.manifest();
    const record = await this.readTarget(forest, node);
    if (!record) {
      await this.files.remove(parentChangeJournal);
      return false;
    }
    if (pending.relocation !== undefined) {
      const target = parseForestRelativePath(pending.relocation);
      const original = parseForestRelativePath(pending.originalPath);
      const { resource } = record;
      if (reference || markdown || resource?.kind !== "markdown" ||
          resource.relativePath !== original && resource.relativePath !== target) {
        throw new Error("Invalid pending detached Markdown Document location");
      }
      // The move journal has already replayed. An original location means the
      // old two-journal transaction never started its move or rolled it back.
      if (resource.relativePath === original) {
        await this.files.remove(parentChangeJournal);
        return false;
      }
    }
    if (markdown) {
      if (!await this.markdown.publish(forest, markdown)) {
        await this.files.remove(parentChangeJournal);
        return false;
      }
      await this.storage.saveManifest(forest);
    }
    await this.commitParentChange({ ...record, reference });
    if (previousRedirect && previousRedirect !== (markdown && markdownAnchorKey(markdown.anchor))) {
      await this.markdown.removeDestination(previousRedirect, markdownParentDestination(node));
    }
    await this.files.remove(parentChangeJournal);
    return true;
  }

  private async readTarget(forest: ForestManifestV1, node: ForestNodeRef): Promise<ReferenceWrite | undefined> {
    if (node.kind === "image") {
      const image = await readImageRecord(this.files, node.id).catch(error => { if (!missing(error)) throw error; });
      if (image && !(image.storage === "user" && image.deleted)) return { image };
      return;
    }
    const resource = forest.resources.find(file => !file.deleted && file.kind === node.kind && file.resourceId === node.id);
    if (resource) return { resource };
  }

  private async plan(change: ParentChange) {
    const node = parseForestNodeRef(change.node);
    if (node.kind === "chat") throw new Error("A Conversation's Parent and Anchor are fixed at creation.");
    const parent = change.parent === null ? null : parseForestNodeRef(change.parent);
    const workspace = await this.workspace.collectWithSummaries();
    const { forest, chats } = workspace;

    const available = new Set(workspace.availableResourceIds);
    const images = [...workspace.images];
    let image = node.kind === "image" ? workspace.images.find(item => item.id === node.id) : undefined;
    if (node.kind === "image" && !image) {
      try {
        const managed = await readImageRecord(this.files, node.id);
        if (managed.storage === "managed") {
          await readManagedScreenshot(this.files, managed.id);
          image = managed;
          images.push(image);
        }
      } catch (error) { if (!missing(error)) throw error; }
    }
    const resource = forest.resources.find(item => item.resourceId === node.id && item.kind === node.kind && available.has(node.id));
    const relationships = new ForestRelationships(forestRelationshipNodes({ chats, images, notes: workspace.notes,
      resources: forest.resources.filter(file => available.has(file.resourceId)) }));
    const source = relationships.get(node);
    if ((!resource && !image) || !source) throw new Error("The selected Forest Node is unavailable.");
    const previousParent = relationships.parentOf(node);
    if (change.keepParent && (!parent || previousParent?.kind !== parent.kind || previousParent.id !== parent.id)) {
      throw new Error("The Branch Node no longer has this Parent.");
    }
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
      if (await this.files.exists(destination) || forest.resources.some(file => !file.deleted &&
          atOrBelow(file.relativePath, destination) && atOrBelow(destination, file.relativePath))) {
        throw new Error("That destination is occupied");
      }
      relocation = destination;
    } else if (change.destinationFolder !== undefined) {
      throw new Error("Only detached app-managed Markdown Documents can select a folder.");
    }

    const ancestry = parent && relationships.pathToRoot(parent);
    if (ancestry) {
      const sourceIndex = ancestry.path.indexOf(source);
      if (sourceIndex >= 0) throw new Error(sourceIndex ? "A node cannot move under its descendant." : "A node cannot parent itself.");
      if (ancestry.status === "cycle") throw new Error("The destination has a cyclic ancestry.");
      if (ancestry.status === "missing") throw new Error("The destination or one of its Parents is unavailable.");
    }
    const anchor = change.anchor === undefined ? undefined : await this.parentChangeAnchor(parent, change.anchor);
    const reference = parent ? { parent, ...(anchor && { anchor }) } : undefined;
    if (anchor?.kind === "markdown-text") await this.markdown.preview(anchor);
    const previous = source.anchor;
    const previousRedirect = previous?.kind === "markdown-text" ? markdownAnchorKey(previous) : undefined;
    let capture;
    if (anchor?.kind === "pdf-region" || anchor?.kind === "image-region") {
      if (!(change.capture instanceof Uint8Array) || !validRegionPng(change.capture)) {
        throw new Error("The region Anchor requires a PNG capture.");
      }
      capture = { anchor, bytes: Buffer.from(change.capture) };
    } else if (change.capture !== undefined) throw new Error("A capture requires a region Anchor.");
    const captureRevision = capture && createHash("sha256").update(capture.bytes).digest("hex");
    const placement = ({ node, path, parent, anchor }: typeof source) => [node, path, parent, anchor];
    const version = createHash("sha256").update(json([forest.id, node, placement(source), resource?.revision ?? image?.revision,
      reference, relocation, ancestry?.path.map(placement), captureRevision])).digest("hex");
    return { node, image, resource, reference, capture, version, relocation, previousRedirect };
  }

  private async parentChangeAnchor(parent: ForestNodeRef | null, value: PassageAnchorV1) {
    const anchor = records.anchor(value);
    const target = referenceAt(anchor).parent;
    if (parent?.kind !== target.kind || parent.id !== target.id) throw new Error("The Anchor must belong to the chosen Parent.");
    const stale = () => new Error("The Anchor changed or is unavailable. Select the destination again.");
    if (anchor.kind === "chat-text" || anchor.kind === "whole-answer") {
      try { researchNodes.chat.validateAnchor(await this.storage.chat(anchor.chatId), anchor); }
      catch { throw stale(); }
      return anchor;
    }
    try {
      const { resource, content } = await this.readResource(parent.id);
      await researchNodes[anchor.source.kind].verifyDestination(anchor, resource, content);
    } catch { throw stale(); }
    return anchor;
  }
}

function markdownParentDestination(node: ForestNodeRef) {
  const directory = node.kind === "image" ? imageMetadataDirectory : ".meta/" + node.kind;
  return `${directory}/${node.id}.json`;
}
