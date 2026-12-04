import type { ChatSummary } from "../shared/chat-summary";
import type { ForestChildSummary, ForestLinks, ForestRootEntry, NoteRecordV1, ResourceRecord } from "../shared/forest-contracts";
import type { ImageRecord } from "../shared/image-records";
import { ForestFiles } from "./files";
import { chatDirectory } from "./layout";
import { writeChanged } from "./resource-metadata";
import { noteParent } from "./child-notes";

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
    if (image.storage === "user" && !image.parent && !image.relativePath.includes("/") && !image.relativePath.startsWith("_")) {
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
  const parents = new Map<string, ForestChildSummary[]>();
  function add(parentId: string, child: ForestChildSummary) {
    const children = parents.get(parentId);
    if (children) children.push(child);
    else parents.set(parentId, [child]);
  }
  for (const chat of chats) {
    if (chat.location.kind === "standalone") continue;
    add(chat.location.kind === "branch" ? chat.location.chatId : chat.location.resourceId, {
      id: chat.id, kind: "chat", title: chat.title, metaPath: `${chatDirectory}/${chat.id}.json`, anchor: chat.parent?.anchor,
    });
  }
  for (const note of notes) {
    const parent = noteParent(note).id;
    const filename = note.relativePath?.split("/").at(-1);
    add(parent, { id: note.id, kind: "markdown", title: note.title || filename || "Note", filename,
      metaPath: filename ? `.meta/markdown/${note.id}.json` : `.meta/notes/${note.id}.json`, anchor: note.anchor });
  }
  const noteIds = new Set(notes.map(note => note.id));
  for (const file of resources) {
    if (!file.parent || file.deleted || noteIds.has(file.resourceId)) continue;
    const filename = file.relativePath.split("/").at(-1);
    add(file.parent.id, { id: file.resourceId, kind: file.kind, title: file.title || filename || file.relativePath, filename,
      metaPath: `.meta/${file.kind}/${file.resourceId}.json`, anchor: file.anchor });
  }
  for (const image of images) {
    if (!image.parent) continue;
    const filename = image.relativePath.split("/").at(-1);
    add(image.parent.id, { id: image.id, kind: "image", title: image.title || filename || image.relativePath,
      filename, metaPath: `.meta/images/${image.id}.json`, anchor: image.anchor });
  }
  const links = Object.fromEntries(parents);
  await writeChanged(files, ".meta/links.json", JSON.stringify(links, null, 2) + "\n");
  return links;
}
