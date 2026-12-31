import { chatTitle } from "../../shared/chat-summary";
import { referenceAt, type ForestNodeRef, type ForestReference } from "../../shared/forest-contracts";
import type { ForestSession } from "../../shared/host-contracts";
import { markdownWithoutTags } from "../../shared/markdown-anchors";

export type RecoveryBranch = {
  node: ForestNodeRef;
  title: string;
  available: boolean;
  editable: boolean;
} & ForestReference;

export function branchesOfMarkdown(session: ForestSession, parentId: string): RecoveryBranch[] {
  const available = new Set(session.availableResourceIds);
  const branches = new Map<string, RecoveryBranch>();
  function add(node: ForestNodeRef, title: string, reference: Partial<ForestReference>, available: boolean, editable = available) {
    const { anchor } = reference;
    const parent = reference.parent ?? (anchor && referenceAt(anchor).parent);
    if (parent?.kind === "markdown" && parent.id === parentId && node.id !== parentId)
      branches.set(node.id, { node, title, parent, anchor, available, editable });
  }
  for (const file of session.forest.resources) {
    if (!file.deleted) add({ kind: file.kind, id: file.resourceId }, file.title || file.relativePath.split("/").at(-1)!,
      file, available.has(file.resourceId));
  }
  for (const file of session.images ?? []) {
    if (file.storage === "managed" || !file.deleted)
      add({ kind: "image", id: file.id }, file.title || file.relativePath.split("/").at(-1)!,
        file, file.storage === "managed" || file.available !== false);
  }
  for (const note of session.notes ?? []) {
    branches.delete(note.id);
    const editable = !!note.relativePath && available.has(note.id);
    add({ kind: "markdown", id: note.id }, note.title || markdownWithoutTags(note.body).text.trim() || "Markdown document",
      note, !note.relativePath || editable, editable);
  }
  for (const chat of session.chats) {
    if (chat.reference) add({ kind: "chat", id: chat.id }, chatTitle(chat), chat.reference, true, false);
  }
  return [...branches.values()].sort((a, b) => a.title.localeCompare(b.title));
}
