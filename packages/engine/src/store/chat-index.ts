import { createHash } from "node:crypto";
import { summarizeChat, type ChatSummary } from "../shared/chat-summary";
import { parseUuid, type ChatRecordV1, type ForestManifestV1 } from "../shared/forest-contracts";
import { ForestFiles, missing } from "./files";
import { chatDirectory, chatIndexFilename } from "./layout";
import type { ForestRecords } from "./forest-records";

const indexPath = `${chatDirectory}/${chatIndexFilename}`;
const recordPath = (id: string) => `${chatDirectory}/${id}.json`;
type Entry = { stamp: string; summary: ChatSummary };
type Index = { version: 1; roots: string; entries: Record<string, Entry> };
const hash = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const rootsOf = (forest: ForestManifestV1) => hash(["reference-only", forest.trees.map(({ id, root }) =>
  [id, root.kind, root.kind === "chat" ? root.chatId : root.resourceId])]);

export class ChatIndex {
  private cache?: Index;

  constructor(private files: ForestFiles, private records: Pick<ForestRecords, "migrateChat">) {}

  private async stamp(id: string) {
    try {
      const stat = await this.files.stat(recordPath(id));
      return `${stat.size}:${stat.mtimeNs}:${stat.ctimeNs}`;
    } catch (error) {
      if (missing(error)) return;
      return "unreadable";
    }
  }

  private async load(): Promise<Index | undefined> {
    try {
      const file = await this.files.read(indexPath);
      const { checksum, ...index } = JSON.parse(file.toString("utf8")) as Index & { checksum: string };
      if (index.version === 1 && typeof index.roots === "string" && index.entries && checksum === hash(index)) return index;
    } catch { /* The records can rebuild the index. */ }
  }

  private async save(index: Index) {
    this.cache = index;
    try { await this.files.write(indexPath, JSON.stringify({ ...index, checksum: hash(index) })); }
    catch { /* The authoritative records already succeeded. Recover from them on reopen. */ }
  }

  async list(forest: ForestManifestV1, warnings: string[] = []) {
    const entries = await this.files.entries(chatDirectory);
    const ids = entries.flatMap(entry => {
      if (!entry.name.endsWith(".json") || entry.name === chatIndexFilename) return [];
      try { return [parseUuid(entry.name.slice(0, -5))]; }
      catch { warnings.push(`Unable to read ${chatDirectory}/${entry.name}`); return []; }
    }).sort();
    const roots = rootsOf(forest);
    const saved = this.cache ?? await this.load();
    const previous = saved?.roots === roots ? saved.entries : {};
    const treeRoots = new Map(forest.trees.map(tree => [tree.id, tree.root]));
    const index: Index = { version: 1, roots, entries: {} };
    let changed = saved?.roots !== roots;
    const summaries: ChatSummary[] = [];
    for (const id of ids) {
      let stamp = await this.stamp(id);
      if (stamp === undefined) continue;
      let entry = previous[id];
      // Older indexes may contain a null summary. Only verified records may be reused.
      if (!entry?.summary || entry.stamp !== stamp) {
        const result = await this.records.migrateChat(id, treeRoots);
        if (!result) {
          warnings.push(`Unable to read ${recordPath(id)}`);
          continue;
        }
        if (result.migrated) stamp = (await this.stamp(id)) ?? stamp;
        entry = { stamp, summary: summarizeChat(result.chat) };
        changed = true;
      }
      index.entries[id] = entry;
      summaries.push(entry.summary);
    }
    if (changed || !saved || Object.keys(previous).length !== Object.keys(index.entries).length) await this.save(index);
    else this.cache = saved;
    return summaries;
  }

  async updated(forest: ForestManifestV1, chat: ChatRecordV1) {
    const roots = rootsOf(forest);
    const index = this.cache ?? await this.load();
    if (!index || index.roots !== roots) { await this.list(forest); return; }
    const stamp = await this.stamp(chat.id);
    if (!stamp) return;
    await this.save({ ...index, entries: { ...index.entries, [chat.id]: { stamp, summary: summarizeChat(chat) } } });
  }
}
