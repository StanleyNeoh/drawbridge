import { posix } from "node:path";
import { randomUUID } from "node:crypto";
import type { ForestManifestV1, MarkdownAnchorV1 } from "../shared/forest-contracts";
import {
  formatMarkdownTag, parseMarkdownAnchorKey, markdownAnchorLinks, markdownRedirectDirectory, parseMarkdownRedirectPath,
} from "../shared/markdown-anchors";
import { validMarkdownCursor } from "../research/context/ranges";
import { assertEditableMarkdown, document, replaceMarkdown } from "./document";
import { ForestFiles, missing } from "./files";
import type { ForestRecords } from "./forest-records";
import { json } from "./forest-writes";
import type { PendingMove } from "./relocation";

export type MarkdownAnchorPublication = { anchor: MarkdownAnchorV1; text: string; destination: string };

function fileHref(parent: string, child: string) {
  return posix.relative(posix.dirname("/" + parent), "/" + child).split("/")
    .map(part => encodeURIComponent(part).replaceAll("(", "%28").replaceAll(")", "%29")).join("/");
}

export class MarkdownCursorUnavailable extends Error {}

export class MarkdownAnchors {
  constructor(private readonly files: ForestFiles, private readonly records: Pick<ForestRecords, "manifest" | "warn">,
    private readonly pendingMove: PendingMove) {}

  async preview(anchor: MarkdownAnchorV1): Promise<void> {
    await this.cursor(anchor);
  }

  async plan(anchor: MarkdownAnchorV1, destination: string, filePath?: string): Promise<MarkdownAnchorPublication> {
    const { content, position } = await this.cursor(anchor);
    const { redirectPath: previous, linkId: previousId, ...selection } = anchor;
    let tag: string;
    if (filePath) {
      const linkId = "file:" + randomUUID();
      tag = formatMarkdownTag(fileHref(anchor.source.relativePath, filePath), linkId);
      anchor = { ...selection, linkId };
    } else {
      const redirectPath = markdownRedirectDirectory + "/" + randomUUID() + ".json";
      tag = formatMarkdownTag(fileHref(anchor.source.relativePath, redirectPath));
      anchor = { ...selection, redirectPath };
    }
    const text = content.slice(0, position) + tag + content.slice(position);
    return { anchor, text, destination };
  }

  async publish(forest: ForestManifestV1, { anchor, text, destination }: MarkdownAnchorPublication) {
    const redirectPath = anchor.linkId ? undefined : parseMarkdownRedirectPath(anchor.redirectPath);
    const redirect = redirectPath ? await this.redirect(redirectPath) : undefined;
    const alreadyPublished = redirect?.destination === destination;
    if (redirect?.destination && !alreadyPublished) throw new Error("Markdown Anchor destination changed while saving");
    const resource = forest.resources.find(item => item.resourceId === anchor.source.resourceId && item.kind === "markdown" && !item.deleted);
    // A saved redirect can finish publishing its destination after the Parent is removed or changed.
    if (!resource) return alreadyPublished;
    let current;
    try { current = await this.files.read(resource.relativePath); }
    catch (error) { if (missing(error)) return alreadyPublished; throw error; }
    const { content, revision, encoding } = document(current, "markdown");
    // A journal can survive a change to the encoding or write permissions.
    // Complete only an already-published link in that case.
    if (content !== text && (encoding || !await this.files.documentMode(resource.relativePath))) {
      return alreadyPublished || (!!anchor.linkId && typeof content === "string" &&
        markdownAnchorLinks(content).some(link => link.path === anchor.linkId));
    }
    if (content !== text && revision !== anchor.revision && !alreadyPublished) {
      return !!anchor.linkId && typeof content === "string" && markdownAnchorLinks(content).some(link => link.path === anchor.linkId);
    }
    resource.revision = content !== text && revision === anchor.revision
      ? await replaceMarkdown(this.files, resource.relativePath, current, text) : revision;
    if (redirectPath && !alreadyPublished) {
      await this.files.write(redirectPath, json([destination]), redirect ? { beforeCommit: async () => {
        if (!redirect.bytes.equals(await this.files.read(redirectPath))) throw new Error("Markdown Anchor destinations changed while saving");
      } } : { createOnly: true });
    }
    return true;
  }

