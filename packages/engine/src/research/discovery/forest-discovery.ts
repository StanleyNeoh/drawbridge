import { markdownChatLinks } from "./conversation-links";
import { parseForestRelativePath } from "../../shared/forest-contracts";
import type { ForestStore } from "../../store/forest-store";
import { projectForestDiscovery, type ConversationLink } from "./projection";

export class ForestDiscovery {
  private links = new Map<string, { revision: string; path: string; chats: string[] }>();

  constructor(private readonly store: Pick<ForestStore, "snapshot" | "discoveryDocuments" | "updateTree" | "searchProjection">) {}

  async search(query: string, resourceId: string, kind: string, unavailable: boolean, offset = 0, current = () => true) {
    if (typeof query !== "string" || query.length > 1000) throw new Error("Enter a search of up to 1,000 characters");
    if (!query.trim()) return [];
    const search = await this.store.searchProjection();
    // A more recent query may have arrived while waiting for a consistent Forest snapshot.
    return current() ? search(query, resourceId, kind, unavailable, offset) : [];
  }

  async cheatsheetLinks() {
    const snapshot = await this.store.discoveryDocuments();
    const projection = projectForestDiscovery(snapshot);
    const results: ConversationLink[] = [];
    const next = new Map<string, { revision: string; path: string; chats: string[] }>();
    for (const { id, revision, path } of projection.markdownFiles) {
      const text = snapshot.markdown.get(revision);
      if (text === undefined) continue;
      const cached = this.links.get(id);
      const entry = cached?.revision === revision && cached.path === path ? cached : { revision, path, chats: markdownChatLinks(text) };
      next.set(id, entry);
      results.push(...projection.conversationLinks(id, entry.chats));
    }
    this.links = next;
    return results;
  }

  async organizeTree(id: string, title: string, folder: string) {
    if (typeof title !== "string" || !title.trim() || title.length > 160) throw new Error("Enter a title of 1–160 characters");
    if (typeof folder !== "string" || folder.length > 200) throw new Error("Invalid library folder");
    const libraryFolder = folder.trim() ? parseForestRelativePath(folder.trim()) : undefined;
    await this.store.updateTree(id, tree => ({ ...tree, title: title.trim(), libraryFolder, titleOrigin: "manual" }));
  }

  async prepareLibrary() {
    const projection = projectForestDiscovery(await this.store.snapshot());
    for (const { tree, rootChats } of projection.entries) {
      if (tree.titleOrigin) continue;
      const first = rootChats.toSorted((a, b) => (a.turns[0]?.question.createdAt ?? "").localeCompare(b.turns[0]?.question.createdAt ?? ""))[0];
      const question = first?.turns[0]?.question.text.trim();
      if (!question) continue;
      // Only replace known automatic placeholders. Hand-authored forests can omit title provenance.
      const initial = tree.root.kind === "chat" ? question.slice(0, 80) : tree.root.relativePath.split("/").at(-1);
      if (tree.title !== initial) continue;
      const title = question.replace(/\s+/g, " ").replace(/[?.!]+$/, "").slice(0, 80).trim() || tree.title;
      await this.store.updateTree(tree.id, current =>
        current.titleOrigin || current.title !== tree.title ? current : { ...current, title, titleOrigin: "generated" });
    }
  }
}
