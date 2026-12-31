import { randomUUID } from "node:crypto";
import { realpath } from "node:fs/promises";
import type { InspectProviderExchange, ProviderTrafficRecorder, ProviderTransport, TrafficOrigin, WebSocketCaptureEvents } from "../../../providers/traffic";
import type { ChatRecordV1 } from "../../../shared/forest-contracts";
import type { ModelCall } from "../../../shared/model-calls";
import { ForestFiles } from "../../../store/files";
import { captureExchange, captureSpeechSocket, safeTrafficSnapshot } from "./exchange";
import { TrafficStore } from "./traffic-store";

export class ModelCallHistory implements ProviderTrafficRecorder {
  private readonly stores = new Map<string, TrafficStore>();
  private readonly app: TrafficStore;
  private shutdown = new AbortController();
  private readonly binary = new Set<TrafficStore>();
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
  binaryCapture(root?: string, enabled?: boolean) {
    const store = this.store(root);
    if (enabled !== undefined && this.binary.has(store) !== enabled) {
      if (enabled) this.binary.add(store);
      else this.binary.delete(store);
      this.changed();
    }
    return this.binary.has(store);
  }
  clear(root?: string) {
    this.binaryCapture(root, false);
    return this.store(root).clear();
  }
  recover(root: string, chats: () => Promise<ChatRecordV1[]>) { return this.store(root).recover(chats); }

  get activeCount() { return this.pending.size; }

  async cancelAll() {
    this.shutdown.abort();
    await Promise.all(this.pending);
  }

  resume() { this.shutdown = new AbortController(); }

  private track() {
    const { promise, resolve } = Promise.withResolvers<void>();
    this.pending.add(promise);
    return () => { this.pending.delete(promise); resolve(); };
  }

  private entry(origin: TrafficOrigin, provider: ModelCall["provider"]): ModelCall {
    const { root, feature, conversation, markdownId, initiator = conversation?.label ?? (markdownId ? "Markdown" : "User") } = origin;
    return { id: randomUUID(), startedAt: Date.now(), feature, initiator, conversation, markdownId, provider, hasResponse: false,
      scope: root ? "forest" : "app", source: provider === "mock" ? "mock" : "provider", status: "running" };
  }

  async request<T>(transport: ProviderTransport, origin: TrafficOrigin, save: InspectProviderExchange | undefined,
    run: (capture: { transport: ProviderTransport; inspect: InspectProviderExchange }) => Promise<T>): Promise<T> {
    const shutdown = this.shutdown.signal;
    const store = this.store(origin.root);
    const epoch = store.captureEpoch();
    const captureBinary = this.binary.has(store);
    let done: (() => void) | undefined;
    let next = this.entry(origin, origin.provider ?? "deepseek");
    let current = next;
    let safeSnapshot = safeTrafficSnapshot;
    const captures: { call: ModelCall; finish(): Promise<void> }[] = [];
    const inspect: InspectProviderExchange = async (snapshot, received) => {
      const saved = safeSnapshot({ ...snapshot, callId: current.id, calledAt: current.startedAt });
      current.snapshot = saved;
      await save?.(saved, received);
    };
    let result: T | undefined;
    let failure: unknown;
    try {
      result = await run({ inspect, transport: (url, init) => {
        shutdown.throwIfAborted();
        done ??= this.track();
        const call = current = next;
        call.attempt = origin.nextAttemptCall?.();
        next = this.entry(origin, origin.provider ?? "deepseek");
        const signal = init.signal ? AbortSignal.any([init.signal, shutdown]) : shutdown;
        const exchange = captureExchange(call, url, { ...init, signal }, transport, record => store.start(record, epoch),
          origin.binaryResponse, origin.responseMetadata, captureBinary);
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
    run: (events: WebSocketCaptureEvents, active: AbortSignal) => Promise<T>) {
    this.shutdown.signal.throwIfAborted();
    const active = AbortSignal.any([signal, this.shutdown.signal]);
    const store = this.store(origin.root);
    const epoch = store.captureEpoch();
    const call = this.entry(origin, origin.provider ?? "deepseek");
    const capture = captureSpeechSocket(call, key, record => store.start(record, epoch), this.binary.has(store));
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

  async local<T>(origin: TrafficOrigin, save: InspectProviderExchange | undefined, run: (inspect: InspectProviderExchange, signal: AbortSignal) => T | Promise<T>,
    signal?: AbortSignal): Promise<T> {
    const active = signal ? AbortSignal.any([signal, this.shutdown.signal]) : this.shutdown.signal;
    active.throwIfAborted();
    const store = this.store(origin.root);
    const call = this.entry(origin, "mock");
    call.attempt = origin.nextAttemptCall?.();
    const started = store.start({ ...call }, store.captureEpoch()).catch(() => console.warn("Could not start local traffic record"));
    const done = this.track();
    try {
      const result = await run(async (snapshot, received) => {
        const saved = safeTrafficSnapshot({ ...snapshot, callId: call.id, calledAt: call.startedAt });
        call.snapshot = saved;
        call.hasResponse = saved.response !== undefined;
        await save?.(saved, received);
      }, active);
      const status = result && typeof result === "object" && "status" in result ? result.status : undefined;
      call.status = active.aborted ? "canceled" : status === "failed" || status === "canceled" ? status : "completed";
      return result;
    } catch (error) {
      call.status = active.aborted ? "canceled" : "failed";
      call.error = error instanceof Error ? error.message : "Local Provider request failed.";
      throw error;
    } finally {
      call.finishedAt = Date.now();
      await started;
      await store.finish(call).catch(() => console.warn("Could not finish local traffic record"));
      done();
    }
  }
}
