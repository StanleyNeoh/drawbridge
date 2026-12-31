import { createHash } from "node:crypto";
import { summarizeChat, type ChatSummary } from "../shared/chat-summary";
import { parseUuid, type ChatRecordV1 } from "../shared/forest-contracts";
import { ForestFiles, missing } from "./files";
import { chatDirectory, chatIndexFilename } from "./layout";
import type { ForestRecords } from "./forest-records";

const indexPath = `${chatDirectory}/${chatIndexFilename}`;
const recordPath = (id: string) => `${chatDirectory}/${id}.json`;
type Entry = { stamp: string; summary: ChatSummary };
type Index = { version: 2; entries: Record<string, Entry> };
const hash = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
export class ChatIndex {
  private cache?: Index;

  constructor(private files: ForestFiles, private records: Pick<ForestRecords, "chat">) {}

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
      if (index.version === 2 && index.entries && checksum === hash(index)) return index;
    } catch { /* The records can rebuild the index. */ }
  }

  private async save(index: Index) {
    this.cache = index;
    try { await this.files.write(indexPath, JSON.stringify({ ...index, checksum: hash(index) })); }
    catch { /* The authoritative records already succeeded. Recover from them on reopen. */ }
  }

  async list(warnings: string[] = []) {
    const entries = await this.files.entries(chatDirectory);
    const ids = entries.flatMap(entry => {
      if (!entry.name.endsWith(".json") || entry.name === chatIndexFilename) return [];
      try { return [parseUuid(entry.name.slice(0, -5))]; }
      catch { warnings.push(`Unable to read ${chatDirectory}/${entry.name}`); return []; }
    }).sort();
    const saved = this.cache ?? await this.load();
    const previous = saved?.entries ?? {};
    const index: Index = { version: 2, entries: {} };
    let changed = false;
    const summaries: ChatSummary[] = [];
    for (const id of ids) {
      const stamp = await this.stamp(id);
      if (stamp === undefined) continue;
      let entry = previous[id];
      if (!entry?.summary || entry.stamp !== stamp) {
        const result = await this.records.chat(id).catch(() => undefined);
        if (!result) {
          warnings.push(`Unable to read ${recordPath(id)}`);
          continue;
        }
        entry = { stamp, summary: summarizeChat(result) };
        changed = true;
      }
      index.entries[id] = entry;
      summaries.push(entry.summary);
    }
    if (changed || !saved || Object.keys(previous).length !== Object.keys(index.entries).length) await this.save(index);
    else this.cache = saved;
    return summaries;
  }

  async updated(chat: ChatRecordV1) {
    const index = this.cache ?? await this.load();
    if (!index) { await this.list(); return; }
    const stamp = await this.stamp(chat.id);
    if (!stamp) return;
    await this.save({ ...index, entries: { ...index.entries, [chat.id]: { stamp, summary: summarizeChat(chat) } } });
  }
}
