import type { ModelCall, ModelCallSummary } from "../../../shared/model-calls";
import { missing, type ForestFiles } from "../../../store/files";

function summary({ id, startedAt, feature, conversation, markdownId, attempt, provider, endpoint, hasResponse, scope, provenance, status,
  model, initiator, finishedAt, transport }: ModelCall): ModelCallSummary {
  return { id, startedAt, feature, conversation, markdownId, attempt, provider, endpoint, hasResponse, scope, provenance, status, model, initiator, finishedAt, transport };
}

const defaultLimits = { bytes: 64 * 1024 * 1024, records: 1000 };
const entryLimit = 2 * 1024 * 1024;

const entryName = (id: string) => encodeURIComponent(id);
const validId = /^[a-z0-9-]{1,64}$/i;

export class TrafficStore {
  private queue = Promise.resolve<unknown>(undefined);
  private epoch = 0;
  private readonly live = new Map<string, ModelCall>();
  private readonly active = new Set<string>();
  private readonly directory: string;
  private retained?: Map<string, number>;
  private retainedBytes = 0;

  constructor(private readonly files: Promise<ForestFiles> | undefined, forest: boolean, private readonly changed: () => void,
    private readonly limits = defaultLimits) {
    this.directory = forest ? ".meta/provider-traffic" : "provider-traffic";
  }

  private serial<T>(run: () => Promise<T>) {
    const task = this.queue.then(run);
    this.queue = task.catch(() => {});
    return task;
  }

  private async writable() {
    const files = await this.files;
    if (!files) return;
    if (this.directory.startsWith(".meta/")) await files.directory(".meta");
    await files.directory(this.directory);
    return files;
  }

  private file(id: string) {
    return `${this.directory}/${entryName(id)}.call.json`;
  }

  // All mutations run on the history queue. Index existing records once, then
  // account for the exact serialized size on every atomic replacement.
  private async retention() {
    if (this.retained) return this.retained;
    const files = await this.files;
    const sizes = new Map<string, number>();
    if (files) {
      const rows: { id: string; time: number; bytes: number }[] = [];
      for (const entry of await this.entries()) {
        if (!entry.isFile() || !entry.name.endsWith(".call.json")) continue;
        let id: string;
        try { id = decodeURIComponent(entry.name.slice(0, -".call.json".length)); } catch { continue; }
        if (!validId.test(id) || entry.name !== entryName(id) + ".call.json") continue;
        const stat = await files.stat(this.file(id)).catch(error => { if (!missing(error)) throw error; });
        if (stat) rows.push({ id, time: Number(stat.mtimeMs), bytes: Number(stat.size) });
      }
      for (const { id, bytes } of rows.sort((a, b) => a.time - b.time)) sizes.set(id, bytes);
    }
    this.retained = sizes;
    this.retainedBytes = Array.from(sizes.values()).reduce((n, size) => n + size, 0);
    await this.trim(sizes);
    return sizes;
  }

  private async trim(sizes: Map<string, number>) {
    for (const [id, bytes] of sizes) {
      if (this.retainedBytes <= this.limits.bytes && sizes.size <= this.limits.records) break;
      if (this.active.has(id)) continue;
      await (await this.files)?.remove(this.file(id));
      this.live.delete(id);
      sizes.delete(id);
      this.retainedBytes -= bytes;
    }
  }

  private async persist(call: ModelCall) {
    const files = await this.writable();
    const sizes = await this.retention();
    const serialize = () => `[${JSON.stringify(summary(call))},\n${JSON.stringify(call)}]`;
    let data = serialize();
    if (Buffer.byteLength(data) > entryLimit) {
      call = { ...summary(call), error: "Diagnostic details omitted because the record exceeded the size limit." };
      data = serialize();
      if (Buffer.byteLength(data) > entryLimit) throw new Error("Provider traffic summary exceeds the size limit.");
    }
    if (files) {
      // Publish the list fields and details together so current records list without reading payloads.
      await files.write(this.file(call.id), data);
    } else this.live.set(call.id, { ...call });
    const bytes = Buffer.byteLength(data);
    this.retainedBytes += bytes - (sizes.get(call.id) ?? 0);
    sizes.delete(call.id);
    sizes.set(call.id, bytes);
    await this.trim(sizes);
  }

  private async readJson<T>(path: string) {
    const files = await this.files;
    if (!files) return;
    try { return JSON.parse((await files.read(path)).toString("utf8")) as T; }
    catch (error) { if (!missing(error)) throw error; }
  }

  private async entries() {
    const files = await this.files;
    if (!files) return [];
    try { return await files.entries(this.directory); }
    catch (error) { if (missing(error)) return []; throw error; }
  }

  private recovered<T extends ModelCallSummary>(call: T): T {
    return call.status === "running" && !this.active.has(call.id) ? { ...call, status: "interrupted" } : call;
  }

  private async listedCalls() {
    const files = await this.files;
    if (!files) return [];
    await this.retention();
    const current = (await this.entries()).filter(entry => entry.isFile() && entry.name.endsWith(".call.json")).map(entry => entry.name);
    const calls: (ModelCallSummary | undefined)[] = [];
    const read = async (name: string) => {
      try {
        const line = await files.readFirstLine(`${this.directory}/${name}`);
        const call = JSON.parse(line.slice(1, -1)) as ModelCallSummary;
        if (!call || !validId.test(call.id) || `${entryName(call.id)}.call.json` !== name) return;
        return call.provenance === "captured" ? call : undefined;
      } catch { return undefined; }
    };
    for (let offset = 0; offset < current.length; offset += 8) {
      calls.push(...await Promise.all(current.slice(offset, offset + 8).map(read)));
    }
    return calls.filter((call): call is ModelCallSummary => !!call);
  }

  list() {
    return this.serial(async () => {
      const calls = [...Array.from(this.live.values(), summary), ...await this.listedCalls()];
      return calls.map(call => this.recovered(call)).sort((a, b) => b.startedAt - a.startedAt);
    });
  }

  read(id: string) {
    return this.serial(async () => {
      if (!validId.test(id)) return;
      const call = this.live.get(id) ?? (await this.readJson<[ModelCallSummary, ModelCall]>(this.file(id)))?.[1];
      if (call?.id === id && call.provenance === "captured") return this.recovered(call);
    });
  }

  captureEpoch() { return this.epoch; }

  start(call: ModelCall, epoch: number) {
    return this.serial(async () => {
      if (epoch !== this.epoch) return;
      this.active.add(call.id);
      await this.persist(call);
      this.changed();
    });
  }

  finish(call: ModelCall) {
    return this.serial(async () => {
      // A scoped clear during an in-flight request must not recreate its record.
      if (!this.active.delete(call.id)) return;
      await this.persist(call);
      this.changed();
    });
  }

  clear() {
    this.epoch++;
    return this.serial(async () => {
      this.active.clear();
      this.live.clear();
      this.retained = undefined;
      this.retainedBytes = 0;
      const files = await this.files;
      if (files) {
        for (const entry of await this.entries()) {
          if (!/\.call\.json$/.test(entry.name) && !/^\.drawbridge-[a-f0-9-]+\.tmp$/i.test(entry.name)) continue;
          await files.remove(`${this.directory}/${entry.name}`);
        }
      }
      this.changed();
    });
  }
}
