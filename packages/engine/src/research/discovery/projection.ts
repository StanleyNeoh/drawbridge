import type { ChatRecordV1, DocumentRevision, ForestManifestV1, ForestNodeRef, NoteRecordV1, PassageAnchorV1 } from "../../shared/forest-contracts";
import { ForestRelationships, forestRelationshipNodes } from "../../shared/forest-relationships";
import type { ImageRecord } from "../../shared/image-records";
import { chatTitle, type ChatSummary } from "../../shared/chat-summary";
import { markdownChatLinks } from "./conversation-links";

type DiscoveryChat = ChatRecordV1 | ChatSummary;

export interface DiscoverySnapshot<Chat extends DiscoveryChat> {
  forest: ForestManifestV1;
  markdown?: ReadonlyMap<DocumentRevision, string>;
  chats: readonly Chat[];
  availableResourceIds: readonly string[];
  images?: readonly ImageRecord[];
  notes?: readonly NoteRecordV1[];
}

interface DiscoveryNode {
  id: string;
  kind: ForestNodeRef["kind"];
  label: string;
  unavailable: boolean;
}

export interface ConversationLink {
  resourceId: string;
  chatId: string;
}

/** Derive navigation from a fresh snapshot without modifying or persisting its records. */
export function projectForestDiscovery<Chat extends DiscoveryChat>(snapshot: DiscoverySnapshot<Chat>) {
  const available = new Set(snapshot.availableResourceIds);
  const files = [
    ...snapshot.forest.resources.filter(file => !file.deleted).map(file => ({ id: file.resourceId, kind: file.kind,
      path: file.relativePath, revision: file.revision, unavailable: !available.has(file.resourceId) })),
    ...(snapshot.images ?? []).filter(image => !image.deleted).map(image => ({ id: image.id, kind: image.kind,
      path: image.relativePath, revision: image.revision, unavailable: image.storage === "user" && image.available === false })),
  ];
  const markdownFiles = files.filter(file => file.kind === "markdown" && !file.unavailable);
  const markdownIds = new Set<string>(markdownFiles.map(file => file.id));
  const imageTitles = new Map(snapshot.images?.map(image => [image.id, image.title]));
  const nodes: DiscoveryNode[] = [
    ...files.map(file => ({ id: file.id, kind: file.kind, label: imageTitles.get(file.id) ?? file.path, unavailable: file.unavailable })),
    ...snapshot.chats.map(chat => ({ id: chat.id, kind: "chat" as const, label: chatTitle(chat), unavailable: false })),
  ];
  const nodesById = new Map(nodes.map(node => [node.id, node]));
  const chatsById = new Map<string, Chat>();
  const chatsByTree = new Map<string, Chat[]>();
  for (const chat of snapshot.chats) {
    chatsById.set(chat.id, chat);
    const chats = chatsByTree.get(chat.treeId);
    if (chats) chats.push(chat);
    else chatsByTree.set(chat.treeId, [chat]);
  }
  const deleted = new Set([...snapshot.forest.resources.filter(file => file.deleted).map(file => file.resourceId),
    ...(snapshot.images ?? []).filter(image => image.deleted).map(image => image.id)]);
  const entries = snapshot.forest.trees.filter(tree => tree.root.kind === "chat" || !deleted.has(tree.root.resourceId)).map(tree => {
    const rootFileId = tree.root.kind === "chat" ? undefined : tree.root.resourceId;
    const rootId = tree.root.kind === "chat" ? tree.root.chatId : tree.root.resourceId;
    const root = nodesById.get(rootId);
    const chats = chatsByTree.get(tree.id) ?? [];
    const rootChats = chats.filter(chat => chat.reference?.parent.kind !== "chat");
    const fallback = (rootChats[0] ?? chats[0])?.id;
    const searchTarget = root && !root.unavailable ? root.id : fallback;
    return { tree, rootFileId, chats, rootChats, searchTarget,
      libraryTarget: rootFileId ? rootChats[0]?.id ?? searchTarget : searchTarget,
      unavailable: !!rootFileId && (!root || root.unavailable) };
  });
  const entriesById = new Map<string, typeof entries[number]>(entries.map(entry => [entry.tree.id, entry]));

  function graph(links: readonly ConversationLink[]) {
    const edges: { source: string; target: string; label: string; anchor?: PassageAnchorV1 }[] = [];
    const relationships = new ForestRelationships(forestRelationshipNodes({ ...snapshot, resources: snapshot.forest.resources }));
    for (const { parent, children } of relationships.parentsWithChildren()) {
      if (nodesById.get(parent.id)?.kind !== parent.kind) continue;
      for (const { node, anchor } of children) {
        if (nodesById.get(node.id)?.kind !== node.kind) continue;
        edges.push({ source: parent.id, target: node.id, label: anchor ? "Anchored reference" : "Unanchored reference", anchor });
      }
    }
    for (const link of links) if (markdownIds.has(link.resourceId) && chatsById.has(link.chatId)) {
      edges.push({ source: link.chatId, target: link.resourceId, label: "Cheat sheet" });
    }
    return { nodes, edges };
  }

  return { files, markdownFiles, entries, graph,
    entry: (id: string) => entriesById.get(id),
    currentFile(id?: string) {
      const chat = id && chatsById.get(id);
      return (chat && entriesById.get(chat.treeId)?.rootFileId) || id;
    },
    conversationLinks(resourceId: string, text: string | readonly string[]): ConversationLink[] {
      if (!markdownIds.has(resourceId)) return [];
      const ids = typeof text === "string" ? markdownChatLinks(text) : text;
      return ids.filter(chatId => chatsById.has(chatId)).map(chatId => ({ resourceId, chatId }));
    },
  };
}
