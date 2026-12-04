import { randomUUID } from "node:crypto";
import { realpath } from "node:fs/promises";
import type { DeepSeekTransport } from "../providers/deepseek";
import type { SpeechSocketEvents } from "../providers/deepseek-media";
import { deepSeekUsage } from "../shared/deepseek-usage";
import type { ChatRecordV1, ChatRequestSnapshot } from "../shared/forest-contracts";
import type { ModelCall, ModelCallConversation, ModelCallSummary } from "../shared/model-calls";
import { savedConversationCalls } from "../shared/model-calls";
import { chatTitle } from "../shared/chat-summary";
import type { ModelProvider } from "../shared/provider-contracts";
import { ForestFiles, missing } from "../store/files";
import { captureExchange, captureSpeechSocket, type BinaryResponse } from "./provider-exchange";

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

  private file(id: string, kind: "record" | "summary") {
    return `${this.directory}/${entryName(id)}.${kind}.json`;
  }

  private async persist(call: ModelCall) {
    const files = await this.writable();
    if (files) {
      await files.write(this.file(call.id, "record"), JSON.stringify(call));
      await files.write(this.file(call.id, "summary"), JSON.stringify(summary(call)));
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

  list() {
    return this.serial(async () => {
      const names = (await this.entries()).filter(entry => entry.isFile() && entry.name.endsWith(".summary.json"));
      const saved = await Promise.all(names.map(entry => this.readJson<ModelCallSummary>(`${this.directory}/${entry.name}`).catch(() => undefined)));
      const calls = [...Array.from(this.live.values(), summary), ...saved.filter(call => call && validId.test(call.id)) as ModelCallSummary[]];
      return calls.map(call => this.recovered(call)).sort((a, b) => b.startedAt - a.startedAt);
    });
  }

  read(id: string) {
    return this.serial(async () => {
      if (!validId.test(id)) return;
      const call = this.live.get(id) ?? await this.readJson<ModelCall>(this.file(id, "record"));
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
          if (!/\.(record|summary)\.json$/.test(entry.name) && !/^\.drawbridge-[a-f0-9-]+\.tmp$/i.test(entry.name)) continue;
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
            if (!existing.has(`${entryName(call.id)}.record.json`)) await this.persist(call);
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

  private entry(origin: TrafficOrigin, provider: ModelCall["provider"]): ModelCall {
    const { root, feature, conversation, initiator = conversation?.label ?? "User" } = origin;
    return { id: randomUUID(), startedAt: Date.now(), feature, initiator, conversation, provider, hasResponse: false,
      scope: root ? "forest" : "app", source: provider === "mock" ? "mock" : "provider", status: "running" };
  }

  async request<T>(transport: DeepSeekTransport, origin: TrafficOrigin, save: Inspect | undefined,
    run: (capture: { transport: DeepSeekTransport; inspect: Inspect }) => Promise<T>): Promise<T> {
    const store = this.store(origin.root);
    let next = this.entry(origin, "deepseek");
    let current = next;
    const captures: { call: ModelCall; finish(): Promise<void> }[] = [];
    const inspect: Inspect = async (snapshot, received) => {
      const saved = { ...snapshot, callId: current.id, calledAt: current.startedAt };
      current.snapshot = saved;
      await save?.(saved, received);
    };
    let result: T | undefined;
    let failure: unknown;
    try {
      result = await run({ inspect, transport: (url, init) => {
        const call = current = next;
        next = this.entry(origin, "deepseek");
        const exchange = captureExchange(call, url, init, transport, record => store.start(record), origin.binaryResponse);
        captures.push({ call, finish: exchange.finish });
        return exchange.response;
      } });
      return result;
    } catch (error) {
      failure = error;
      throw error;
    } finally {
      const status = result && typeof result === "object" && "status" in result ? result.status : undefined;
      await Promise.all(captures.map(async ({ call, finish }) => {
        await finish();
        if (captures.length === 1) {
          if (status === "canceled") call.status = "canceled";
          else if (call.status === "completed" && (status === "failed" || failure)) call.status = "failed";
        }
        if (call.snapshot?.response) {
          try {
            const response = JSON.parse(call.snapshot.response);
            call.usage = deepSeekUsage(response);
            if (Array.isArray(response?.choices) || Array.isArray(response?.output)) {
              if (typeof response.id === "string" && response.id) call.providerRequestId ??= response.id;
            }
          } catch { /* An unstructured response has no usage or request ID. */ }
        }
        await store.finish(call).catch(() => console.warn("Could not finish Provider traffic record"));
      }));
    }
  }

  async speechSocket<T>(origin: TrafficOrigin, key: string, signal: AbortSignal, run: (events: SpeechSocketEvents) => Promise<T>) {
    const store = this.store(origin.root);
    const call = this.entry(origin, "deepseek");
    const capture = captureSpeechSocket(call, key, record => store.start(record));
    try {
      const result = await run(capture.events);
      await capture.finish(true, signal);
      return result;
    } catch (error) {
      await capture.finish(false, signal, error);
      throw error;
    } finally {
      await store.finish(call).catch(() => console.warn("Could not finish Provider traffic record"));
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
