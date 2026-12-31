import { searchPageSize, type MatchKind, type SearchMatch } from "../../shared/discovery";
import type { ChatMessage, ChatRecordV1, PassageAnchorV1, UUID } from "../../shared/forest-contracts";
import { projectForestDiscovery, type DiscoverySnapshot } from "./projection";

type SearchField = Omit<SearchMatch, "label" | "anchor"> & {
  text: string;
  location?: (from: number, to: number) => PassageAnchorV1;
};

// Capture just the searchable text and its navigation data. Provider requests, previous
// Attempts, and Evidence can be released as soon as the projection has been constructed.
export function projectForestSearch(session: DiscoverySnapshot<ChatRecordV1>) {
  const fields: SearchField[] = [];
  const projection = projectForestDiscovery(session);
  const trees = new Map(projection.entries.map(({ rootFileId, tree }) => [rootFileId, tree.id]));
  for (const file of projection.files) {
    const treeId = trees.get(file.id) ?? file.id;
    fields.push({ treeId, resourceId: file.id, target: file.id, unavailable: file.unavailable, kind: "File name", text: file.path });
  }
  for (const file of projection.markdownFiles) {
    const text = session.markdown?.get(file.revision);
    if (!text || file.kind !== "markdown") continue;
    const { id, revision, path } = file;
    fields.push({ treeId: trees.get(id) ?? id, resourceId: id, target: id, unavailable: false, kind: "Markdown", text,
      location: (from, to) => ({
        version: 1, kind: "markdown-text", revision,
        source: { kind: "markdown", resourceId: id, relativePath: path },
        text: passage(text, from, to),
      }),
    });
  }
  for (const { tree, rootFileId, chats, unavailable, searchTarget } of projection.entries) {
    const add = (kind: MatchKind, text: string, target: string, location?: SearchField["location"]) => {
      fields.push({ treeId: tree.id, resourceId: rootFileId, unavailable, kind, text, target, location });
    };
    if (searchTarget) add("Library title", tree.title, searchTarget);
    for (const chat of chats) {
      if (chat.label) add("Chat title", chat.label, chat.id);
      const parent = chat.reference?.anchor;
      if (parent && "text" in parent) add("Excerpt", parent.text.quote, chat.id, () => structuredClone(parent));
      for (const [index, turn] of chat.turns.entries()) {
        function message(category: MatchKind, record: ChatMessage) {
          add(category, record.text, chat.id, messageLocation(chat.id, record));
        }
        message(index === 0 ? "Opening question" : "Question", turn.question);
        if (turn.attempt.status === "completed") message("Answer", turn.attempt.answer);
      }
    }
  }
  return function search(query: string, resourceId = "", kind = "", unavailableOnly = false, offset = 0) {
    const needle = query.trim();
    const matches: SearchMatch[] = [];
    if (!needle) return matches;
    const pattern = new RegExp(needle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "giu");
    for (const { text, location, ...field } of fields) {
      if ((resourceId && field.resourceId !== resourceId) || (kind && field.kind !== kind) || (unavailableOnly && !field.unavailable)) continue;
      for (const occurrence of text.matchAll(pattern)) {
        if (offset > 0) { offset--; continue; }
        const from = occurrence.index;
        const to = from + occurrence[0].length;
        const label = (from > 40 ? "…" : "") + text.slice(Math.max(0, from - 40), to + 70).replace(/\s+/g, " ") + (to + 70 < text.length ? "…" : "");
        matches.push({ ...field, label, anchor: location?.(from, to) });
        // One extra hit indicates a next page without allocating every match.
        if (matches.length > searchPageSize) return matches;
      }
    }
    return matches;
  };
}

function messageLocation(chatId: UUID, { id: messageId, revision, text }: ChatMessage): NonNullable<SearchField["location"]> {
  return (from, to) => ({
    version: 1, kind: "chat-text", chatId, messageId, revision,
    text: passage(text, from, to),
  });
}

function passage(text: string, from: number, to: number) {
  return { from, to, quote: text.slice(from, to), prefix: text.slice(Math.max(0, from - 32), from), suffix: text.slice(to, to + 32) };
}
