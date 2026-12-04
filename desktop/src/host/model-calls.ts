import { randomUUID } from "node:crypto";
import { realpath } from "node:fs/promises";
import type { DeepSeekTransport } from "../providers/deepseek";
import type { SpeechSocketEvents } from "../providers/deepseek-media";
import type { ChatRecordV1, ChatRequestSnapshot } from "../shared/forest-contracts";
import type { ModelCall, ModelCallConversation, ModelCallSummary } from "../shared/model-calls";
import { savedConversationCalls } from "../shared/model-calls";
import { chatTitle } from "../shared/chat-summary";
import type { ModelProvider } from "../shared/provider-contracts";
import { ForestFiles, missing } from "../store/files";
import { captureExchange, captureSpeechSocket, safeTrafficSnapshot, type BinaryResponse } from "./provider-exchange";

type Inspect = NonNullable<Parameters<ModelProvider["answer"]>[2]>;

export interface TrafficOrigin {
  root?: string;
  feature: string;
  initiator?: string;
  conversation?: ModelCallConversation;
  binaryResponse?: BinaryResponse;
}

function summary({ id, startedAt, feature, conversation, provider, endpoint, hasResponse, scope, source, status,
  model, initiator, finishedAt, transport }: ModelCall): ModelCallSummary {
  return { id, startedAt, feature, conversation, provider, endpoint, hasResponse, scope, source, status, model, initiator, finishedAt, transport };
}

const entryName = (id: string) => encodeURIComponent(id);
const validId = /^[a-z0-9-]{1,64}(?::(?:[0-9]+|reply))?$/i;

class TrafficStore {
  private queue = Promise.resolve<unknown>(undefined);
  private readonly live = new Map<string, ModelCall>();
  private readonly active = new Set<string>();
  private readonly directory: string;

  constructor(private readonly files: Promise<ForestFiles> | undefined, forest: boolean, private readonly changed: () => void) {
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

  private file(id: string, kind: "call" | "record" | "summary") {
    return `${this.directory}/${entryName(id)}.${kind}.json`;
  }

  private async persist(call: ModelCall) {
    const files = await this.writable();
    if (files) {
      // Publish the list fields and details together. Listing only reads the first line.
      await files.write(this.file(call.id, "call"), `[${JSON.stringify(summary(call))},\n${JSON.stringify(call)}]`);
    } else this.live.set(call.id, { ...call });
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
    const names = new Set((await this.entries()).filter(entry => entry.isFile()).map(entry => entry.name));
    const published = new Set<string>();
    const calls = await Promise.all([...names].filter(name => name.endsWith(".call.json")).map(async name => {
      try {
        const line = await files.readFirstLine(`${this.directory}/${name}`);
        const call = JSON.parse(line.slice(1, -1)) as ModelCallSummary;
        if (!call || !validId.test(call.id) || `${entryName(call.id)}.call.json` !== name) return;
        published.add(name);
        return call;
      } catch { return undefined; }
    }));
    // Existing split records may have stale or missing summaries. Upgrade from the
    // full record once, outside the normal list path for already upgraded entries.
    for (const name of names) {
      if (!name.endsWith(".record.json")) continue;
      const stem = name.slice(0, -".record.json".length);
      const recordFile = `${this.directory}/${name}`;
      if (!published.has(`${stem}.call.json`)) {
        const call = await this.readJson<ModelCall>(recordFile).catch(() => undefined);
        if (!call || !validId.test(call.id) || entryName(call.id) !== stem) continue;
        calls.push(summary(call));
        try { await this.persist(call); } catch { continue; }
      }
      // Only remove legacy files after their replacement has been published.
      await files.remove(recordFile).catch(() => {});
      if (names.has(`${stem}.summary.json`)) await files.remove(`${this.directory}/${stem}.summary.json`).catch(() => {});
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
      const call = this.live.get(id) ?? (await this.readJson<[ModelCallSummary, ModelCall]>(this.file(id, "call")))?.[1]
        ?? await this.readJson<ModelCall>(this.file(id, "record"));
      return call && this.recovered(call);
    });
  }

