import { parseForestRelativePath, parseUuid, type TreeRecordV1 } from "../../shared/forest-contracts";
import type { ForestStore } from "../../store/forest-store";
import { searchForest } from "./index-data";

type LibraryTree = TreeRecordV1 & { libraryFolder?: string; titleOrigin?: "manual" | "generated" };

export function markdownChatLinks(text: string) {
  const links = new Set<string>();
  for (const match of text.matchAll(/\[[^\]\n]*\]\(drawbridge:chat\/([a-f0-9-]+)\)/g)) {
    try { links.add(parseUuid(match[1])); } catch { /* Ignore unrelated Markdown destinations. */ }
  }
  return [...links];
}

export class DiscoveryService {
  constructor(private readonly store: ForestStore) {}

  async search(query: string, resourceId: string, kind: string, unavailable: boolean) {
    if (typeof query !== "string" || query.length > 1000) throw new Error("Enter a search of up to 1,000 characters");
    if (!query.trim()) return [];
    return searchForest(await this.store.snapshot(), query, resourceId, kind, unavailable);
  }

  async cheatsheetLinks() {
    const snapshot = await this.store.explorerSnapshot();
    const chats = new Set<string>(snapshot.chats.map(chat => chat.id));
    const available = new Set(snapshot.availableResourceIds);
    const results: { resourceId: string; chatId: string }[] = [];
    for (const file of snapshot.forest.resources) {
      if (file.kind !== "markdown" || !available.has(file.resourceId)) continue;
      let text;
      try { text = (await this.store.readResource(file.resourceId)).content; } catch { continue; }
      if (typeof text === "string") for (const chatId of markdownChatLinks(text)) {
        if (chats.has(chatId)) results.push({ resourceId: file.resourceId, chatId });
      }
    }
    return results;
  }

  async organizeTree(id: string, title: string, folder: string) {
    if (typeof title !== "string" || !title.trim() || title.length > 160) throw new Error("Enter a title of 1–160 characters");
    if (typeof folder !== "string" || folder.length > 200) throw new Error("Invalid library folder");
    const libraryFolder = folder.trim() ? parseForestRelativePath(folder.trim()) : undefined;
    await this.store.updateTree(id, tree => ({ ...tree, title: title.trim(), libraryFolder, titleOrigin: "manual" }));
  }

  async prepareLibrary() {
    const { forest, chats } = await this.store.snapshot();
    for (const tree of forest.trees as LibraryTree[]) {
      if (tree.titleOrigin) continue;
      const first = chats.filter(chat => chat.treeId === tree.id && chat.reference?.parent.kind !== "chat")
        .sort((a, b) => (a.turns[0]?.question.createdAt ?? "").localeCompare(b.turns[0]?.question.createdAt ?? ""))[0];
      const question = first?.turns[0]?.question.text.trim();
      if (!question) continue;
      // Only replace known automatic placeholders. Hand-authored forests can omit title provenance.
      const initial = tree.root.kind === "chat" ? question.slice(0, 80) : tree.root.relativePath.split("/").at(-1);
      if (tree.title !== initial) continue;
      const title = question.replace(/\s+/g, " ").replace(/[?.!]+$/, "").slice(0, 80).trim() || tree.title;
      await this.store.updateTree(tree.id, (current: LibraryTree) =>
        current.titleOrigin || current.title !== tree.title ? current : { ...current, title, titleOrigin: "generated" });
    }
  }
}
