import { test, expect, expectTypeOf } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRequire } from "node:module";
import { operationInputs, type ForestReply } from "../../src/host/ipc/operations";
import { registerForestOperations as registerTypedOperations } from "../../src/host/ipc/forest-router";
import type { ActiveForest } from "../../src/host/services/forest-session";
import { parseUuid } from "../../src/shared/forest-contracts";
import { ForestStore } from "../../src/store/forest-store";

const require = createRequire(import.meta.url);
const { registerForestOperations } = require("../../src/host/ipc/forest-router.ts");
const { registerResearchContextHandlers } = require("../../src/host/ipc/research-context.ts");
const { registerForestNodeHandlers } = require("../../src/host/ipc/forest.ts");

test("the Forest registrar checks operation scope, request arguments and preload reply types", () => {
  const channels: string[] = [];
  const registry = registerTypedOperations({
    ipcMain: { handle: name => { channels.push(name); } }, trusted: () => true, inputs: operationInputs,
    session: { current() { throw new Error("No active Forest"); }, async perform(_current, run) { return run(); } },
  });
  registry.bound("complete", (current, prefix, suffix) => {
    expectTypeOf(current).toEqualTypeOf<ActiveForest>();
    expectTypeOf(prefix).toEqualTypeOf<string>();
    expectTypeOf(suffix).toEqualTypeOf<string | undefined>();
    return prefix;
  });
  expectTypeOf<ForestReply<"complete">>().toEqualTypeOf<string>();
  expect(() => registry.bound("complete", () => "")).toThrow("Invalid Forest operation registration");
  expect(() => registry.verify()).toThrow("Missing Forest operation");
  expect(channels).toEqual(["forest:complete"]);
});

test("Forest IPC rejects stale sessions, untrusted frames, and invalid requests", async () => {
  const handlers = new Map<string, (event: object, ...args: unknown[]) => Promise<unknown>>();
  const sender = {};
  const frame = {};
  let live = true;
  let current = { id: "old" };
  let calls = 0;
  const read = Promise.withResolvers<string>();
  const session = {
    current(id: unknown) {
      if (current.id !== id) throw new Error("Forest is no longer active");
      return current;
    },
    async perform(expected: object, action: () => Promise<unknown>) {
      const result = await action();
      if (expected !== current) throw new Error("Forest is no longer active");
      return result;
    },
  };
  const { bound, attributed } = registerForestOperations({
    ipcMain: { handle: (name: string, fn: (event: object, ...args: unknown[]) => Promise<unknown>) => handlers.set(name, fn) },
    trusted: (event: { sender: object; senderFrame: object }) => live && event.sender === sender && event.senderFrame === frame,
    session, inputs: operationInputs,
  });
  bound("resource", () => { calls++; return read.promise; });
  attributed("model-calls", (session: object | undefined) => session ?? "app");
  const trusted = { sender, senderFrame: frame };
  const resource = handlers.get("forest:resource")!;
  const traffic = handlers.get("forest:model-calls")!;
  const id = "60000000-0000-4000-8000-000000000001";
  await expect(resource({ sender, senderFrame: {} }, "old", id)).rejects.toThrow("Unknown workspace caller");
  await expect(resource(trusted, "old", "../fixture")).rejects.toThrow("Invalid arguments");
  await expect(resource(trusted, "old", id, "extra")).rejects.toThrow("Invalid arguments");
  expect(calls).toBe(0);
  expect(await traffic(trusted, undefined)).toBe("app");
  const obsolete = resource(trusted, "old", id);
  expect(calls).toBe(1);
  current = { id: "new" };
  read.resolve("old reply");
  await expect(obsolete).rejects.toThrow("Forest is no longer active");
  await expect(traffic(trusted, "old")).rejects.toThrow("Forest is no longer active");
  const disposed = resource(trusted, "new", id);
  live = false;
  await expect(disposed).rejects.toThrow("Unknown workspace caller");
});

