import { parseUuid } from "../shared/forest-contracts";
import { webResearchRecord, type WebResearchRecord, type WebResearchSummary } from "../shared/web-research";
import { ForestFiles, missing } from "./files";

const directory = ".meta/web-research";
const recordPath = (id: string) => `${directory}/${parseUuid(id)}.json`;
const recordLimit = 16n * 1024n * 1024n;

export class WebResearchRecords {
  private readonly files: ForestFiles;

  constructor(root: string) {
    this.files = new ForestFiles(root);
  }

  async has(id: string) {
    try {
      await this.files.stat(recordPath(id));
      return true;
    } catch (error) {
      if (missing(error)) return false;
      throw error;
    }
  }

  async save(record: WebResearchRecord, beforeCommit: () => Promise<void>) {
    await this.files.directory(directory);
    await this.files.write(recordPath(record.id), JSON.stringify(record, null, 2) + "\n", { createOnly: true, beforeCommit });
  }

  async read(id: string): Promise<WebResearchRecord> {
    const path = recordPath(id);
    const info = await this.files.stat(path);
    if (!info.isFile() || info.size > recordLimit) throw new Error("Web research record is unreadable.");
    const data = JSON.parse((await this.files.read(path)).toString("utf8")) as unknown;
    const parsed = webResearchRecord.safeParse(data);
    if (!parsed.success || parsed.data.id !== id) throw new Error("Web research record is unreadable.");
    return parsed.data;
  }

  async list(): Promise<WebResearchSummary[]> {
    let entries;
    try { entries = await this.files.entries(directory); }
    catch (error) { if (missing(error)) return []; throw error; }
    const recent: { id: string; time: bigint }[] = [];
    for (const entry of entries) {
      if (!entry.isFile() || !entry.name.endsWith(".json")) continue;
      const id = entry.name.slice(0, -5);
      try { recent.push({ id, time: (await this.files.stat(recordPath(id))).mtimeNs }); }
      catch { /* A damaged research entry cannot hide its siblings. */ }
    }
    recent.sort((a, b) => a.time < b.time ? 1 : a.time > b.time ? -1 : a.id.localeCompare(b.id));
    const summaries: WebResearchSummary[] = [];
    for (const { id } of recent.slice(0, 50)) {
      try {
        const { kind, completedAt, label } = await this.read(id).then(record => ({
          ...record, label: record.kind === "search" ? record.query : record.title || record.url,
        }));
        summaries.push({ id, kind, completedAt, label });
      } catch { /* Individual older results can have been removed by an external editor. */ }
    }
    return summaries;
  }

  async source(id: string, url: unknown) {
    const record = await this.read(id);
    const source = record.kind === "fetch" ? record.url === url && record.url : record.hits.find(hit => hit.url === url)?.url;
    if (!source) throw new Error("The URL is unavailable in this research record.");
    return source;
  }
}