  start(call: ModelCall) {
    return this.serial(async () => {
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
    return this.serial(async () => {
      this.active.clear();
      this.live.clear();
      const files = await this.files;
      if (files) {
        for (const entry of await this.entries()) {
          if (!/\.(call|record|summary)\.json$/.test(entry.name) && !/^\.drawbridge-[a-f0-9-]+\.tmp$/i.test(entry.name)) continue;
          await files.remove(`${this.directory}/${entry.name}`);
        }
      }
      this.changed();
    });
  }

  recover(chats: () => Promise<ChatRecordV1[]>) {
    return this.serial(async () => {
      const marker = `${this.directory}/legacy-import.json`;
      if (await this.readJson(marker)) return;
      const existing = new Set((await this.entries()).map(entry => entry.name));
      for (const chat of await chats()) {
        const conversation = { id: chat.id, label: chatTitle(chat) };
        for (const turn of chat.turns) {
          for (const call of savedConversationCalls(turn.attempt, conversation)) {
            if (call.snapshot) call.snapshot = safeTrafficSnapshot(call.snapshot);
            if (!existing.has(`${entryName(call.id)}.call.json`) && !existing.has(`${entryName(call.id)}.record.json`)) await this.persist(call);
          }
        }
      }
      await (await this.writable())?.write(marker, JSON.stringify({ complete: true }));
      this.changed();
    });
  }
}

export class ModelCallHistory {
  private readonly stores = new Map<string, TrafficStore>();
  private readonly app: TrafficStore;
  private readonly shutdown = new AbortController();
  private readonly pending = new Set<Promise<void>>();

  constructor(private readonly changed = () => {}, profile?: string) {
    this.app = new TrafficStore(profile ? realpath(profile).then(root => new ForestFiles(root)) : undefined, false, changed);
  }

  private store(root?: string) {
    if (!root) return this.app;
    let store = this.stores.get(root);
    if (!store) {
      store = new TrafficStore(Promise.resolve(new ForestFiles(root)), true, this.changed);
      this.stores.set(root, store);
    }
    return store;
  }

  list(root?: string) { return this.store(root).list(); }
  read(id: string, root?: string) { return this.store(root).read(id); }
  clear(root?: string) { return this.store(root).clear(); }
  recover(root: string, chats: () => Promise<ChatRecordV1[]>) { return this.store(root).recover(chats); }

  get activeCount() { return this.pending.size; }

  async cancelAll() {
    this.shutdown.abort();
    await Promise.all(this.pending);
  }

  private track() {
    const { promise, resolve } = Promise.withResolvers<void>();
    this.pending.add(promise);
    return () => { this.pending.delete(promise); resolve(); };
  }

  private entry(origin: TrafficOrigin, provider: ModelCall["provider"]): ModelCall {
    const { root, feature, conversation, initiator = conversation?.label ?? "User" } = origin;
    return { id: randomUUID(), startedAt: Date.now(), feature, initiator, conversation, provider, hasResponse: false,
      scope: root ? "forest" : "app", source: provider === "mock" ? "mock" : "provider", status: "running" };
  }

  async request<T>(transport: DeepSeekTransport, origin: TrafficOrigin, save: Inspect | undefined,
    run: (capture: { transport: DeepSeekTransport; inspect: Inspect }) => Promise<T>): Promise<T> {
    const store = this.store(origin.root);
    let done: (() => void) | undefined;
    let next = this.entry(origin, "deepseek");
    let current = next;
    let safeSnapshot = safeTrafficSnapshot;
    const captures: { call: ModelCall; finish(): Promise<void> }[] = [];
    const inspect: Inspect = async (snapshot, received) => {
      const saved = safeSnapshot({ ...snapshot, callId: current.id, calledAt: current.startedAt });
      current.snapshot = saved;
      await save?.(saved, received);
    };
    let result: T | undefined;
    let failure: unknown;
    try {
      result = await run({ inspect, transport: (url, init) => {
        this.shutdown.signal.throwIfAborted();
        done ??= this.track();
        const call = current = next;
        next = this.entry(origin, "deepseek");
        const signal = init.signal ? AbortSignal.any([init.signal, this.shutdown.signal]) : this.shutdown.signal;
        const exchange = captureExchange(call, url, { ...init, signal }, transport, record => store.start(record), origin.binaryResponse);
        safeSnapshot = exchange.safeSnapshot;
        captures.push({ call, finish: exchange.finish });
        return exchange.response;
      } });
      return result;
    } catch (error) {
      failure = error;
      throw error;
    } finally {
      const status = result && typeof result === "object" && "status" in result ? result.status : undefined;
      try {
        await Promise.all(captures.map(async ({ call, finish }) => {
          await finish().catch(() => console.warn("Could not finish copying Provider exchange"));
          if (captures.length === 1) {
            if (status === "canceled") call.status = "canceled";
            else if (call.status === "completed" && (status === "failed" || failure)) call.status = "failed";
          }
          await store.finish(call).catch(() => console.warn("Could not finish Provider traffic record"));
        }));
      } finally { done?.(); }
    }
  }

  async speechSocket<T>(origin: TrafficOrigin, key: string, signal: AbortSignal,
    run: (events: SpeechSocketEvents, active: AbortSignal) => Promise<T>) {
    this.shutdown.signal.throwIfAborted();
    const active = AbortSignal.any([signal, this.shutdown.signal]);
    const store = this.store(origin.root);
    const call = this.entry(origin, "deepseek");
    const capture = captureSpeechSocket(call, key, record => store.start(record));
    const done = this.track();
    try {
      const result = await run(capture.events, active);
      await capture.finish(true, active);
      return result;
    } catch (error) {
      await capture.finish(false, active, error);
      throw error;
    } finally {
      await store.finish(call).catch(() => console.warn("Could not finish Provider traffic record"));
      done();
    }
  }

  async local<T>(origin: TrafficOrigin, save: Inspect | undefined, run: (inspect: Inspect) => T | Promise<T>): Promise<T> {
    const store = this.store(origin.root);
    const call = this.entry(origin, "mock");
    try {
      const result = await run(async (snapshot, received) => {
        const saved = { ...snapshot, callId: call.id, calledAt: call.startedAt };
        if (!call.snapshot) await store.start({ ...call, snapshot: saved }).catch(() => console.warn("Could not start local traffic record"));
        call.snapshot = saved;
        call.hasResponse = saved.response !== undefined;
        await save?.(saved, received);
      });
      const status = result && typeof result === "object" && "status" in result ? result.status : undefined;
      call.status = status === "failed" || status === "canceled" ? status : "completed";
      return result;
    } catch (error) {
      call.status = "failed";
      throw error;
    } finally {
      call.finishedAt = Date.now();
      await store.finish(call).catch(() => console.warn("Could not finish local traffic record"));
    }
  }
}
