import { expect, spyOn, test } from "bun:test";
import { mkdtemp, mkdir, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRequire } from "node:module";
import { ConversationJobs } from "../../src/jobs/conversation-attempts";
import { message, now, uuid } from "../../src/jobs/conversation-records";
import { MockModel } from "../../src/providers/mock/protocol/model";
import type { ChatRecordV1 } from "../../src/shared/forest-contracts";
import { ForestFiles } from "../../src/store/files";
import { ForestStore } from "../../src/store/forest-store";

const require = createRequire(import.meta.url);
const fs = require("node:fs/promises");
const { createForestSession } = require("../../src/host/services/forest-session.ts");

test("session open recovers an interrupted Attempt after a transient Conversation index read failure", async () => {
  const profile = await realpath(await mkdtemp(join(tmpdir(), "drawbridge-transient-index-")));
  const root = join(profile, "Forest");
  const session = createForestSession({ profile, ForestStore, ConversationJobs,
    ForestDiscovery: class {}, WebResearchRecords: class {}, WebResearchJobs: class { async cancelAll() {} },
    model: { provider: new MockModel(0), webResearch: () => ({}) }, history: { binaryCapture: () => false }, onSwitch() {} });
  const read = ForestFiles.prototype.read;
  try {
    await mkdir(root);
    const store = await ForestStore.open(root);
    const id = uuid(), treeId = uuid();
    const attempt = { id: uuid(), status: "running" as const, startedAt: now() };
    await store.createChat({ version: 1, id, treeId, turns: [{ question: message("Interrupted question"), attempt }] },
      { version: 1, id: treeId, root: { kind: "chat", chatId: id }, title: "Interrupted", overrides: {} });
    const path = `.meta/conversation/${id}.json`;
    await fs.appendFile(join(root, path), "\n");
    let busy = true;
    ForestFiles.prototype.read = async function(name) {
      if (this.root === root && name === path && busy) {
        busy = false;
        throw Object.assign(new Error("Busy Conversation"), { code: "EBUSY" });
      }
      return read.call(this, name);
    };
    const opened = await session.open(root);
    expect(busy).toBe(false);
    expect((await session.current(opened.sessionId).store.readChat(id)).turns[0].attempt)
      .toMatchObject({ id: attempt.id, status: "interrupted" });
  } finally {
    ForestFiles.prototype.read = read;
    await session.shutdown();
    await rm(profile, { recursive: true, force: true });
  }
});

test("Provider cancellation replay releases the retired Forest lock", async () => {
  const profile = await realpath(await mkdtemp(join(tmpdir(), "drawbridge-retire-")));
  const first = join(profile, "first"), second = join(profile, "second");
  const queued = Promise.withResolvers<ChatRecordV1>();
  const releaseQueue = Promise.withResolvers<void>();
  const retirementFailed = Promise.withResolvers<void>();
  const warning = spyOn(console, "warn").mockImplementation(message => {
    if (message === "Could not drain Forest work after switching") retirementFailed.resolve();
  });
  const failure = new Error("Could not persist queued cancellation");
  const write = ForestFiles.prototype.write;
  let failed = false;
  ForestFiles.prototype.write = async function (name, data, ...options) {
    if (this.root === first && /^\.meta\/conversation\/[0-9a-f-]+\.json$/.test(name)) {
      const record: ChatRecordV1 = JSON.parse(String(data));
      if (record.turns[0].attempt.status === "queued") {
        queued.resolve(record);
        await releaseQueue.promise;
      } else if (record.turns[0].attempt.status === "canceled" && !failed) {
        failed = true;
        throw failure;
      }
    }
    return write.call(this, name, data, ...options);
  };
  const session = createForestSession({ profile, ForestStore, ConversationJobs,
    ForestDiscovery: class {}, WebResearchRecords: class {}, WebResearchJobs: class { async cancelAll() {} },
    model: { provider: new MockModel(0), webResearch: () => ({}) }, history: { binaryCapture: () => false }, onSwitch() {} });
  try {
    await Promise.all([mkdir(first), mkdir(second)]);
    const opened = await session.open(first);
    const submission = Promise.allSettled([session.current(opened.sessionId).jobs.sendQuestion({ target: { kind: "standalone" }, question: "Queued before switching Providers." })]);
    const { id, turns: [{ attempt }] } = await queued.promise;
    const canceled = Promise.allSettled([session.cancelAll()]);
    releaseQueue.resolve();
    expect(await canceled).toEqual([{ status: "rejected", reason: failure }]);
    expect(await submission).toEqual([{ status: "rejected", reason: failure }]);

    const next = await session.open(second);
    await retirementFailed.promise;
    expect(session.isOpen(first)).toBe(true);
    await session.cancelAll();
    expect(session.isOpen(first)).toBe(false);
    expect(session.current(next.sessionId).root).toBe(second);
    expect((await (await ForestStore.open(first)).readChat(id)).turns[0].attempt).toMatchObject({ id: attempt.id, status: "canceled" });
  } finally {
    releaseQueue.resolve();
    ForestFiles.prototype.write = write;
    warning.mockRestore();
    await session.shutdown();
    await rm(profile, { recursive: true, force: true });
  }
}, 15_000);