test("Send IPC requires exactly one destination for each question", () => {
  const schema = operationInputs.scoped["send-question"].input;
  const id = "60000000-0000-4000-8000-000000000001";
  const command = (target: object) => ({ target, question: "Continue." });
  for (const target of [{ kind: "standalone" }, { kind: "continue", chatId: id }, { kind: "document", resourceId: id }]) {
    expect(schema.safeParse([command(target)]).success).toBe(true);
  }
  for (const value of [command({ kind: "standalone", chatId: id }), command({ kind: "document", chatId: id }),
    command({ kind: "unanchored-branch", chatId: "malformed" }), { ...command({ kind: "standalone" }), chatId: id }]) {
    expect(schema.safeParse([value]).success).toBe(false);
  }
});

test("Forest deletion IPC accepts managed Images and a selection of files and folders", async () => {
  const handlers = new Map<string, (event: object, ...args: unknown[]) => Promise<unknown>>();
  const id = "60000000-0000-4000-8000-000000000001";
  const target = { kind: "image", id };
  const plan = { chats: [], notes: [], anchors: [], revision: "preview",
    files: [{ kind: "image", id, path: `.meta/image-store/${id}.png` }] };
  const selection = [{ path: "source.md", kind: "file" }, { path: "folder", kind: "folder" }];
  const store = {
    planDeletion: () => plan,
    confirmDeletion: (...args: unknown[]) => args,
    planSelectedDeletion: (...args: unknown[]) => args,
    deleteSelected: (...args: unknown[]) => args,
  };
  const { bound } = registerForestOperations({
    ipcMain: { handle: (name: string, fn: (event: object, ...args: unknown[]) => Promise<unknown>) => handlers.set(name, fn) },
    trusted: () => true,
    session: { current: () => ({ store }), perform: (_current: unknown, run: () => Promise<unknown>) => run() },
    inputs: operationInputs,
  });
  registerForestNodeHandlers({ bound });
  const preview = await handlers.get("forest:plan-deletion")!({}, "session", target);
  expect(await handlers.get("forest:confirm-deletion")!({}, "session", target, preview)).toEqual([target, plan]);
  expect(await handlers.get("forest:plan-selected-deletion")!({}, "session", selection)).toEqual([selection]);
  expect(await handlers.get("forest:delete-selected")!({}, "session", selection, "preview")).toEqual([selection, "preview"]);
});

test("Forest deletion IPC rejects invalid confirmation paths before dispatch", async () => {
  const handlers = new Map<string, (event: object, ...args: unknown[]) => Promise<unknown>>();
  const id = "60000000-0000-4000-8000-000000000001";
  const otherId = "60000000-0000-4000-8000-000000000002";
  let calls = 0;
  const store = { confirmDeletion: () => { calls++; } };
  const { bound } = registerForestOperations({
    ipcMain: { handle: (name: string, fn: (event: object, ...args: unknown[]) => Promise<unknown>) => handlers.set(name, fn) },
    trusted: () => true,
    session: { current: () => ({ store }), perform: (_current: unknown, run: () => Promise<unknown>) => run() },
    inputs: operationInputs,
  });
  registerForestNodeHandlers({ bound });
  const confirm = handlers.get("forest:confirm-deletion")!;
  const target = { kind: "image", id };
  const plan = { chats: [], notes: [], anchors: [], revision: "preview" };
  for (const file of [
    { kind: "markdown", id, path: "/outside.md" },
    { kind: "pdf", id, path: "../outside.pdf" },
    { kind: "image", id, path: "C:/outside.png" },
    { kind: "image", id, path: `.meta/image-store/${otherId}.png` },
    { kind: "markdown", id, path: `.meta/image-store/${id}.png` },
  ]) {
    await expect(confirm({}, "session", target, { ...plan, files: [file] })).rejects.toThrow("Invalid arguments");
  }
  expect(calls).toBe(0);
  for (const file of [
    { kind: "markdown", id, path: "folder/source.md" },
    { kind: "pdf", id, path: "folder/source.pdf" },
    { kind: "image", id, path: "folder/photo.png" },
    { kind: "image", id, path: `.meta/image-store/${id}.png` },
  ]) await confirm({}, "session", target, { ...plan, files: [file] });
  expect(calls).toBe(4);
});

