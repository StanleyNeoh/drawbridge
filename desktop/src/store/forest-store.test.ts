import assert from "node:assert/strict";
import { afterEach, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { cp, link, mkdir, mkdtemp, readFile, readdir, realpath, rename, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseUuid, type ChatRecordV1 } from "../shared/forest-contracts";
import { ForestStore } from "./forest-store";

const fixture = fileURLToPath(new URL("../../fixtures/portable-forest/", import.meta.url));
const parents: string[] = [];
async function temporary(copy = true) {
  const parent = await mkdtemp(join(await realpath(tmpdir()), "drawbridge-store-"));
  parents.push(parent);
  const root = join(parent, "Forest Δ");
  if (copy) await cp(fixture, root, { recursive: true });
  else await mkdir(root);
  return { root, parent };
}
afterEach(async () => {
  for (const parent of parents.splice(0)) {
    const target = await realpath(parent);
    assert.equal(dirname(target), await realpath(tmpdir()));
    assert.ok(basename(target).startsWith("drawbridge-store-"));
    await rm(target, { recursive: true, force: true });
  }
});

test("fixture round trip, source changes and deletions preserve portable notes and quotes", async () => {
  const { root, parent } = await temporary();
  const store = await ForestStore.open(root);
  const first = await store.snapshot();
  assert.equal(first.chats.length, 5);
  assert.equal(first.notes.length, 2);
  assert.equal(first.availableResourceIds.length, 2);
  assert.deepEqual(first.warnings, []);
  const source = first.forest.resources[0];
  const old = await store.readResource(source.resourceId);
  assert.equal(old.resource.revision, source.revision);
  await writeFile(join(root, source.relativePath), "Changed\r\n");
  const fresh = await store.snapshot();
  const changed = await store.readResource(source.resourceId);
  assert.equal(changed.content, "Changed\n");
  assert.notEqual(changed.resource.revision, old.resource.revision);
  assert.equal(fresh.forest.resources[0].revision, changed.resource.revision);
  await rename(join(root, source.relativePath), join(parent, "removed.md"));
  const note = { ...first.notes[0], body: "Remember this passage." };
  const anchorId = randomUUID();
  await store.saveNote(note);
  await store.saveAnchor(anchorId, note.anchor);
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+XOWQAAAAASUVORK5CYII=", "base64");
  await store.saveScreenshot(anchorId, png);
  const relocated = join(parent, "Moved copy");
  await cp(root, relocated, { recursive: true });
  const copy = await ForestStore.open(relocated);
  const reopened = await copy.snapshot();
  assert.equal(reopened.forest.id, first.forest.id);
  assert.deepEqual(reopened.chats, first.chats);
  assert.deepEqual(await copy.readNote(note.id), note);
  assert.deepEqual((await copy.readAnchor(anchorId)).anchor, note.anchor);
  assert.deepEqual(await copy.readScreenshot(anchorId), png);
  assert.equal(reopened.availableResourceIds.includes(source.resourceId), false);
  assert.deepEqual(reopened.notes[1], first.notes[1]);
});

test("partial chat or note preserves healthy siblings and invalid bytes", async () => {
  const { root } = await temporary();
  const store = await ForestStore.open(root);
  const first = await store.snapshot();
  const chat = first.chats[0];
  const path = join(root, ".chats", chat.id + ".json");
  await writeFile(path, "{");
  await writeFile(join(root, ".meta/notes", randomUUID() + ".json"), JSON.stringify({}));
  const after = await store.snapshot();
  assert.equal(after.chats.length, 4);
  assert.equal(after.notes.length, 2);
  assert.equal(after.warnings.length, 2);
  await assert.rejects(store.saveChat(chat));
  assert.equal(await readFile(path, "utf8"), "{");
});

test("opening migrates v0 once with a byte-exact backup and refuses unknown versions", async () => {
  const { root } = await temporary();
  const file = join(root, ".meta/forest.json");
  const original = JSON.parse(await readFile(file, "utf8"));
  const legacy = { ...original, version: 0 };
  delete legacy.settings;
  const bytes = JSON.stringify(legacy);
  await writeFile(file, bytes);
  const store = await ForestStore.open(root);
  const migrated = await store.snapshot();
  assert.equal(migrated.forest.id, original.id);
  assert.deepEqual(migrated.forest.trees, original.trees);
  assert.equal(migrated.forest.settings.webSearch, "ask");
  assert.equal(await readFile(join(root, ".meta/forest.v0.bak"), "utf8"), bytes);
  const future = JSON.stringify({ ...original, version: 8 });
  await writeFile(file, future);
  await assert.rejects(ForestStore.open(root));
  assert.equal(await readFile(file, "utf8"), future);
});

test("new folders, deduplicated tree creation, serialized updates and pending transaction replay", async () => {
  const { root } = await temporary(false);
  await writeFile(join(root, "topic.md"), "Selected");
  const [a, b] = await Promise.all([ForestStore.open(root), ForestStore.open(root)]);
  const snapshot = await a.snapshot();
  const resource = snapshot.forest.resources[0];
  function thread() {
    const tree = { version: 1 as const, id: parseUuid(randomUUID()), title: "Topic", root: resource, overrides: {} };
    const chat: ChatRecordV1 = { id: parseUuid(randomUUID()), version: 1, treeId: tree.id, parent: null, turns: [] };
    return { tree, chat };
  }
  const one = thread(), two = thread();
  const [first, second] = await Promise.all([a.createChat(one.chat, one.tree), b.createChat(two.chat, two.tree)]);
  assert.equal(first.treeId, second.treeId);
  const append = (current: ChatRecordV1 | null) => {
    assert.ok(current);
    return { ...current, label: (current.label ?? "") + "x" };
  };
  await Promise.all([a.updateChat(first.id, append), b.updateChat(first.id, append)]);
  assert.equal((await a.readChat(first.id)).label, "xx");
  const third = thread();
  const transaction = { tree: one.tree, chat: { ...third.chat, treeId: first.treeId } };
  await writeFile(join(root, ".meta/create-chat.pending.json"), JSON.stringify(transaction));
  const recovered = await ForestStore.open(root);
  const after = await recovered.snapshot();
  assert.equal(after.forest.trees.length, 1);
  assert.equal(after.chats.length, 3);
  assert.deepEqual(await recovered.readChat(transaction.chat.id), transaction.chat);
});

test("forest reads and writes reject linked metadata, hard-linked resources and invalid identifiers", async () => {
  const { root, parent } = await temporary();
  const store = await ForestStore.open(root);
  const first = await store.snapshot();
  const source = first.forest.resources[0];
  const outside = join(parent, "private.md");
  await writeFile(outside, "private");
  await rename(join(root, source.relativePath), join(parent, "old.md"));
  await link(outside, join(root, source.relativePath));
  await assert.rejects(store.readResource(source.resourceId));
  const after = await store.snapshot();
  assert.equal(after.availableResourceIds.includes(source.resourceId), false);
  await assert.rejects(store.readChat("../secret"));
  const externalNotes = join(parent, "outside notes");
  const localNotes = join(root, ".meta/notes");
  await rename(localNotes, externalNotes);
  await symlink(externalNotes, localNotes, process.platform === "win32" ? "junction" : "dir");
  await assert.rejects(store.saveNote({ ...first.notes[0], body: "overwrite" }));
  assert.deepEqual(JSON.parse(await readFile(join(externalNotes, first.notes[0].id + ".json"), "utf8")), first.notes[0]);
});

test("a truncated manifest is restored with its unreadable bytes preserved", async () => {
  const { root } = await temporary();
  const original = await (await ForestStore.open(root)).snapshot();
  const manifest = join(root, ".meta/forest.json");
  await writeFile(manifest, '{"version":1,');
  const restored = await (await ForestStore.open(root)).snapshot();
  assert.deepEqual(restored.forest, original.forest);
  assert.deepEqual(restored.chats, original.chats);
  assert.match(restored.warnings[0], /Restored/);
  const damaged = (await readdir(join(root, ".meta"))).find(name => name.startsWith("forest.damaged-"));
  assert.ok(damaged);
  assert.equal(await readFile(join(root, ".meta", damaged), "utf8"), '{"version":1,');
});

const windowsFixtures = fileURLToPath(new URL("../../fixtures/windows/", import.meta.url));
test("linked deletion previews distinct descendants, rejects stale confirmation and preserves unrelated conversations", async () => {
  const { root } = await temporary();
  const store = await ForestStore.open(root);
  const { chats } = await store.snapshot();
  const source = chats[0].parent!;
  assert.equal(source.kind, "source");
  const anchor = source.anchor;
  const mark = await store.addHighlight(anchor);
  assert.equal((await store.addHighlight(anchor)).id, mark.id);
  const plan = await store.planDeletion(anchor);
  assert.deepEqual(plan.chats, chats.slice(0, 3).map(chat => chat.id));
  assert.deepEqual(plan.anchors, [mark.id]);
  assert.equal((await store.snapshot()).chats.length, 5);
  const note = { version: 1 as const, id: parseUuid(randomUUID()), anchor, body: "Attached" };
  await store.saveNote(note);
  await assert.rejects(store.confirmDeletion(anchor, plan), /changed/);
  await store.updateNote(note.id, "Edited", "Changed");
  const next = await store.planDeletion(anchor);
  assert.ok(next.notes.includes(note.id));
  await store.confirmDeletion(anchor, next);
  const reopened = await (await ForestStore.open(root)).snapshot();
  assert.equal(reopened.chats.length, 2);
  assert.equal(reopened.notes.some(n => n.id === note.id), false);
  assert.equal(reopened.anchors.length, 0);
});
test("deleting individual explorer items preserves adjacent records and removes standalone tree roots", async () => {
  const { root } = await temporary();
  const store = await ForestStore.open(root);
  const before = await store.snapshot();
  const anchor = before.chats[0].parent!.anchor;
  const mark = await store.addHighlight(anchor);
  const note = { version: 1 as const, id: parseUuid(randomUUID()), anchor, body: "Independent note" };
  await store.saveNote(note);
  const target = { kind: "note" as const, id: note.id };
  const plan = await store.planDeletion(target);
  assert.deepEqual(plan.chats, []); assert.deepEqual(plan.anchors, []);
  await store.confirmDeletion(target, plan);
  assert.equal((await store.readAnchor(mark.id)).id, mark.id);
  const tree = before.forest.trees.find(t => t.root.kind === "chat")!;
  assert.ok(tree.root.kind === "chat");
  const chatTarget = {kind:"conversation" as const, id:tree.root.chatId};
  const chatPlan = await store.planDeletion(chatTarget);
  assert.deepEqual(chatPlan.chats, [tree.root.chatId]);
  await store.confirmDeletion(chatTarget, chatPlan);
  const after = await (await ForestStore.open(root)).snapshot();
  assert.ok(after.forest.trees.every(entry => entry.id !== tree.id));
  assert.equal(after.chats.length, before.chats.length - 1);
  assert.equal(after.anchors.length, before.anchors.length + 1);
});

test("PDF links survive a unique move, replacement, return of the original, and copying the forest", async () => {
  const { root, parent } = await temporary(false);
  const path = join(root, "paper.pdf");
  const moved = join(root, "readings", "renamed.pdf");
  await mkdir(dirname(moved));
  await cp(join(windowsFixtures, "forest/papers/two-columns.pdf"), path);
  const store = await ForestStore.open(root);
  const source = (await store.snapshot()).forest.resources[0];
  const note = { version: 1 as const, id: parseUuid(randomUUID()), body: "Saved note", anchor: {
    version: 1 as const, kind: "pdf-text" as const, source: { ...source, kind: "pdf" as const }, revision: source.revision,
    pageIndex: 0, extractionVersion: "test-v1", text: { from: 0, to: 4, quote: "Keep", prefix: "", suffix: "" },
  } };
  await store.saveNote(note);
  await rename(path, moved);
  await cp(join(windowsFixtures, "faults/two-columns.replacement.pdf"), path);
  await assert.rejects(store.readResource(source.resourceId), /unavailable/);
  const after = await store.snapshot();
  assert.equal(after.availableResourceIds.length, 2);
  assert.equal((await store.readResource(source.resourceId)).resource.relativePath, "readings/renamed.pdf");
  const replacement = after.forest.resources.find(item => item.relativePath === "paper.pdf");
  assert.ok(replacement && replacement.resourceId !== source.resourceId);
  await rename(moved, join(parent, "away.pdf"));
  assert.equal((await store.snapshot()).availableResourceIds.includes(source.resourceId), false);
  await rename(join(parent, "away.pdf"), path);
  const returned = await store.snapshot();
  assert.deepEqual(returned.availableResourceIds, [source.resourceId]);
  await assert.rejects(store.readResource(replacement.resourceId), /unavailable/);
  const copy = join(parent, "copied forest");
  await cp(root, copy, { recursive: true });
  const reopened = await ForestStore.open(copy);
  assert.deepEqual((await reopened.snapshot()).availableResourceIds, [source.resourceId]);
  assert.deepEqual(await reopened.readNote(note.id), note);
});

test("ambiguous duplicate PDFs keep old source links unavailable after reopen", async () => {
  const { root } = await temporary(false);
  const path = join(root, "paper.pdf");
  await cp(join(windowsFixtures, "forest/papers/two-columns.pdf"), path);
  const store = await ForestStore.open(root);
  const [old] = (await store.snapshot()).availableResourceIds;
  await cp(path, join(root, "copy.pdf"));
  await rename(path, join(root, "renamed.pdf"));
  const first = await store.snapshot();
  assert.equal(first.availableResourceIds.length, 2);
  assert.equal(first.availableResourceIds.includes(old), false);
  assert.match(first.warnings[0], /Multiple PDFs/);
  const next = await (await ForestStore.open(root)).snapshot();
  assert.deepEqual(new Set(next.availableResourceIds), new Set(first.availableResourceIds));
  assert.match(next.warnings[0], /Multiple PDFs/);
  await assert.rejects(store.readResource(old));
});

test("Markdown writes reject stale revisions; creation preserves occupied and missing registered paths", async () => {
  const { root } = await temporary(false);
  await mkdir(join(root, "notes"));
  const store = await ForestStore.open(root);
  const source = await store.createMarkdown("notes/paper.md", "# Paper\r\n");
  const revision = await store.writeMarkdown(source.resourceId, source.revision, "# Revised\n");
  assert.equal(await readFile(join(root, source.relativePath), "utf8"), "# Revised\r\n");
  assert.equal((await store.readResource(source.resourceId)).resource.revision, revision);
  await writeFile(join(root, source.relativePath), "External edit\n");
  await assert.rejects(store.writeMarkdown(source.resourceId, revision, "Stale"), /changed on disk/);
  assert.equal(await readFile(join(root, source.relativePath), "utf8"), "External edit\n");
  await writeFile(join(root, "new.md"), "Unregistered");
  await assert.rejects(store.createMarkdown("new.md", "Clobber"));
  assert.equal(await readFile(join(root, "new.md"), "utf8"), "Unregistered");
  await rename(join(root, source.relativePath), join(root, "moved.md"));
  await assert.rejects(store.createMarkdown(source.relativePath, "Clobber"));
  await assert.rejects(store.createMarkdown("../outside.md", "Escape"));
});