  async redirect(value: unknown) {
    const bytes = await this.redirectBytes(parseMarkdownRedirectPath(value));
    if (!bytes) return;
    const destinations: unknown = JSON.parse(bytes.toString("utf8"));
    if (!Array.isArray(destinations) || destinations.length > 1 ||
        (destinations.length && (typeof destinations[0] !== "string" || !/^\.meta\/conversation\/[0-9a-f-]+\.json$/.test(destinations[0])))) {
      throw new Error("Invalid Markdown Anchor redirect record");
    }
    return { bytes, destination: destinations[0] as string | undefined };
  }

  async removeDestination(value: string, destination: string, sourceId?: string, restoreSource = true) {
    const path = parseMarkdownAnchorKey(value);
    if (path.startsWith("file:")) {
      if (restoreSource) await this.removeLink(path, sourceId);
      return;
    }
    const redirect = await this.redirect(path);
    if (redirect?.destination && redirect.destination !== destination) return;
    if (redirect?.destination) {
      await this.files.write(path, json([]), { beforeCommit: async () => {
        if (!redirect.bytes.equals(await this.files.read(path))) throw new Error("The Markdown Anchor redirect changed while saving.");
      } });
    }
    if (restoreSource) await this.removeLink(path, sourceId);
  }

  async refreshTags(forest: ForestManifestV1, sourceId: string, destinations: Map<string, string>) {
    const parent = forest.resources.find(item => item.resourceId === sourceId && item.kind === "markdown" && !item.deleted);
    if (!parent) return;
    let bytes: Buffer;
    try { bytes = await this.files.read(parent.relativePath); }
    catch (error) { if (missing(error)) return; throw error; }
    const { content, encoding } = document(bytes, "markdown");
    if (encoding) { this.skipped(parent.relativePath); return; }
    if (typeof content !== "string") return;
    let text = content;
    for (const link of markdownAnchorLinks(content).reverse()) {
      const destination = link.href ? destinations.get(link.path) : link.path;
      if (!destination) continue;
      const tag = formatMarkdownTag(fileHref(parent.relativePath, destination), link.href ? link.path : undefined);
      text = text.slice(0, link.from) + tag + text.slice(link.to);
    }
    if (text === content) return;
    if (!await this.files.documentMode(parent.relativePath)) { this.skipped(parent.relativePath); return; }
    parent.revision = await replaceMarkdown(this.files, parent.relativePath, bytes, text);
  }

  private skipped(path: string) {
    // Deletion or relocation may already be committed. An inaccessible tag
    // must not prevent replay of the journal and reopening the Forest.
    this.records.warn("Skipped Anchor Tag maintenance in " + path + ". Check its links after saving an editable UTF-8 copy.");
  }

  private async removeLink(path: string, sourceId?: string) {
    const forest = await this.records.manifest();
    for (const source of forest.resources) {
      if (source.kind !== "markdown" || source.deleted || (sourceId && source.resourceId !== sourceId)) continue;
      let bytes: Buffer;
      try { bytes = await this.files.read(source.relativePath); }
      catch (error) { if (missing(error)) continue; throw error; }
      const { content, encoding } = document(bytes, "markdown");
      if (encoding) {
        if (sourceId || bytes.includes(path)) this.skipped(source.relativePath);
        continue;
      }
      if (typeof content !== "string") continue;
      const links = markdownAnchorLinks(content).filter(link => link.path === path);
      if (!links.length) continue;
      if (!await this.files.documentMode(source.relativePath)) { this.skipped(source.relativePath); continue; }
      let restored = content;
      for (const link of links.reverse()) {
        restored = restored.slice(0, link.from) + restored.slice(link.to);
      }
      await replaceMarkdown(this.files, source.relativePath, bytes, restored);
    }
  }

  private async redirectBytes(path: string) {
    try { return await this.files.read(path); }
    catch (error) { if (!missing(error)) throw error; }
  }

  private async cursor(anchor: MarkdownAnchorV1) {
    const source = (await this.records.manifest()).resources.find(item =>
      item.resourceId === anchor.source.resourceId && item.kind === "markdown" && !item.deleted);
    if (!source) throw new MarkdownCursorUnavailable("Markdown document is unavailable");
    this.pendingMove.assertAvailable(source.relativePath);
    const bytes = await this.files.read(source.relativePath);
    await assertEditableMarkdown(this.files, source.relativePath, bytes);
    const { content, revision } = document(bytes, "markdown");
    if (typeof content !== "string" || source.relativePath !== anchor.source.relativePath || revision !== anchor.revision ||
        !validMarkdownCursor(content, anchor.text)) throw new MarkdownCursorUnavailable("The Markdown document changed. Place the cursor again.");
    return { content, position: anchor.text.from };
  }
}
