import { parseUuid } from "../shared/forest-contracts";
import {
  webResearchRecord, webResearchRequest, type WebResearchRecord, type WebResearchSummary,
} from "../shared/web-research";
import type { deepSeekWebResearch } from "../providers/deepseek-web-research";
import { ForestFiles, missing } from "../store/files";

const directory = ".meta/web-research";
const recordPath = (id: string) => `${directory}/${parseUuid(id)}.json`;
const recordLimit = 16n * 1024n * 1024n;

export class WebResearch {
  private running = new Map<string, AbortController>();
  private files: ForestFiles;

  constructor(root: string, private provider: ReturnType<typeof deepSeekWebResearch>, private revision: () => number) {
    this.files = new ForestFiles(root);
  }

  get activeCount() { return this.running.size; }

  cancel(id: unknown) {
    this.running.get(parseUuid(id))?.abort(new Error("Web research canceled."));
  }

  cancelAll() {
    for (const id of this.running.keys()) this.cancel(id);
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

  async run(revision: unknown, value: unknown, input: unknown): Promise<WebResearchRecord> {
    const id = parseUuid(value);
    const request = webResearchRequest.safeParse(input);
    if (!request.success) throw new Error("Enter a valid query or HTTP or HTTPS URL.");
    if (this.running.has(id)) throw new Error("This web research request is already running.");
    const controller = new AbortController();
    this.running.set(id, controller);
    const { signal } = controller;
    const check = () => {
      signal.throwIfAborted();
      if (revision !== this.revision()) throw new Error("The DeepSeek credential changed. Try again with the current account.");
    };
    const path = recordPath(id);
    try {
      check();
      try {
        await this.files.stat(path);
        throw new Error("This web research request has already completed.");
      } catch (error) { if (!missing(error)) throw error; }
      const command = request.data;
      let result;
      if (command.kind === "search") {
        const hits = await this.provider.search(revision, { query: command.query, count: command.count }, signal);
        result = { kind: "search" as const, query: command.query, hits };
      } else {
        let search;
        if (command.searchId) {
          const origin = await this.read(command.searchId);
          if (origin.kind !== "search" || !origin.hits.some(hit => hit.url === command.url)) throw new Error("The URL was not in the selected search.");
          search = { id: origin.id, query: origin.query };
        }
        const page = await this.provider.fetch(revision, { url: command.url }, signal);
        result = { kind: "fetch" as const, url: command.url, ...page, ...(search && { search }) };
      }
      check();
      const record = { version: 1 as const, id, completedAt: new Date().toISOString(), ...result };
      await this.files.directory(directory);
      await this.files.write(path, JSON.stringify(record, null, 2) + "\n", { createOnly: true, beforeCommit: async () => check() });
      return record;
    } finally { this.running.delete(id); }
  }
}
