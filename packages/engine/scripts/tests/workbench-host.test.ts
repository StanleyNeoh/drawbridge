import { expect, test } from "bun:test";
import { mkdir, mkdtemp, readdir, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { createCanvas } from "@napi-rs/canvas";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import * as hostServices from "../../src/host/host-services";
import { MockModel } from "../../src/providers/mock/protocol/model";
import { withAbort } from "../../src/shared/abort";
import type { ChatRecordV1 } from "../../src/shared/forest-contracts";
import type { MockProviderModel } from "../../src/providers/mock/provider";
import { providerToolDefinitions, type ChatProviderRequest } from "../../src/shared/provider-contracts";
import { conversationToolSettings, toolDefinitions } from "../../src/shared/tool-contracts";
import type { ForestSession } from "../../src/shared/host-contracts";
import { ForestFiles } from "../../src/store/files";
import { ForestStore } from "../../src/store/forest-store";
import { registerForestHandlers } from "../../src/host/ipc";
import { workspaceLifecycle } from "../../src/host/ipc/workspace-flush";
import { loadLayout, saveLayout } from "../../src/host/services/layout-files";
import type { MessageBoxOptions, RequestHandler } from "../../src/host/ports";

function closeFixture() {
  const prompts: MessageBoxOptions[] = [];
  const choices: number[] = [];
  const actions: string[] = [];
  const lifecycle = workspaceLifecycle(async options => {
    prompts.push(options);
    return { response: choices.shift() ?? options.cancelId ?? 0 };
  });
  const close = (running = false) => lifecycle.requestClose({
    hasActiveJobs: () => running,
    async cancelAll() { actions.push("drain"); },
  }, async () => { actions.push("destroy"); });
  return { ...lifecycle, close, actions, choices, prompts };
}

test("close waits for the editor to flush and drains running jobs once", async () => {
  const host = closeFixture();
  const gate = Promise.withResolvers<void>();
  host.onFlush(async () => {
    await gate.promise;
    return { saved: true, dirtyForms: 0, dirtyQuestions: 0 };
  });
  host.choices.push(1);
  const pending = host.close(true);
  expect(await host.close(true)).toBe(false);
  expect(host.actions).toEqual([]);
  expect(host.prompts).toHaveLength(0);
  gate.resolve();
  expect(await pending).toBe(true);
  expect(host.actions).toEqual(["drain", "destroy"]);
  expect(host.prompts).toMatchObject([{ title: "Stop running tasks?", defaultId: 0, cancelId: 0 }]);
});

test("canceling a dirty form prompt keeps the Workbench open and allows quitting later", async () => {
  const host = closeFixture();
  host.onFlush(async () => ({ saved: true, dirtyForms: 2, dirtyQuestions: 0 }));
  expect(await host.close()).toBe(false);
  expect(host.prompts[0].message).toContain("2 unsaved forms");
  expect(host.actions).toEqual([]);
  host.choices.push(1);
  expect(await host.close()).toBe(true);
  expect(host.actions).toEqual(["drain", "destroy"]);
  expect(host.prompts).toHaveLength(2);
});

test("unsent questions protect bulk panel close, Forest switches and quitting", async () => {
  const host = closeFixture();
  host.onFlush(async () => ({ saved: true, dirtyForms: 0, dirtyQuestions: 2 }));
  expect(await host.confirmDiscard(0, 2)).toBe(false);
  expect(await host.beforeSwitch()).toBe(false);
  expect(await host.close()).toBe(false);
  expect(host.prompts).toHaveLength(3);
  for (const prompt of host.prompts) {
    expect(prompt).toMatchObject({ buttons: ["Keep editing", "Discard"], defaultId: 0, cancelId: 0 });
    expect(prompt.message).toContain("2 unsent questions");
  }
  expect(host.actions).toEqual([]);
  host.choices.push(1);
  expect(await host.close()).toBe(true);
});

test("failed Markdown saves offer retry, discard and cancel before quitting", async () => {
  const host = closeFixture();
  const retries: boolean[] = [];
  host.onFlush(async retry => {
    retries.push(retry);
    return { saved: retry, dirtyForms: 0, dirtyQuestions: 0 };
  });
  expect(await host.close()).toBe(false);
  expect(host.prompts[0].buttons).toEqual(["Keep editing", "Retry", "Discard"]);
  expect(host.actions).toEqual([]);
  host.choices.push(1);
  expect(await host.close()).toBe(true);
  expect(retries).toEqual([false, false, true]);
  expect(host.actions).toEqual(["drain", "destroy"]);
});

test("discarding an unsaved document keeps pending questions and forms protected", async () => {
  const host = closeFixture();
  host.onFlush(async () => ({ saved: false, dirtyForms: 1, dirtyQuestions: 1 }));
  host.choices.push(2, 0);
  expect(await host.close()).toBe(false);
  expect(host.prompts[1].message).toContain("1 unsaved form and 1 unsent question");
  expect(host.actions).toEqual([]);
  host.choices.push(2, 1);
  expect(await host.close()).toBe(true);
});

async function openWorkbenchHost(profile: string, selectedFolder: () => string, localModel?: MockProviderModel,
  review?: (options: MessageBoxOptions) => Promise<number>) {
  const handlers = new Map<string, RequestHandler>();
  const closeConfirmed = Promise.withResolvers<void>();
  let destroyed = false;
  const owner = { isDestroyed: () => destroyed, notify() {} };
  const lifecycle = workspaceLifecycle(async () => {
    closeConfirmed.resolve();
    return { response: 1 };
  });
  const work = registerForestHandlers(profile, {
    owner,
    registry: { handle: (name, handler) => { handlers.set(name, handler); } },
    trusted: caller => caller === owner && !destroyed,
    dialog: {
      async showOpenDialog() { return { canceled: false, filePaths: [selectedFolder()] }; },
      async showMessageBox(...args) {
        const options = args.length === 1 ? args[0] : args[1];
        return { response: review ? await review(options) : 1 };
      },
    },
    clipboard: { read: async () => [] },
    credentials: {
      isEncryptionAvailable: () => false,
      encryptString() { throw new Error("Unexpected key write"); },
      decryptString() { throw new Error("Unexpected key read"); },
    },
    transport: async () => { throw new Error("Unexpected network access"); },
    localModel, beforeSwitch: lifecycle.beforeSwitch, save: lifecycle.save,
  });
  const invoke = (operation: string, ...args: unknown[]) => handlers.get("forest:" + operation)!(owner, ...args);
  const close = () => lifecycle.requestClose(work, async () => { destroyed = true; });
  return { work, window: owner, invoke, close, closeConfirmed: closeConfirmed.promise };
}

test("a canceled Attempt's late approval cannot publish or approve its Retry", async () => {
  const profile = await mkdtemp(join(tmpdir(), "drawbridge-publication-"));
  const folder = join(profile, "Forest");
  await mkdir(folder);
  const opened = Promise.withResolvers<void>();
  const late = Promise.withResolvers<number>();
  const retried = Promise.withResolvers<void>();
  let openedOnce = false;
  const host = await openWorkbenchHost(profile, () => folder, new MockModel(0), async () => {
    if (openedOnce) {
      retried.resolve();
      return 1;
    }
    openedOnce = true;
    opened.resolve();
    return late.promise;
  });
  try {
    const { sessionId } = await host.invoke("choose") as ForestSession;
    const { chatId, questionId, attemptId } = await host.invoke("send-question", sessionId, {
      target: { kind: "standalone" }, question: 'Create a Markdown document titled "Late".',
    }) as import("../../src/shared/forest-contracts").QuestionReceipt;
    await opened.promise;
    await host.invoke("cancel", sessionId, attemptId);
    await host.invoke("retry", sessionId, chatId, questionId, attemptId);
    await retried.promise;
    late.resolve(0);
    while (host.work.hasActiveJobs()) await Bun.sleep(10);
    const turn = (await host.invoke("chat", sessionId, chatId) as ChatRecordV1).turns[0];
    expect(turn.previousAttempts?.[0].status).toBe("canceled");
    expect(turn.attempt.status).toBe("canceled");
    expect((await host.invoke("refresh", sessionId) as ForestSession).forest.resources).toHaveLength(0);
  } finally {
    late.resolve(1);
    await host.work.cancelAll();
    await rm(profile, { recursive: true, force: true });
  }
});

test("declining OCR publishes neither a Markdown Document nor a region capture", async () => {
  const profile = await mkdtemp(join(tmpdir(), "drawbridge-ocr-"));
  const folder = join(profile, "Forest");
  await mkdir(folder);
  await writeFile(join(folder, "diagram.png"), createCanvas(80, 40).toBuffer("image/png"));
  const store = await ForestStore.open(folder);
  await store.explorerSnapshot();
  const { resourceId } = (await store.readManifest()).resources[0];
  const prompts: MessageBoxOptions[] = [];
  const host = await openWorkbenchHost(profile, () => folder, {
    propose: new MockModel(0).propose,
    async answer() {
      return { status: "completed", answer: { text: "", citations: [], research: {
        answerMarkdown: "", localCitations: [], toolCalls: [
          { name: "ocr_to_markdown", region: { x: 0, y: 0, width: 0.5, height: 0.5 } },
        ],
      } } };
    },
  }, async options => { prompts.push(options); return 1; });
  try {
    const { sessionId } = await host.invoke("choose") as ForestSession;
    const { chatId } = await host.invoke("send-question", sessionId, {
      target: { kind: "document", resourceId }, question: "Save text from the upper left quarter.",
    }) as { chatId: string };
    while (host.work.hasActiveJobs()) await Bun.sleep(10);
    expect(prompts[0]?.detail).toContain("Simulated text recognized in selected-region.png");
    expect((await host.invoke("chat", sessionId, chatId) as ChatRecordV1).turns[0].attempt.status).toBe("canceled");
    const files = await readdir(folder, { recursive: true });
    expect(files.filter(file => /\.(png|md)$/i.test(file))).toEqual(["diagram.png"]);
  } finally {
    await host.work.cancelAll();
    await rm(profile, { recursive: true, force: true });
  }
});

test("editor extraction requires file approval and leaves the source link for separate review", async () => {
  const profile = await mkdtemp(join(tmpdir(), "drawbridge-extraction-"));
  const folder = join(profile, "Forest");
  await mkdir(folder);
  const tag = "[\u2693](.meta/redirects/386a3349-54b7-4400-8e30-aa6f5141ac8e.json)";
  const passage = "round" + tag + " disk";
  await writeFile(join(folder, "Source.md"), "A " + passage + ".");
  const opened = Promise.withResolvers<void>();
  const late = Promise.withResolvers<number>();
  const prompts: MessageBoxOptions[] = [];
  const host = await openWorkbenchHost(profile, () => folder, new MockModel(0), async options => {
    prompts.push(options);
    if (prompts.length === 2) { opened.resolve(); return late.promise; }
    return prompts.length === 1 ? 1 : 0;
  });
  try {
    const { sessionId, forest } = await host.invoke("choose") as ForestSession;
    const { resourceId, revision } = forest.resources[0];
    const extract = (requestId = crypto.randomUUID()) => host.invoke("propose", sessionId, resourceId, revision,
      { from: 2, to: 2 + passage.length, quote: passage },
      'Extract into "Shape.md"', requestId);
    expect(await extract()).toMatchObject({ edits: [] });
    expect(prompts[0].detail).toContain("Shape.md");
    expect(prompts[0].detail).toContain("round disk");
    expect(prompts[0].detail).toContain("review the proposed link separately");
    const id = crypto.randomUUID();
    const canceled = extract(id).catch(error => error);
    await opened.promise;
    await host.invoke("cancel-proposal", sessionId, id);
    late.resolve(0);
    expect(await canceled).toBeInstanceOf(Error);
    await expect(readFile(join(folder, "Shape.md"))).rejects.toMatchObject({ code: "ENOENT" });
    expect(await extract()).toMatchObject({ edits: [{ before: passage, replacement: "[Shape](Shape.md)" + tag }] });
    expect(await readFile(join(folder, "Shape.md"), "utf8")).toBe("round disk");
    expect(await readFile(join(folder, "Source.md"), "utf8")).toBe("A " + passage + ".");
  } finally {
    late.resolve(1);
    await host.work.cancelAll();
    await rm(profile, { recursive: true, force: true });
  }
});

test("Markdown traffic attributes suggestions and edit proposals to the document across reopen", async () => {
  const profile = await mkdtemp(join(tmpdir(), "drawbridge-markdown-traffic-"));
  const folder = join(profile, "Forest");
  await mkdir(folder);
  await writeFile(join(folder, "Source.md"), "A round disk.");
  const open = () => openWorkbenchHost(profile, () => folder);
  let host = await open();
  try {
    const session = await host.invoke("choose") as ForestSession;
    const { resourceId, revision } = session.forest.resources[0];
    await host.invoke("complete", session.sessionId, "A ", " disk.", resourceId);
    await host.invoke("propose", session.sessionId, resourceId, revision, { from: 2, to: 7, quote: "round" }, 'Replace "round" with "circular"', crypto.randomUUID());
    await host.work.cancelAll();
    host = await open();
    const restored = await host.invoke("restore") as ForestSession;
    const calls = await host.invoke("model-calls", restored.sessionId) as import("../../src/shared/model-calls").ModelCallSummary[];
    expect(calls.map(call => call.feature).sort()).toEqual(["Markdown edit proposal", "Writing suggestion"]);
    for (const call of calls) {
      expect(call.markdownId).toBe(resourceId);
      const record = await host.invoke("model-call", restored.sessionId, call.id, "forest");
      expect(record).toMatchObject({ markdownId: resourceId, hasResponse: true });
      const body = call.feature === "Writing suggestion" ? { prefix: "A ", suffix: " disk." }
        : { document: { text: "A round disk." }, selection: { from: 2, to: 7, quote: "round" } };
      expect(record).toMatchObject({ snapshot: { body } });
    }
  } finally {
    await host.work.cancelAll();
    await rm(profile, { recursive: true, force: true });
  }
});

test("Markdown suggestion settings control the next Provider request and persist across Forest reopen", async () => {
  const profile = await mkdtemp(join(tmpdir(), "drawbridge-suggestions-"));
  const folder = join(profile, "Forest");
  await mkdir(folder);
  await writeFile(join(folder, "Source.md"), "A useful source.");
  const open = () => openWorkbenchHost(profile, () => folder);
  let host = await open();
  try {
    let session = await host.invoke("choose") as ForestSession;
    const prefix = "a".repeat(1200);
    const suffix = "b".repeat(1200);
    const file = session.forest.resources[0];
    const branch = await host.invoke("create-markdown-branch", session.sessionId, {
      title: "Excerpt", body: "Draft", parent: { kind: "markdown", id: file.resourceId },
      anchor: { version: 1, kind: "markdown-text", revision: file.revision,
        source: { kind: "markdown", resourceId: file.resourceId, relativePath: file.relativePath },
        text: { from: 8, to: 8, quote: "", prefix: "", suffix: "" } },
    }) as { status: string; id: string };
    expect(branch.status).toBe("saved");
    const suggest = async (documentId = branch.id) => {
      const id = session.sessionId;
      await host.invoke("complete", id, prefix, suffix, documentId);
      const [call] = await host.invoke("model-calls", id) as { id: string }[];
      const record = await host.invoke("model-call", id, call.id, "forest") as { snapshot: { body: unknown } };
      return record.snapshot.body;
    };
    const save = (markdownSuggestion: unknown) => host.invoke("research-settings", session.sessionId, null, { markdownSuggestion });
    expect(await suggest()).toEqual({ mode: "window", prefix: prefix.slice(-800), suffix: suffix.slice(0, 800) });
    const window = { mode: "window", before: 950, after: 5 };
    for (const invalid of [{ ...window, before: -1 }, { ...window, after: 1.5 }, { ...window, mode: "unknown" },
      { ...window, before: 0, after: 0 }]) {
      await expect(save(invalid)).rejects.toThrow("Invalid arguments");
    }
    await save(window);
    expect(await suggest()).toEqual({ mode: "window", prefix: prefix.slice(-950), suffix: suffix.slice(0, 5) });
    const full = { ...window, mode: "full", includeParent: true } as const;
    await save(full);
    await host.work.cancelAll();
    host = await open();
    session = await host.invoke("restore") as ForestSession;
    expect(session.forest.settings.markdownSuggestion).toEqual(full);
    expect(await suggest()).toMatchObject({ mode: "full", prefix, suffix,
      parent: { messages: [], evidence: [{ kind: "text", text: "A useful source.", focus: { from: 8, to: 8, unit: "utf16" } }] } });
    expect(await suggest(file.resourceId)).toEqual({ mode: "full", prefix, suffix });
  } finally {
    await host.work.cancelAll();
    await rm(profile, { recursive: true, force: true });
  }
});

test("a tool listed in Settings follows the saved preference across reopen and publishes through an admitted Attempt", async () => {
  const profile = await mkdtemp(join(tmpdir(), "drawbridge-tool-preference-"));
  const folder = join(profile, "Forest");
  await mkdir(folder);
  await writeFile(join(folder, "Source.md"), "A source for the observation.");
  const tool = toolDefinitions.create_markdown_file;
  const prompts: MessageBoxOptions[] = [];
  let approve = false;
  const requests: ChatProviderRequest[] = [];
  const mock = new MockModel(0);
  const open = () => openWorkbenchHost(profile, () => folder, {
    answer(request, signal, inspect, traffic) { requests.push(request); return mock.answer(request, signal, inspect, traffic); },
    propose: mock.propose.bind(mock),
  }, async options => { prompts.push(options); return approve ? 0 : 1; });
  const setting = (current: ForestSession) => conversationToolSettings("markdown", current.forest.settings.toolPreferences)
    .find(row => row.definition.name === tool.name);
  let host = await open();
  try {
    let session = await host.invoke("choose") as ForestSession;
    expect(setting(session)).toEqual({ definition: tool, enabled: true });
    const documentId = session.forest.resources[0].resourceId;
    for (const enabled of [false, true, true]) {
      await host.invoke("research-settings", session.sessionId, null, { toolPreferences: { markdown: { [tool.name]: enabled } } });
      await host.work.cancelAll();
      host = await open();
      session = await host.invoke("restore") as ForestSession;
      expect(setting(session)).toEqual({ definition: tool, enabled });
      const { chatId } = await host.invoke("send-question", session.sessionId, {
        target: { kind: "document", resourceId: documentId }, question: 'Create a Markdown document titled "Observations".',
      }) as { chatId: ChatRecordV1["id"] };
      const latest = async () => ((await host.invoke("chat", session.sessionId, chatId)) as ChatRecordV1).turns[0].attempt;
      let attempt = await latest();
      const deadline = Date.now() + 5000;
      while ((attempt.status === "queued" || attempt.status === "running") && Date.now() < deadline) {
        await Bun.sleep(10);
        attempt = await latest();
      }
      const saved = (await host.invoke("refresh", session.sessionId) as ForestSession).forest.resources.filter(file => file.title === "Observations");
      expect(prompts).toHaveLength(enabled ? (approve ? 2 : 1) : 0);
      if (enabled && !approve) {
        expect(prompts[0]).toMatchObject({ cancelId: 1, defaultId: 1 });
        expect(prompts[0].detail).toContain("Observations");
        expect(prompts[0].detail).toContain("Conversation summary");
        expect(attempt.status).toBe("canceled");
        expect(saved).toHaveLength(0);
        approve = true;
        continue;
      }
      if (attempt.status !== "completed") throw new Error("Expected the admitted Attempt to complete, got " + attempt.status);
      const offered = requests.at(-1)?.[providerToolDefinitions]?.find(definition => definition.name === tool.name);
      expect(offered).toBe(enabled ? tool : undefined);
      expect(saved).toHaveLength(enabled ? 1 : 0);
      expect(attempt.markdownFile?.resourceId).toBe(saved[0]?.resourceId);
      if (enabled) expect(saved[0].parent).toEqual({ kind: "chat", id: chatId });
    }
  } finally {
    await host.work.cancelAll();
    await rm(profile, { recursive: true, force: true });
  }
});

test("a failed close preserves the open Forest and retries queued Attempt cancellation", async () => {
  const temporary = await realpath(tmpdir());
  const profile = await mkdtemp(join(temporary, "drawbridge-close-"));
  const folder = join(profile, "forest");
  const other = join(profile, "other");
  await Promise.all([mkdir(folder), mkdir(other)]);
  const root = await realpath(folder);
  let selectedFolder = root;
  const { work, window, invoke, close, closeConfirmed } = await openWorkbenchHost(profile, () => selectedFolder);
  const queued = Promise.withResolvers<ChatRecordV1>();
  const releaseQueue = Promise.withResolvers<void>();
  const failure = new Error("Could not save the queued Attempt cancellation");
  const write = ForestFiles.prototype.write;
  let failed = false;
  ForestFiles.prototype.write = async function (name, data, ...options) {
    if (this.root === root && /^\.meta\/conversation\/[0-9a-f-]+\.json$/.test(name)) {
      const record: ChatRecordV1 = JSON.parse(String(data));
      const { attempt } = record.turns[0];
      if (attempt.status === "queued") {
        queued.resolve(record);
        await releaseQueue.promise;
      } else if (attempt.status === "canceled" && !failed) {
        failed = true;
        throw failure;
      }
    }
    return write.call(this, name, data, ...options);
  };
  try {
    const { sessionId } = await invoke("choose") as { sessionId: string };
    const submission = Promise.allSettled([invoke("send-question", sessionId, { target: { kind: "standalone" }, question: "Queued while closing" })]);
    const { id: chatId, turns: [{ attempt: { id: attemptId } }] } = await queued.promise;
    const closing = close();
    await closeConfirmed;
    releaseQueue.resolve();
    await expect(closing).rejects.toBe(failure);
    expect(await submission).toEqual([{ status: "rejected", reason: expect.any(Error) }]);
    expect(window.isDestroyed()).toBe(false);
    expect(await invoke("chat", sessionId, chatId)).toMatchObject({ turns: [{ attempt: { id: attemptId, status: "queued" } }] });
    await expect(invoke("complete", sessionId, "For example:")).resolves.toBe(" a source-backed example.");
    expect(await invoke("model-calls", sessionId)).toMatchObject([{ feature: "Writing suggestion", scope: "forest", status: "completed" }]);

    selectedFolder = other;
    const next = await invoke("choose") as { sessionId: string };
    expect(await invoke("model-calls", next.sessionId)).toEqual([]);
    expect(await close()).toBe(true);
    expect(window.isDestroyed()).toBe(true);
    const reopened = await hostServices.ForestStore.open(root);
    expect((await reopened.readChat(chatId)).turns[0].attempt).toMatchObject({ id: attemptId, status: "canceled" });
  } finally {
    releaseQueue.resolve();
    ForestFiles.prototype.write = write;
    if (!window.isDestroyed()) await work.cancelAll();
    if (dirname(profile) === temporary) await rm(profile, { recursive: true, force: true });
  }
});

test("retrying a failed Workbench close saves the running Attempt's cancellation", async () => {
  const temporary = await realpath(tmpdir());
  const profile = await mkdtemp(join(temporary, "drawbridge-close-"));
  const folder = join(profile, "forest");
  await mkdir(folder);
  const root = await realpath(folder);
  const entered = Promise.withResolvers<void>();
  const releaseAnswer = Promise.withResolvers<void>();
  let dispatched = 0;
  const { work, window, invoke, close } = await openWorkbenchHost(profile, () => root, {
    propose: new MockModel(0).propose,
    async answer(_, signal) {
      dispatched++;
      entered.resolve();
      await withAbort(releaseAnswer.promise, signal);
      return { status: "canceled" };
    },
  });
  const write = ForestFiles.prototype.write;
  const failure = new Error("Could not save the running Attempt cancellation");
  let failCancellation = true;
  ForestFiles.prototype.write = async function (name, data, ...options) {
    if (failCancellation && this.root === root && /^\.meta\/conversation\/[0-9a-f-]+\.json$/.test(name)) {
      const record: ChatRecordV1 = JSON.parse(String(data));
      if (record.turns[0].attempt.status === "canceled") throw failure;
    }
    return write.call(this, name, data, ...options);
  };
  try {
    const { sessionId } = await invoke("choose") as { sessionId: string };
    const { chatId, attemptId } = await invoke("send-question", sessionId, { target: { kind: "standalone" }, question: "Running while closing" }) as { chatId: string; attemptId: string };
    await entered.promise;
    expect(await invoke("chat", sessionId, chatId)).toMatchObject({ turns: [{ attempt: { id: attemptId, status: "running" } }] });

    await expect(close()).rejects.toBe(failure);
    expect(window.isDestroyed()).toBe(false);
    await expect(invoke("complete", sessionId, "For example:")).resolves.toBe(" a source-backed example.");

    failCancellation = false;
    expect(await close()).toBe(true);
    expect(window.isDestroyed()).toBe(true);
    const reopened = await hostServices.ForestStore.open(root);
    expect((await reopened.readChat(chatId)).turns[0].attempt).toMatchObject({ id: attemptId, status: "canceled" });
    expect(dispatched).toBe(1);
  } finally {
    releaseAnswer.resolve();
    ForestFiles.prototype.write = write;
    if (!window.isDestroyed()) await work.cancelAll();
    if (dirname(profile) === temporary) await rm(profile, { recursive: true, force: true });
  }
});

test("layout reads wait for saves and an oversized save leaves the previous layout readable", async () => {
  const temporary = await realpath(tmpdir());
  const folder = await mkdtemp(join(temporary, "drawbridge-layout-"));
  try {
    const file = join(folder, "layout.json");
    expect(await loadLayout(file)).toBeUndefined();
    const first = saveLayout(file, { active: "first" });
    const second = saveLayout(file, { active: "second" });
    expect(await loadLayout(file)).toEqual({ active: "second" });
    await Promise.all([first, second]);
    expect(() => saveLayout(file, { active: "x".repeat(128 * 1024) })).toThrow("Layout exceeds size limit");
    expect(await loadLayout(file)).toEqual({ active: "second" });
  } finally {
    const resolved = await realpath(folder);
    if (dirname(resolved) === temporary) await rm(resolved, { recursive: true, force: true });
  }
});
