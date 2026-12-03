import { chatLink, parseForestRelativePath, parseUuid, type ChatRecordV1, type ChatTextAnchorV1, type TreeRecordV1 } from "../../shared/forest-contracts";
import type { ForestStore } from "../../store/forest-store";

type LibraryTree = TreeRecordV1 & { libraryFolder?: string; titleOrigin?: "manual" | "generated" };

export function parseRasterise(command: string) {
  const match = /^\/rasterise\s+(.+?)\s+as\s+(?:"([^"]+)"|(.+))$/is.exec(command.trim());
  if (!match) throw new Error('Use /rasterise <topic> as <filename.md>.');
  const topic = match[1].trim();
  const filename = parseForestRelativePath((match[2] ?? match[3]).trim());
  if (!/\.md$/i.test(filename)) throw new Error("Choose a .md filename");
  if (!topic || topic.length > 1000) throw new Error("Enter a topic of up to 1,000 characters");
  return { topic, filename };
}

export function markdownChatLinks(text: string) {
  const links = new Set<string>();
  for (const match of text.matchAll(/\[[^\]\n]*\]\(drawbridge:chat\/([a-f0-9-]+)\)/g)) {
    try { links.add(parseUuid(match[1])); } catch { /* Ignore unrelated Markdown destinations. */ }
  }
  return [...links];
}

async function branchAnswers(store: ForestStore, current: ChatRecordV1) {
  const visited = new Set<string>();
  const segments: string[][] = [];
  let chat = current;
  let stop: ChatTextAnchorV1 | undefined;
  while (true) {
    if (visited.has(chat.id) || chat.treeId !== current.treeId) throw new Error("Invalid conversation ancestry");
    visited.add(chat.id);
    const answers: string[] = [];
    let reached = !stop;
    for (const turn of chat.turns) {
      if (turn.attempt.status !== "completed") continue;
      const answer = turn.attempt.answer;
      answers.push(answer.text);
      if (stop && answer.id === stop.messageId) {
        if (answer.revision !== stop.revision || answer.text.slice(stop.text.from, stop.text.to) !== stop.text.quote)
          throw new Error("The saved branch point has changed");
        reached = true;
        break;
      }
    }
    if (!reached) throw new Error("The saved branch point is unavailable");
    segments.push(answers);
    if (chat.parent?.kind !== "branch") break;
    stop = chat.parent.anchor;
    chat = await store.readChat(stop.chatId);
  }
  return { answers: segments.reverse().flat(), source: chat.parent?.kind === "source" ? chat.parent.anchor : undefined };
}

function summarize(answers: string[], topic: string) {
  const words = new Set(topic.toLowerCase().match(/[\p{L}\d]{3,}/gu) ?? []);
  const sentences = [...new Set(answers.flatMap(answer => answer.split(/(?<=[.!?])\s+|\n+/)).map(line => line.trim()).filter(Boolean))];
  const ranked = sentences.map((sentence, index) => ({
    sentence, index, score: [...words].filter(word => sentence.toLowerCase().includes(word)).length,
  })).sort((a, b) => b.score - a.score || a.index - b.index);
  const relevant = ranked.some(line => line.score > 0) ? ranked.filter(line => line.score > 0) : ranked;
  return relevant.slice(0, 8).sort((a, b) => a.index - b.index).map(line => "- " + line.sentence).join("\n");
}

export class DiscoveryService {
  constructor(private readonly store: ForestStore) {}

  async rasterise(chatId: string, command: string) {
    const { topic, filename } = parseRasterise(command);
    const chat = await this.store.readChat(parseUuid(chatId));
    const { answers, source } = await branchAnswers(this.store, chat);
    if (!answers.length) throw new Error("A completed conversation answer is required");
    const lines = ["# " + topic.replace(/\s+/g, " "), "", "## Conversation summary (unverified)", "", summarize(answers, topic), ""];
    if (source) {
      const location = source.source.relativePath + ("pageIndex" in source ? ", page " + (source.pageIndex + 1) : "");
      lines.push("## Saved source", "", location, "");
      if ("text" in source) lines.push(...source.text.quote.split(/\r?\n/).map(line => "> " + line), "");
    }
    lines.push("[Source conversation](" + chatLink(chat.id) + ")", "");
    return this.store.createMarkdown(filename, lines.join("\n"));
  }

  async cheatsheetLinks() {
    const snapshot = await this.store.snapshot();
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
      const first = chats.filter(chat => chat.treeId === tree.id && chat.parent?.kind !== "branch")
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