test("switching Forests invalidates the old session and cancels session-scoped work", async () => {
  const profile = await realpath(await mkdtemp(join(tmpdir(), "drawbridge-session-")));
  const first = join(profile, "first"), second = join(profile, "second");
  let locks = 0;
  const webJobs: { canceled: boolean }[] = [];
  const switched: string[] = [];
  const acquireLock = async () => { locks++; return { close() { locks--; } }; };
  class ForestStore {
    static async open() { return { explorerSnapshot: async () => ({ forest: {} }), snapshot: async () => ({ chats: [] }) }; }
  }
  class ConversationJobs {
    activeCount = 0; activeAnswers = 0;
    async recoverInterrupted() {}
    async cancelAll() {}
    async settled() {}
  }
  class ForestDiscovery {}
  class WebResearchRecords {}
  class WebResearchJobs {
    activeCount = 0;
    job = { canceled: false };
    constructor() { webJobs.push(this.job); }
    cancelAll() { this.job.canceled = true; }
  }
  try {
    await mkdir(first); await mkdir(second);
    const session = createForestSession({ profile, ForestStore, ConversationJobs, ForestDiscovery, WebResearchJobs, WebResearchRecords, acquireLock,
      model: { provider: {}, webResearch: () => ({}), filesAccount: () => ({ revision: 0 }) },
      history: { binaryCapture: () => false }, onSwitch: (active: { sessionId: string }) => switched.push(active.sessionId) });
    const opened = await session.open(first);
    expect(session.current(opened.sessionId).root).toBe(first);
    const response = Promise.withResolvers<string>();
    const pending = session.perform(session.current(opened.sessionId), () => response.promise)
      .then(() => undefined, (error: Error) => error.message);
    const [next, restored] = await Promise.all([session.open(second), session.restore()]);
    expect(restored.sessionId).toBe(next.sessionId);
    expect(() => session.current(opened.sessionId)).toThrow("Forest is no longer active");
    expect(session.current(next.sessionId).root).toBe(second);
    expect(webJobs[0].canceled).toBe(true);
    expect(switched).toEqual([opened.sessionId]);
    expect(await session.lastFolder()).toBe(second);
    expect(locks).toBe(2);
    response.resolve("late");
    expect(await pending).toBe("Forest is no longer active");
    await new Promise(resolve => setImmediate(resolve));
    expect(locks).toBe(1);
    await session.shutdown();
    expect(locks).toBe(0);
    await expect(session.open(first)).rejects.toThrow("Drawbridge is closing");
  } finally {
    await rm(profile, { recursive: true, force: true });
  }
});

test("reopening a Forest reserves its lock before the previous session finishes draining", async () => {
  const profile = await realpath(await mkdtemp(join(tmpdir(), "drawbridge-session-reopen-")));
  const first = join(profile, "first"), second = join(profile, "second");
  const originalRealpath = fs.realpath;
  const draining = Promise.withResolvers<void>();
  const retired = Promise.withResolvers<void>();
  const resolving = Promise.withResolvers<void>();
  const resolved = Promise.withResolvers<string>();
  let holdFirstPath = false;
  let releasedFirst = false;
  const acquireLock = async () => {
    const isFirst = releasedFirst === false && !opened.length;
    return { close() { if (isFirst) releasedFirst = true; } };
  };
  fs.realpath = (folder: string) => {
    if (holdFirstPath && folder === first) { resolving.resolve(); return resolved.promise; }
    return originalRealpath(folder);
  };
  const opened: string[] = [];
  class ForestStore {
    static async open(root: string) {
      opened.push(root);
      return { explorerSnapshot: async () => ({ forest: {} }), snapshot: async () => ({ chats: [] }) };
    }
  }
  class ConversationJobs {
    activeAnswers = 0;
    constructor(_store: unknown, _provider: unknown, _recognize: unknown, private readonly root: string) {}
    async recoverInterrupted() {}
    async cancelAll() {}
    settled() {
      if (this.root !== first) return Promise.resolve();
      draining.resolve();
      return retired.promise;
    }
  }
  class WebResearchJobs {
    activeCount = 0;
    async cancelAll() {}
  }
  const session = createForestSession({ profile, ForestStore, ConversationJobs, WebResearchJobs, acquireLock,
    ForestDiscovery: class {}, WebResearchRecords: class {}, model: { provider: {}, webResearch: () => ({}) },
    history: { binaryCapture: () => false }, onSwitch() {} });
  try {
    await mkdir(first); await mkdir(second);
    await session.open(first);
    await session.open(second);
    await draining.promise;
    holdFirstPath = true;
    const reopened = session.open(first);
    await resolving.promise;
    resolved.resolve(first);
    retired.resolve();
    const current = await reopened;
    expect(session.current(current.sessionId).root).toBe(first);
    expect(session.isOpen(first)).toBe(true);
    expect(releasedFirst).toBe(false);
    expect(opened).toEqual([first, second]);
    await session.shutdown();
    expect(releasedFirst).toBe(true);
  } finally {
    resolved.resolve(first);
    retired.resolve();
    fs.realpath = originalRealpath;
    await rm(profile, { recursive: true, force: true });
  }
});
