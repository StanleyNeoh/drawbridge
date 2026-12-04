import type { ChatRecordV1, ForestManifestV1, NoteRecordV1, PassageAnchorV1, UUID } from "../../shared/forest-contracts";
import type { ImageRecord } from "../../shared/image-records";
import { chatTitle, type ChatSummary } from "../../shared/chat-summary";

type Snapshot = { forest: ForestManifestV1; chats: ChatRecordV1[]; availableResourceIds: string[]; images?: ImageRecord[]; notes?: NoteRecordV1[] };
export type MatchKind = "Tree title" | "Chat title" | "Opening question" | "Question" | "Answer" | "Excerpt";
export type SearchMatch = {
  treeId: string; resourceId?: string; unavailable: boolean; kind: MatchKind;
  label: string; target: string; anchor?: PassageAnchorV1;
};
export type Link = { resourceId: string; chatId: string };

export function searchForest(session: Snapshot, query: string, resourceId = "", kind = "", unavailableOnly = false) {
  const needle = query.trim();
  const matches: SearchMatch[] = [];
  if (!needle) return matches;
  const available = new Set([...session.availableResourceIds, ...(session.images ?? []).map(image => image.id)]);
  const chats = new Map<string, ChatRecordV1[]>(session.forest.trees.map(tree => [tree.id, []]));
  for (const chat of session.chats) chats.get(chat.treeId)?.push(chat);
  for (const tree of session.forest.trees) {
    const resource = tree.root.kind === "chat" ? undefined : tree.root.resourceId;
    const missing = !!resource && !available.has(resource);
    if ((resourceId && resource !== resourceId) || (unavailableOnly && !missing)) continue;
    const entries = chats.get(tree.id)!;
    const add = (category: MatchKind, text: string, target: string, location?: (from: number, to: number) => PassageAnchorV1) => {
      if (kind && category !== kind) return;
      const pattern = new RegExp(needle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "giu");
      for (const occurrence of text.matchAll(pattern)) {
        const from = occurrence.index;
        const to = from + occurrence[0].length;
        const label = (from > 40 ? "…" : "") + text.slice(Math.max(0, from - 40), to + 70).replace(/\s+/g, " ") + (to + 70 < text.length ? "…" : "");
        matches.push({ treeId: tree.id, resourceId: resource, unavailable: missing, kind: category, label, target, anchor: location?.(from, to) });
      }
    };
    const first = entries.find(chat => chat.parent?.kind !== "branch") ?? entries[0];
    const root = tree.root.kind === "chat" ? tree.root.chatId : available.has(tree.root.resourceId) ? tree.root.resourceId : first?.id;
    if (root) add("Tree title", tree.title, root);
    for (const chat of entries) {
      if (chat.label) add("Chat title", chat.label, chat.id);
      const parent = chat.parent?.anchor;
      if (parent && "text" in parent) add("Excerpt", parent.text.quote, chat.id, () => parent);
      for (const [index, turn] of chat.turns.entries()) {
        function message(category: MatchKind, record: { id: UUID; revision: typeof turn.question.revision; text: string }) {
          add(category, record.text, chat.id, (from, to) => ({
            version: 1, kind: "chat-text", chatId: chat.id, messageId: record.id, revision: record.revision,
            text: { from, to, quote: record.text.slice(from, to), prefix: record.text.slice(Math.max(0, from - 32), from), suffix: record.text.slice(to, to + 32) },
          }));
        }
        message(index === 0 ? "Opening question" : "Question", turn.question);
        if (turn.attempt.status === "completed") message("Answer", turn.attempt.answer);
      }
    }
  }
  return matches;
}

export function forestGraph(session: Omit<Snapshot, "chats"> & { chats: (ChatRecordV1 | ChatSummary)[] }, links: Link[]) {
  const available = new Set(session.availableResourceIds);
  const nodes = [
    ...session.forest.resources.map(file => ({ id: file.resourceId, kind: file.kind,
      label: file.relativePath, unavailable: !available.has(file.resourceId) })),
    ...(session.images ?? []).map(image => ({ id: image.id, kind: image.kind, label: image.title ?? image.relativePath, unavailable: false })),
    ...session.chats.map(chat => ({ id: chat.id, kind: "chat", label: chatTitle(chat), unavailable: false })),
  ];
  const ids = new Set<string>(nodes.map(node => node.id));
  const edges: { source: string; target: string; label: string; anchor?: PassageAnchorV1 }[] = [];
  for (const chat of session.chats) {
    const parent = chat.parent;
    const root = session.forest.trees.find(tree => tree.id === chat.treeId)?.root;
    const source = parent?.kind === "source" ? parent.anchor.source.resourceId : parent?.kind === "branch" ? parent.anchor.chatId
      : root && root.kind !== "chat" ? root.resourceId : undefined;
    if (source && ids.has(source)) edges.push({ source, target: chat.id, label: parent?.kind === "branch" ? "Branch" : "Source", anchor: parent?.anchor });
  }
  for (const note of session.notes ?? []) {
    const source = note.parent?.id ?? (note.anchor && ("source" in note.anchor ? note.anchor.source.resourceId : note.anchor.chatId));
    if (source && ids.has(source) && ids.has(note.id)) edges.push({ source, target: note.id, label: "Note", anchor: note.anchor });
  }
  for (const file of session.forest.resources) {
    if (!file.parent || !ids.has(file.parent.id) || edges.some(edge => edge.target === file.resourceId && edge.source === file.parent?.id)) continue;
    edges.push({ source: file.parent.id, target: file.resourceId, label: "Attached", anchor: file.anchor });
  }
  for (const image of session.images ?? []) if (image.parent && ids.has(image.parent.id)) {
    edges.push({ source: image.parent.id, target: image.id, label: "Attached", anchor: image.anchor });
  }
  for (const link of links) if (ids.has(link.chatId) && ids.has(link.resourceId)) {
    edges.push({ source: link.chatId, target: link.resourceId, label: "Cheatsheet" });
  }
  return { nodes, edges };
}
