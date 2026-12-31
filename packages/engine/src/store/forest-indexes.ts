import type { ChatSummary } from "../shared/chat-summary";
import type { ForestChildSummary, ForestLinks, ForestRootEntry, NoteRecordV1, ResourceRecord } from "../shared/forest-contracts";
import type { ImageRecord } from "../shared/image-records";
import { ForestFiles } from "./files";
import { chatDirectory } from "./layout";
import { resourceDirectory, resourceKinds, resourceMetadataPath, writeChanged } from "./resource-metadata";
import { ForestRelationships, forestRelationshipNodes } from "../shared/forest-relationships";
import { json } from "./forest-writes";

export async function rebuildResourceIndexes(files: ForestFiles, resources: ResourceRecord[]) {
  for (const kind of resourceKinds) {
    const index = new Map<string, { id: string; metaPath: string }>();
    for (const resource of resources) {
      if (!resource.deleted && resource.kind === kind) {
        index.set(resource.relativePath, { id: resource.resourceId, metaPath: resourceMetadataPath(kind, resource.resourceId) });
      }
    }
    const ordered = Array.from(index).sort(([left], [right]) => left.localeCompare(right));
    await writeChanged(files, `${resourceDirectory(kind)}/index.json`, json(Object.fromEntries(ordered)));
  }
}

export function rootEntries(folders: string[], otherFiles: string[], resources: ResourceRecord[], images: ImageRecord[], chats: ChatSummary[]) {
  const children: ForestRootEntry[] = [];
  for (const paths of [{ kind: "folder", paths: folders }, { kind: "file", paths: otherFiles }] as const) {
    for (const path of paths.paths) {
      if (!path.includes("/") && !path.startsWith("_")) children.push({ kind: paths.kind, relativePath: path });
    }
  }
  for (const resource of resources) {
    if (!resource.parent && !resource.relativePath.includes("/") && !resource.relativePath.startsWith("_")) {
      children.push({ kind: resource.kind, id: resource.resourceId });
    }
  }
  for (const image of images) {
    if (!image.parent && (image.storage === "managed" || (!image.relativePath.includes("/") && !image.relativePath.startsWith("_")))) {
      children.push({ kind: "image", id: image.id });
    }
  }
  for (const chat of chats) {
    if (chat.location.kind === "standalone" && !chat.location.folder) children.push({ kind: "chat", id: chat.id });
  }
  return children;
}

export async function rebuildLinks(files: ForestFiles, chats: ChatSummary[], notes: NoteRecordV1[],
  resources: ResourceRecord[], images: ImageRecord[]): Promise<ForestLinks> {
  const relationships = new ForestRelationships(forestRelationshipNodes({
    chats, notes, images, resources: resources.filter(file => !file.deleted),
  }));
  const links: Record<string, ForestChildSummary[]> = {};
  for (const { parent, children } of relationships.parentsWithChildren()) {
    links[parent.id] = children.map(({ node: { id, kind }, title, path, anchor }) => {
      const filename = path?.split("/").at(-1);
      const directory = kind === "chat" ? chatDirectory : kind === "image" ? ".meta/images" : !path ? ".meta/notes" : resourceDirectory(kind);
      return { id, kind, title: title || filename || "Note", ...(filename && { filename }), anchor, metaPath: `${directory}/${id}.json` };
    });
  }
  await writeChanged(files, ".meta/links.json", JSON.stringify(links, null, 2) + "\n");
  return links;
}