test("Forest deletion IPC preserves the store's stale confirmation check", async () => {
  const root = await mkdtemp(join(tmpdir(), "drawbridge-deletion-ipc-"));
  const id = parseUuid("60000000-0000-4000-8000-000000000001");
  const treeId = parseUuid("60000000-0000-4000-8000-000000000002");
  try {
    const store = await ForestStore.open(root);
    await store.createChat({ version: 1, id, treeId, turns: [] }, {
      version: 1, id: treeId, title: "Conversation", root: { kind: "chat", chatId: id }, overrides: {},
    });
    const handlers = new Map<string, (event: object, ...args: unknown[]) => Promise<unknown>>();
    const { bound } = registerForestOperations({
      ipcMain: { handle: (name: string, fn: (event: object, ...args: unknown[]) => Promise<unknown>) => handlers.set(name, fn) },
      trusted: () => true,
      session: { current: () => ({ store }), perform: (_current: unknown, run: () => Promise<unknown>) => run() },
      inputs: operationInputs,
    });
    registerForestNodeHandlers({ bound });
    const target = { kind: "conversation", id };
    const plan = await handlers.get("forest:plan-deletion")!({}, "session", target) as Awaited<ReturnType<typeof store.planDeletion>>;
    await expect(handlers.get("forest:confirm-deletion")!({}, "session", target, { ...plan, revision: "stale" }))
      .rejects.toThrow("changed");
    expect((await store.readChat(id)).id).toBe(id);
    await handlers.get("forest:confirm-deletion")!({}, "session", target, plan);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("Research settings IPC rejects patches for the wrong target before dispatch", async () => {
  const handlers = new Map<string, (event: object, ...args: unknown[]) => Promise<unknown>>();
  const { bound } = registerForestOperations({
    ipcMain: { handle: (name: string, fn: (event: object, ...args: unknown[]) => Promise<unknown>) => handlers.set(name, fn) },
    trusted: () => true,
    session: { current: () => ({}), perform: (_current: unknown, run: () => Promise<unknown>) => run() },
    inputs: operationInputs,
  });
  let dispatched = false;
  bound("research-settings", () => { dispatched = true; });
  const update = handlers.get("forest:research-settings")!;
  const conversation = "60000000-0000-4000-8000-000000000001";

  await expect(update({}, "session", null, { sourceContext: { kind: "chat", mode: "selected-message" } }))
    .rejects.toThrow("Invalid arguments for Forest operation: research-settings");
  await expect(update({}, "session", conversation, { pageWindow: { before: 1, after: 2 } }))
    .rejects.toThrow("Invalid arguments for Forest operation: research-settings");
  await expect(update({}, "session", conversation, {}))
    .rejects.toThrow("Invalid arguments for Forest operation: research-settings");
  expect(dispatched).toBe(false);
});

test("Research settings IPC saves Forest settings and sets and clears a Conversation Anchor Context override", async () => {
  const root = await mkdtemp(join(tmpdir(), "drawbridge-research-settings-ipc-"));
  const conversationId = parseUuid("60000000-0000-4000-8000-000000000001");
  const conversationTreeId = parseUuid("60000000-0000-4000-8000-000000000002");
  const markdownTreeId = parseUuid("60000000-0000-4000-8000-000000000003");
  const otherConversationId = parseUuid("60000000-0000-4000-8000-000000000004");
  const missingTreeId = "60000000-0000-4000-8000-000000000005";
  try {
    const store = await ForestStore.open(root);
    const markdown = await store.createMarkdown("source.md", "Source material.");
    await store.createChat({ version: 1, id: conversationId, treeId: conversationTreeId, turns: [] }, {
      version: 1, id: conversationTreeId, title: "Conversation", root: { kind: "chat", chatId: conversationId }, overrides: {},
    });
    await store.createChat({ version: 1, id: otherConversationId, treeId: markdownTreeId, turns: [],
      reference: { parent: { kind: "markdown", id: markdown.resourceId } } }, {
      version: 1, id: markdownTreeId, title: "Source", root: markdown, overrides: {},
    });
    const handlers = new Map<string, (event: object, ...args: unknown[]) => Promise<unknown>>();
    const { bound } = registerForestOperations({
      ipcMain: { handle: (name: string, fn: (event: object, ...args: unknown[]) => Promise<unknown>) => handlers.set(name, fn) },
      trusted: () => true,
      session: {
        current(id: unknown) {
          if (id !== "active") throw new Error("Forest is no longer active");
          return { store };
        },
        perform: (_current: unknown, run: () => Promise<unknown>) => run(),
      },
      inputs: operationInputs,
    });
    registerResearchContextHandlers({ bound });
    const update = handlers.get("forest:research-settings")!;
    const forestPatch = { pageWindow: { before: 1, after: 2 }, conversationContextMode: "full-history" };
    const conversationPatch = { sourceContext: { kind: "chat", mode: "selected-message" } } as const;

    await expect(update({}, "stale", null, forestPatch)).rejects.toThrow("Forest is no longer active");
    await expect(update({}, "active", missingTreeId, conversationPatch)).rejects.toThrow("Unknown forest tree");
    await expect(update({}, "active", markdownTreeId, conversationPatch)).rejects.toThrow("Choose a conversation.");
    await update({}, "active", null, forestPatch);
    await update({}, "active", null, { toolPreferences: { markdown: { create_markdown_file: false } } });
    await update({}, "active", conversationTreeId, conversationPatch);

    const reopened = await ForestStore.open(root);
    expect((await reopened.readManifest()).settings).toMatchObject({ ...forestPatch,
      toolPreferences: { markdown: { create_markdown_file: false } } });
    expect((await reopened.readChat(conversationId)).sourceContext).toEqual(conversationPatch.sourceContext);
    await update({}, "active", conversationTreeId, { sourceContext: undefined });
    expect((await reopened.readChat(conversationId)).sourceContext).toBeUndefined();
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});


test("Attempt activity is bound to the active Forest session", async () => {
  const handlers = new Map<string, (event: object, ...args: unknown[]) => Promise<unknown>>();
  const attempt = "60000000-0000-4000-8000-000000000001";
  let active = "first";
  const { bound } = registerForestOperations({
    ipcMain: { handle: (name: string, fn: (event: object, ...args: unknown[]) => Promise<unknown>) => handlers.set(name, fn) },
    trusted: () => true,
    session: { current: (id: string) => { if (id !== active) throw new Error("Forest is no longer active"); return { id }; },
      perform: (_current: unknown, run: () => Promise<unknown>) => run() },
    inputs: operationInputs,
  });
  const { registerForestNodeHandlers } = require("../../src/host/ipc/forest.ts");
  registerForestNodeHandlers({ bound: (name: string, fn: (...args: any[]) => unknown) => {
    if (name === "attempt-active") bound(name, (current: { id: string }, id: string) => fn({ jobs: { hasAttempt: (value: string) => current.id === "first" && value === attempt } }, id));
  } });
  const query = handlers.get("forest:attempt-active")!;
  expect(await query({}, "first", attempt)).toBe(true);
  active = "second";
  await expect(query({}, "first", attempt)).rejects.toThrow("Forest is no longer active");
  expect(await query({}, "second", attempt)).toBe(false);
});
