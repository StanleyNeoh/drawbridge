import assert from "node:assert/strict";
import { afterEach, test } from "bun:test";
import { createHash, randomUUID } from "node:crypto";
import { cp, link, mkdir, mkdtemp, readFile, readdir, realpath, rename, rm, rmdir, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseDocumentRevision, parseForestRelativePath, parseUuid, referenceAt, type ChatParentV1, type ChatRecordV1 } from "../shared/forest-contracts";
import { parseImageSource } from "../shared/image-records";
import { summarizeChat } from "../shared/chat-summary";
import { ForestStore } from "./forest-store";
import { ForestFiles } from "./files";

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

test("saved Conversations reject Parent and Anchor edits and preserve their Turns after reopen", async () => {
  const { root } = await temporary();
  const store = await ForestStore.open(root);
  const { chats: existing } = await store.snapshot();
  const anchored = existing.find(chat => chat.reference?.anchor?.kind === "markdown-text")!;
  const standalone = await store.saveChat({ ...anchored, id: parseUuid(randomUUID()), reference: undefined });
  const unanchored = await store.saveChat({ ...anchored, id: parseUuid(randomUUID()), reference: { parent: anchored.reference!.parent } });
  const { chats } = await store.snapshot();
  const records = await Promise.all(chats.map(chat => store.readChat(chat.id)));
  const { parent, anchor } = anchored.reference!;
  assert.equal(anchor?.kind, "markdown-text");
  const changes = [
    { chat: standalone, reference: { parent } },
    { chat: anchored, reference: undefined },
    { chat: anchored, reference: { parent: { kind: "chat" as const, id: standalone.id } } },
    { chat: unanchored, reference: { parent, anchor } },
    { chat: anchored, reference: { parent, anchor: { ...anchor, text: { ...anchor.text, from: 0, to: 1, quote: "#" } } } },
    { chat: anchored, reference: { parent } },
  ];
  for (const { chat, reference } of changes) {
    const change = { node: { kind: "chat" as const, id: chat.id }, parent: reference?.parent ?? null, anchor: reference?.anchor };
    await assert.rejects(store.previewParentChange(change), /fixed at creation/);
    await assert.rejects(store.confirmParentChange(change, "unused"), /fixed at creation/);
    await assert.rejects(store.saveChat({ ...chat, reference }), /fixed at creation/);
  }
  await assert.rejects(store.updateChat(anchored.id, current => {
    assert.ok(current);
    delete current.reference;
    return current;
  }), /fixed at creation/);
  const reopened = await ForestStore.open(root);
  assert.deepEqual(await Promise.all(chats.map(chat => reopened.readChat(chat.id))), records);
});

test("an unanchored Conversation captures Parent Turns written before its creation", async () => {
  const { root } = await temporary();
  const store = await ForestStore.open(root);
  const fixtureChat = (await store.snapshot()).chats.find(chat => chat.turns[0]?.attempt.status === "completed")!;
  const turn = fixtureChat.turns[0];
  if (turn.attempt.status !== "completed") throw new Error("Expected a completed fixture Turn");
  const parent = await store.saveChat({ ...fixtureChat, id: parseUuid(randomUUID()), turns: [], reference: undefined });
  const write = store.updateChat(parent.id, current => ({ ...current!, turns: [turn] }));
  const child = await store.saveChat({
    version: 1, id: parseUuid(randomUUID()), treeId: parent.treeId, turns: [],
    reference: { parent: { kind: "chat", id: parent.id } },
  });
  await write;
  const reopened = await ForestStore.open(root);
  assert.equal((await reopened.readChat(child.id)).parentHistoryThrough, turn.attempt.answer.id);
});

test("a region Anchor publishes its capture only when the Parent change is confirmed", async () => {
  const { root, parent } = await temporary();
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aY1sAAAAASUVORK5CYII=", "base64");
  await writeFile(join(root, "Chart.png"), png);
  const store = await ForestStore.open(root);
  const snapshot = await store.explorerSnapshot();
  const image = snapshot.images.find(item => item.relativePath === "Chart.png")!;
  assert.equal(image.storage, "user");
  const child = await store.createMarkdown("Child.md", "Child");
  const anchor = {
    version: 1 as const, kind: "image-region" as const,
    source: { kind: "image" as const, resourceId: image.id, relativePath: image.relativePath },
    revision: image.revision, region: { x: 0, y: 0, width: 1, height: 1 },
    screenshotId: parseUuid(randomUUID()),
  };
  const change = { node: { kind: "markdown" as const, id: child.resourceId }, parent: referenceAt(anchor).parent, anchor, capture: png };
  const preview = await store.previewParentChange(change);
  await assert.rejects(store.readScreenshot(anchor.screenshotId));
  await assert.rejects(store.confirmParentChange({ ...change, capture: Buffer.from("invalid") }, preview.version), /PNG/);
  await assert.rejects(store.readScreenshot(anchor.screenshotId));
  assert.deepEqual(((await store.readManifest()).resources.find(file => file.resourceId === child.resourceId))?.parent, undefined);

  const write = ForestFiles.prototype.write;
  ForestFiles.prototype.write = function (name, ...args) {
    if (name === `.meta/markdown/${child.resourceId}.json`) return Promise.reject(new Error("interrupted region Reference"));
    return write.call(this, name, ...args);
  };
  try {
    await assert.rejects(store.confirmParentChange(change, preview.version), /interrupted region Reference/);
  } finally { ForestFiles.prototype.write = write; }
  const copied = join(parent, "Copied forest");
  await cp(root, copied, { recursive: true });
  await rm(join(copied, "Chart.png"));
  const reopened = await ForestStore.open(copied);
  assert.deepEqual(((await reopened.readManifest()).resources.find(file => file.resourceId === child.resourceId))?.anchor, anchor);
  assert.deepEqual(await reopened.readScreenshot(anchor.screenshotId), png);

  const managed = { kind: "image" as const, id: anchor.screenshotId };
  const expose = { node: managed, parent: null };
  await reopened.confirmParentChange(expose, (await reopened.previewParentChange(expose)).version);
  const managedSource = (await reopened.explorerSnapshot()).images.find(item => item.id === managed.id)!;
  const managedAnchor = { ...anchor, source: parseImageSource({
    kind: "image", resourceId: managedSource.id, relativePath: managedSource.relativePath,
  }), revision: managedSource.revision, screenshotId: parseUuid(randomUUID()) };
  const attachManaged = { ...change, parent: managed, anchor: managedAnchor };
  await reopened.confirmParentChange(attachManaged, (await reopened.previewParentChange(attachManaged)).version);
  assert.deepEqual(((await (await ForestStore.open(copied)).readManifest()).resources.find(file => file.resourceId === child.resourceId))?.anchor, managedAnchor);
}, 30_000);

test("a PDF region destination rejects missing pages and stale revisions before storing a capture", async () => {
  const { root } = await temporary();
  const guide = fileURLToPath(new URL("../../assets/Returning to a source.pdf", import.meta.url));
  await cp(guide, join(root, "Guide.pdf"));
  const store = await ForestStore.open(root);
  const snapshot = await store.snapshot();
  const file = snapshot.forest.resources.find(item => item.relativePath === "Guide.pdf")!;
  const child = await store.createMarkdown("Child.md", "Child");
  const capture = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aY1sAAAAASUVORK5CYII=", "base64");
  const anchor = {
    version: 1, kind: "pdf-region", source: { kind: "pdf", resourceId: file.resourceId, relativePath: file.relativePath },
    revision: file.revision, pageIndex: 0, region: { x: 0, y: 0, width: 0.5, height: 0.5 }, screenshotId: parseUuid(randomUUID()),
  } as const;
  const change = { node: { kind: "markdown", id: child.resourceId }, parent: referenceAt(anchor).parent, anchor, capture } as const;
  await assert.rejects(store.previewParentChange({ ...change, anchor: { ...anchor, pageIndex: 999 } }), /Anchor changed/);
  const preview = await store.previewParentChange(change);
  await writeFile(join(root, "Guide.pdf"), Buffer.concat([await readFile(guide), Buffer.from("\n% changed")]));
  await assert.rejects(store.confirmParentChange(change, preview.version), /unavailable|Anchor changed/);
  await assert.rejects(store.readScreenshot(anchor.screenshotId));
  assert.deepEqual(((await store.readManifest()).resources.find(file => file.resourceId === child.resourceId))?.parent, undefined);
}, 30_000);

test("a PDF text destination validates its saved offset and page before changing Parent", async () => {
  const { root } = await temporary();
  await cp(fileURLToPath(new URL("../../assets/Returning to a source.pdf", import.meta.url)), join(root, "Guide.pdf"));
  const store = await ForestStore.open(root);
  const snapshot = await store.snapshot();
  const file = snapshot.forest.resources.find(file => file.relativePath === "Guide.pdf")!;
  const { resourceId: id } = await store.createMarkdown("Child.md", "Child");
  const quote = "DRAWBRIDGE / READING METHODS";
  const change = {
    node: { kind: "markdown", id },
    parent: { kind: "pdf", id: file.resourceId },
    anchor: { version: 1, kind: "pdf-text", revision: file.revision, source: {
      kind: "pdf", resourceId: file.resourceId, relativePath: file.relativePath,
    }, pageIndex: 0, extractionVersion: "pdfjs-textlayer-v1", text: { from: 0, to: quote.length, quote, prefix: "", suffix: "" } },
  } as const;
  const preview = await store.previewParentChange(change);
  await assert.rejects(store.confirmParentChange({ ...change, anchor: { ...change.anchor, pageIndex: 99 } }, preview.version), /Anchor/);
  await store.confirmParentChange(change, preview.version);
  assert.deepEqual(((await store.readManifest()).resources.find(file => file.resourceId === id))?.anchor, change.anchor);
});

test("file-backed Forest Nodes can change Parent without moving their bytes", async () => {
  const { root, parent } = await temporary();
  await writeFile(join(root, "Parent.md"), "# Parent");
  await writeFile(join(root, "Child.md"), "# Child");
  await writeFile(join(root, "Paper.pdf"), "PDF bytes");
  const png = Buffer.from("89504e470d0a1a0a", "hex");
  await writeFile(join(root, "Chart.png"), png);
  const store = await ForestStore.open(root);
  const initial = await store.explorerSnapshot();
  const destination = initial.forest.resources.find(file => file.relativePath === "Parent.md")!;
  const target = { kind: destination.kind, id: destination.resourceId };
  const id = parseUuid(randomUUID());
  await store.saveScreenshot(id, png);
  const nodes = [
    ...initial.forest.resources.filter(file => ["Child.md", "Paper.pdf"].includes(file.relativePath)).map(file => ({ kind: file.kind, id: file.resourceId })),
    { kind: "image" as const, id: initial.images.find(file => file.relativePath === "Chart.png")!.id },
    { kind: "image" as const, id },
  ];
  for (const node of nodes) {
    const change = { node, parent: target };
    await store.confirmParentChange(change, (await store.previewParentChange(change)).version);
  }
  assert.deepEqual(new Set((await store.explorerSnapshot()).links[target.id].map(child => child.id)), new Set(nodes.map(node => node.id)));
  await assert.rejects(store.previewParentChange({ node: target, parent: nodes[0] }), /descendant/);

  const conversation = (await store.snapshot()).chats.find(chat => chat.turns.some(turn => turn.attempt.status === "completed"))!;
  const completed = conversation.turns.find(turn => turn.attempt.status === "completed")!.attempt;
  assert.equal(completed.status, "completed");
  const branchParent = { kind: "chat" as const, id: conversation.id };
  const anchor = { version: 1, kind: "whole-answer", chatId: conversation.id,
    messageId: completed.answer.id, revision: completed.answer.revision } as const;
  for (const node of nodes) {
    const change = { node, parent: branchParent, anchor };
    await store.confirmParentChange(change, (await store.previewParentChange(change)).version);
  }
  const branches = (await store.explorerSnapshot()).links[branchParent.id];
  assert.ok(nodes.every(node => branches.some(child => child.id === node.id)));

  const copied = join(parent, "Copy");
  await cp(root, copied, { recursive: true });
  const reopened = await ForestStore.open(copied);
  for (const node of nodes) {
    const change = { node, parent: null };
    await reopened.confirmParentChange(change, (await reopened.previewParentChange(change)).version);
  }
  const after = await reopened.explorerSnapshot();
  assert.equal(after.links[target.id], undefined);
  assert.ok(nodes.every(node => !after.links[branchParent.id]?.some(child => child.id === node.id)));
  const detached = [...after.forest.resources, ...after.images].filter(item =>
    nodes.some(node => node.id === ("resourceId" in item ? item.resourceId : item.id)));
  assert.equal(detached.length, nodes.length);
  assert.ok(detached.every(item => !item.parent && !item.anchor));
  for (const item of initial.forest.resources) {
    assert.equal(after.forest.resources.find(file => file.resourceId === item.resourceId)?.relativePath, item.relativePath);
  }
  assert.ok(after.forest.children?.some(child => child.kind === "image" && child.id === id));
  assert.deepEqual(Buffer.from((await reopened.readImage(id)).bytes), png);
  assert.deepEqual(await readFile(join(copied, "Chart.png")), png);
}, 30_000);

test("detaching managed Markdown recovers its placement and Reference together", async () => {
  const { root } = await temporary(false);
  await writeFile(join(root, "Parent.md"), "# Parent");
  await mkdir(join(root, "archive"));
  await mkdir(join(root, "relocated"));
  const store = await ForestStore.open(root);
  const parent = (await store.explorerSnapshot()).forest.resources[0];
  const id = parseUuid(randomUUID());
  const childId = parseUuid(randomUUID());
  await store.saveNote({ version: 1, id, title: "Observation", body: "Saved research",
    parent: { kind: "markdown", id: parent.resourceId } });
  await store.saveNote({ version: 1, id: childId, title: "Detail", body: "Nested research",
    parent: { kind: "markdown", id } });
  const original = (await store.readNote(id)).relativePath!;
  const change = { node: { kind: "markdown" as const, id }, parent: null, destinationFolder: "archive" };
  const destination = join(root, "archive", "Observation.md");
  const version = (await store.previewParentChange(change)).version;
  await writeFile(destination, "Do not overwrite");
  await assert.rejects(store.confirmParentChange(change, version), /occupied/);
  assert.equal(await readFile(destination, "utf8"), "Do not overwrite");
  assert.equal((await store.readNote(id)).relativePath, original);
  const detach = { ...change, destinationFolder: "relocated" };
  const next = await store.previewParentChange(detach);
  const write = ForestFiles.prototype.write;
  ForestFiles.prototype.write = function (name, ...args) {
    if (name === `.meta/markdown/${id}.json`) throw new Error("Interrupted relocation metadata");
    return write.call(this, name, ...args);
  };
  try {
    await assert.rejects(store.confirmParentChange(detach, next.version), /Interrupted relocation metadata/);
  } finally { ForestFiles.prototype.write = write; }
  const reopened = await ForestStore.open(root);
  const snapshot = await reopened.explorerSnapshot();
  assert.deepEqual(snapshot.links[id].map(child => child.id), [childId]);
  assert.equal(snapshot.links[parent.resourceId], undefined);
  assert.equal(snapshot.notes.some(note => note.id === id), false);
  assert.equal((await reopened.readResource(id)).resource.relativePath, "relocated/Observation.md");
  assert.equal(await readFile(join(root, "relocated", "Observation.md"), "utf8"), "Saved research");
  assert.equal(await readFile(destination, "utf8"), "Do not overwrite");
});

for (const interruption of ["missing destination folder", "edited hard link"] as const) {
  test(`detachment recovery rolls back after interruption: ${interruption}`, async () => {
    const { root } = await temporary(false);
    await writeFile(join(root, "Parent.md"), "# Parent");
    await mkdir(join(root, "archive"));
    const store = await ForestStore.open(root);
    const parent = (await store.explorerSnapshot()).forest.resources[0];
    const id = parseUuid(randomUUID());
    const childId = parseUuid(randomUUID());
    const reference = { kind: "markdown" as const, id: parent.resourceId };
    await store.saveNote({ version: 1, id, title: "Observation", body: "Saved research", parent: reference });
    await store.saveNote({ version: 1, id: childId, title: "Detail", body: "Nested research", parent: { kind: "markdown", id } });
    const original = (await store.readNote(id)).relativePath!;
    const destination = join(root, "archive", "Observation.md");
    const change = { node: { kind: "markdown" as const, id }, parent: null, destinationFolder: "archive" };
    const { version } = await store.previewParentChange(change);
    const relocate = ForestFiles.prototype.relocateDetachedFile;
    ForestFiles.prototype.relocateDetachedFile = async function () {
      if (interruption === "edited hard link") await link(join(root, original), destination);
      throw new Error("Interrupted detachment");
    };
    try {
      await assert.rejects(store.confirmParentChange(change, version), /Interrupted detachment/);
    } finally { ForestFiles.prototype.relocateDetachedFile = relocate; }

    const edited = interruption === "edited hard link";
    if (edited) await writeFile(destination, "Edited research");
    else await rmdir(join(root, "archive"));
    for (let reopen = 0; reopen < 2; reopen++) {
      const reopened = await ForestStore.open(root);
      const note = await reopened.readNote(id);
      assert.equal(note.relativePath, original);
      assert.equal(note.body, edited ? "Edited research" : "Saved research");
      assert.deepEqual(note.parent, reference);
      assert.deepEqual((await reopened.explorerSnapshot()).links[id].map(child => child.id), [childId]);
      await assert.rejects(readFile(destination), { code: "ENOENT" });
    }
  });
}

test.each([[false], [true]])("a replacement retains a separate identity after interrupted detachment (placement saved: %s)", async writePlacement => {
  const { root } = await temporary(false);
  await writeFile(join(root, "Parent.md"), "# Parent");
  await mkdir(join(root, "archive"));
  const store = await ForestStore.open(root);
  const parent = (await store.explorerSnapshot()).forest.resources[0];
  const id = parseUuid(randomUUID());
  await store.saveNote({ version: 1, id, title: "Observation", body: "Saved research",
    parent: { kind: "markdown", id: parent.resourceId } });
  const original = (await store.readNote(id)).relativePath;
  const change = { node: { kind: "markdown" as const, id }, parent: null, destinationFolder: "archive" };
  const preview = await store.previewParentChange(change);
  const write = ForestFiles.prototype.write;
  ForestFiles.prototype.write = function (name, ...args) {
    if (name === (writePlacement ? ".meta/forest.json" : `.meta/markdown/${id}.json`)) {
      throw new Error("Interrupted relocation metadata");
    }
    return write.call(this, name, ...args);
  };
  try {
    await assert.rejects(store.confirmParentChange(change, preview.version), /Interrupted relocation metadata/);
  } finally { ForestFiles.prototype.write = write; }
  const destination = join(root, "archive", "Observation.md");
  await rename(destination, join(root, "recovered research.md"));
  await writeFile(destination, "Saved research");

  if (writePlacement) {
    const remove = ForestFiles.prototype.remove;
    ForestFiles.prototype.remove = function (name) {
      if (this.root === root && name === ".meta/move-entry.pending.json") throw new Error("Interrupted journal cleanup");
      return remove.call(this, name);
    };
    try {
      await assert.rejects(ForestStore.open(root), /Interrupted journal cleanup/);
    } finally { ForestFiles.prototype.remove = remove; }
  }
  const reopened = await ForestStore.open(root);
  const { forest } = await reopened.explorerSnapshot();
  const replacement = forest.resources.find(file => file.relativePath === "archive/Observation.md" && !file.deleted);
  assert.ok(replacement);
  assert.notEqual(replacement.resourceId, id);
  const prior = forest.resources.find(file => file.resourceId === id);
  assert.equal(prior?.relativePath, writePlacement ? "archive/Observation.md" : original);
  if (writePlacement) assert.equal(prior?.deleted, true);
  assert.equal(await readFile(destination, "utf8"), "Saved research");
  assert.equal(await readFile(join(root, "recovered research.md"), "utf8"), "Saved research");
});

test("folder relocation replays after a rename and preserves path boundaries and stable IDs", async () => {
  const { root } = await temporary();
  const store = await ForestStore.open(root);
  await mkdir(join(root, "archive"));
  await mkdir(join(root, "readings-old"));
  await writeFile(join(root, "readings-old", "adjacent.md"), "Adjacent");
  const before = await store.snapshot();
  const file = before.forest.resources.find(item => item.relativePath.startsWith("readings/"))!;
  const target = `archive/${file.relativePath}`;
  const saved = before.chats.find(chat => chat.reference?.parent.id === file.resourceId && chat.reference.anchor)!;
  const tree = before.forest.trees.find(tree => tree.id === saved.treeId)!;
  const note = before.notes.find(item => item.anchor && "source" in item.anchor && item.anchor.source.resourceId === file.resourceId)!;
  const highlight = await store.addHighlight(note.anchor!);
  await store.updateResearchSettings(null, { exclusions: { resourceIds: [], directories: [parseForestRelativePath("readings")] } });
  await assert.rejects(store.moveEntry("readings", "readings", "folder"));
  await mkdir(join(root, "archive", "readings"));
  await assert.rejects(store.moveEntry("readings", "archive", "folder"), /occupied/);
  await rmdir(join(root, "archive", "readings"));

  await writeFile(join(root, ".meta", "move-entry.pending.json"), JSON.stringify({ from: "readings", to: "archive/readings", kind: "folder" }));
  await rename(join(root, "readings"), join(root, "archive", "readings"));
  const reopened = await ForestStore.open(root);
  const after = await reopened.snapshot();
  assert.equal((await reopened.readResource(file.resourceId)).resource.relativePath, target);
  assert.deepEqual(after.forest.settings.exclusions.directories, ["archive/readings"]);
  assert.ok(after.forest.resources.some(item => item.relativePath === "readings-old/adjacent.md"));
  assert.equal((await reopened.readTree(tree.id)).id, tree.id);
  const chat = await reopened.readChat(saved.id);
  const savedNote = await reopened.readNote(note.id);
  const savedMark = JSON.parse(await readFile(join(root, ".meta", "anchors-v1-backup", highlight.id + ".json"), "utf8"));
  assert.deepEqual(after.anchors, []);
  for (const anchor of [chat.reference?.anchor, savedNote.anchor, savedMark.anchor]) {
    assert.ok(anchor && "source" in anchor);
    assert.equal(anchor.source.relativePath, target);
  }
  assert.equal(await readFile(join(root, ".meta", "forest.bak"), "utf8"), await readFile(join(root, ".meta", "forest.json"), "utf8"));
  await reopened.moveEntry("archive/readings", "", "folder");
  assert.equal((await reopened.readResource(file.resourceId)).resource.relativePath, file.relativePath);
});

test("Explorer renames sources in place and deletion preserves research without linking a replacement", async () => {
  const { root } = await temporary();
  const store = await ForestStore.open(root);
  const before = await store.snapshot();
  const chat = before.chats.find(item => item.reference?.parent.kind === "markdown")!;
  const anchor = chat.reference?.anchor;
  assert.ok(anchor?.kind === "markdown-text");
  const original = anchor.source;
  const target = original.relativePath.replace(/[^/]+$/, "Renamed.md");
  await store.renameFile(original.relativePath, "Renamed.md");
  assert.equal((await store.readResource(original.resourceId)).resource.relativePath, target);
  const renamed = await store.readChat(chat.id);
  const renamedAnchor = renamed.reference?.anchor;
  assert.ok(renamedAnchor?.kind === "markdown-text");
  assert.equal(renamedAnchor.source.relativePath, target);
  if (process.platform === "win32") {
    await store.renameFile(target, "renamed.md");
    assert.ok((await readdir(join(root, dirname(target)))).includes("renamed.md"));
  }
  const selected = (await store.readResource(original.resourceId)).resource.relativePath;
  const { version: prior } = await store.planEntryDeletion(selected, "file");
  await writeFile(join(root, selected), "Replacement while confirmation is open.");
  await assert.rejects(store.deleteEntry(selected, "file", prior), /file changed/i);
  await store.deleteEntry(selected, "file", (await store.planEntryDeletion(selected, "file")).version);
  await assert.rejects(readFile(join(root, selected)), { code: "ENOENT" });
  const reopened = await ForestStore.open(root);
  const replacement = await reopened.createMarkdown(selected, "Newly created file.");
  assert.notEqual(replacement.resourceId, original.resourceId);
  await assert.rejects(reopened.readResource(original.resourceId), /deleted/);
  assert.deepEqual((await reopened.readChat(chat.id)).reference?.parent, { kind: "markdown", id: original.resourceId });
  assert.equal((await reopened.readResource(replacement.resourceId)).content, "Newly created file.");
});

test("interrupted Explorer deletion preserves a replacement at the original path", async () => {
  const { root } = await temporary(false);
  const store = await ForestStore.open(root);
  const path = "source.md";
  const original = await store.createMarkdown(path, "Original source.");
  const { version } = await store.planEntryDeletion(path, "file");
  const write = ForestFiles.prototype.write;
  ForestFiles.prototype.write = function (name, ...args) {
    if (this.root === root && name === ".meta/forest.json") return Promise.reject(new Error("Interrupted manifest write"));
    return write.call(this, name, ...args);
  };
  try {
    await assert.rejects(store.deleteEntry(path, "file", version), /Interrupted manifest write/);
  } finally { ForestFiles.prototype.write = write; }
  await assert.rejects(readFile(join(root, path)), { code: "ENOENT" });
  await writeFile(join(root, path), "Replacement source.");
  const reopened = await ForestStore.open(root);
  const { forest } = await reopened.snapshot();
  const replacement = forest.resources.find(file => file.relativePath === path && !file.deleted)!;
  assert.notEqual(replacement.resourceId, original.resourceId);
  await assert.rejects(reopened.readResource(original.resourceId), /deleted/);
  assert.equal((await reopened.readResource(replacement.resourceId)).content, "Replacement source.");
  assert.ok(!(await readdir(join(root, ".meta"))).some(name => name.startsWith("delete-file")));
});

test("folder deletion detects nested edits and recovers while preserving saved research", async () => {
  const { root } = await temporary();
  const store = await ForestStore.open(root);
  await mkdir(join(root, "readings", "nested"));
  await mkdir(join(root, "readings-old"));
  const nested = await store.createMarkdown("readings/nested/source.md", "Nested source.");
  const adjacent = await store.createMarkdown("readings-old/source.md", "Adjacent source.");
  const before = await store.explorerSnapshot();
  const chat = before.chats.find(chat => chat.location.kind === "standalone")!;
  await store.moveChat(chat.id, "readings/nested");
  const { version } = await store.planEntryDeletion("readings", "folder");
  await writeFile(join(root, nested.relativePath), "Changed nested source.");
  await assert.rejects(store.deleteEntry("readings", "folder", version), /folder changed/i);
  await assert.rejects(store.deleteEntry(".meta", "folder", version), /invalid forest-relative path/i);
  assert.equal(await readFile(join(root, nested.relativePath), "utf8"), "Changed nested source.");

  const { version: confirmed } = await store.planEntryDeletion("readings", "folder");
  const write = ForestFiles.prototype.write;
  ForestFiles.prototype.write = function (name, ...args) {
    if (this.root === root && name === ".meta/forest.json") return Promise.reject(new Error("Interrupted manifest write"));
    return write.call(this, name, ...args);
  };
  try {
    await assert.rejects(store.deleteEntry("readings", "folder", confirmed), /Interrupted manifest write/);
  } finally { ForestFiles.prototype.write = write; }
  await assert.rejects(readdir(join(root, "readings")), { code: "ENOENT" });
  await mkdir(join(root, "readings", "nested"), { recursive: true });
  await writeFile(join(root, nested.relativePath), "Replacement source.");

  const reopened = await ForestStore.open(root);
  const after = await reopened.explorerSnapshot();
  assert.deepEqual(after.chats.find(item => item.id === chat.id)?.location, { kind: "standalone", folder: "" });
  assert.deepEqual(after.notes.map(({ relativePath, ...note }) => note), before.notes.map(({ relativePath, ...note }) => note));
  for (const note of after.notes) {
    assert.ok(note.relativePath?.startsWith("_Recovered notes_childrens/"));
    assert.equal(await readFile(join(root, note.relativePath!), "utf8"), note.body);
  }
  assert.deepEqual(after.chats.filter(item => item.id !== chat.id), before.chats.filter(item => item.id !== chat.id));
  await assert.rejects(reopened.readResource(nested.resourceId), /deleted/);
  const replacement = after.forest.resources.find(item => item.relativePath === nested.relativePath && !item.deleted)!;
  assert.notEqual(replacement.resourceId, nested.resourceId);
  assert.equal((await reopened.readResource(replacement.resourceId)).content, "Replacement source.");
  assert.equal((await reopened.readResource(adjacent.resourceId)).content, "Adjacent source.");
  assert.ok(!(await readdir(join(root, ".meta"))).some(name => name.startsWith("delete-")));
});

test("opening a legacy forest moves conversations and adds references without changing their content", async () => {
  const { root, parent } = await temporary();
  const legacy = join(root, ".chats");
  const records = await readdir(legacy);
  const originals = await Promise.all(records.map(file => readFile(join(legacy, file))));
  const dualRecord = JSON.parse(originals[0].toString("utf8")) as ChatRecordV1 & { parent: ChatParentV1 };
  await writeFile(join(legacy, records[0]), JSON.stringify({ ...dualRecord, parent: null, reference: referenceAt(dualRecord.parent.anchor) }));
  const first = await ForestStore.open(root);
  assert.equal((await first.snapshot()).chats.length, records.length);
  await assert.rejects(readdir(legacy), { code: "ENOENT" });
  for (const [index, file] of records.entries()) {
    const { parent, ...original } = JSON.parse(originals[index].toString("utf8")) as ChatRecordV1 & { parent: ChatParentV1 | null };
    const { reference, ...migrated } = JSON.parse(await readFile(join(root, ".meta", "conversation", file), "utf8")) as ChatRecordV1;
    assert.deepEqual(migrated, original);
    if (parent?.kind === "source") {
      const { anchor } = parent;
      assert.deepEqual(reference, { parent: { kind: anchor.source.kind, id: anchor.source.resourceId }, anchor });
    } else if (parent?.kind === "branch") {
      const { anchor } = parent;
      assert.deepEqual(reference, { parent: { kind: "chat", id: anchor.chatId }, anchor });
    } else {
      assert.equal(reference, undefined);
    }
  }
  const copied = join(parent, "Migrated forest copy");
  await cp(root, copied, { recursive: true });
  const reopened = await ForestStore.open(copied);
  assert.deepEqual(await reopened.chatSummaries(), await first.chatSummaries());
});

test("opening a Forest with older Conversation records preserves branches and Turns in canonical records", async () => {
  const { root } = await temporary();
  const original = await ForestStore.open(root);
  const before = await original.snapshot();
  assert.ok(before.chats.some(chat => chat.reference?.anchor?.kind === "markdown-text"));
  assert.ok(before.chats.some(chat => chat.reference?.parent.kind === "chat"));
  const older = join(root, ".meta", "chat");
  const canonical = join(root, ".meta", "conversation");
  await rename(canonical, older);

  const migrated = await ForestStore.open(root);
  assert.deepEqual((await migrated.snapshot()).chats, before.chats);
  await assert.rejects(readdir(older), { code: "ENOENT" });
  const reopened = await ForestStore.open(root);
  for (const chat of before.chats) {
    assert.equal(JSON.parse(await readFile(join(canonical, `${chat.id}.json`), "utf8")).id, chat.id);
    assert.deepEqual(await reopened.readChat(chat.id), chat);
  }
});

test("Forest Node metadata paths resolve to their nodes after reopening", async () => {
  const { root } = await temporary();
  await writeFile(join(root, "Chart.png"), Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aY1sAAAAASUVORK5CYII=", "base64"));
  await cp(fileURLToPath(new URL("../../assets/Returning to a source.pdf", import.meta.url)), join(root, "Guide.pdf"));
  const original = await ForestStore.open(root);
  const before = await original.explorerSnapshot();
  const markdown = before.forest.resources.find(file => file.kind === "markdown")!;
  const pdf = before.forest.resources.find(file => file.relativePath === "Guide.pdf")!;
  const chat = before.chats.find(record => record.reference?.anchor?.kind === "markdown-text")!;
  const image = before.images[0];
  assert.ok(image);
  const reopened = await ForestStore.open(root);

  assert.deepEqual(await reopened.resolveNodePath(`.meta/conversation/${chat.id}.json`), { kind: "chat", id: chat.id });
  assert.deepEqual(await reopened.resolveNodePath(`.meta/markdown/${markdown.resourceId}.json`), { kind: "markdown", id: markdown.resourceId });
  assert.deepEqual(await reopened.resolveNodePath(`.meta/pdf/${pdf.resourceId}.json`), { kind: "pdf", id: pdf.resourceId });
  assert.deepEqual(await reopened.resolveNodePath(`.meta/images/${image.id}.json`), { kind: "image", id: image.id });
  assert.equal(await reopened.resolveNodePath(`.meta/pdf/${markdown.resourceId}.json`), undefined);
  assert.equal(await reopened.resolveNodePath(".meta/conversation/index.json"), undefined);
  await rm(join(root, "Guide.pdf"));
  assert.equal(await reopened.resolveNodePath(`.meta/pdf/${pdf.resourceId}.json`), undefined);
}, 30_000);

test("resource metadata owns file locations and rebuilds the path and root indexes", async () => {
  const { root } = await temporary(false);
  await writeFile(join(root, "topic.md"), "# Topic");
  await mkdir(join(root, "Readings"));
  await mkdir(join(root, "_private"));
  const store = await ForestStore.open(root);
  const opened = await store.explorerSnapshot();
  const [resource] = opened.forest.resources;
  const metadata = `.meta/markdown/${resource.resourceId}.json`;
  const index = join(root, ".meta", "markdown", "index.json");
  const manifest = JSON.parse(await readFile(join(root, ".meta", "forest.json"), "utf8"));
  assert.deepEqual(manifest.resources, [{ resourceId: resource.resourceId, kind: "markdown" }]);
  assert.deepEqual(manifest.children, [
    { relativePath: "Readings", kind: "folder" },
    { id: resource.resourceId, kind: "markdown" },
  ]);
  assert.deepEqual(JSON.parse(await readFile(index, "utf8")), {
    "topic.md": { id: resource.resourceId, metaPath: metadata },
  });
  await store.moveEntry("topic.md", "Readings", "file");
  await writeFile(index, "{");
  await writeFile(join(root, ".meta", "links.json"), "{");
  const moved = await store.explorerSnapshot();
  assert.equal(moved.forest.resources[0].resourceId, resource.resourceId);
  assert.equal(JSON.parse(await readFile(join(root, metadata), "utf8")).relativePath, "Readings/topic.md");
  assert.deepEqual(JSON.parse(await readFile(index, "utf8")), {
    "Readings/topic.md": { id: resource.resourceId, metaPath: metadata },
  });
  assert.deepEqual(JSON.parse(await readFile(join(root, ".meta", "links.json"), "utf8")), {});
});

test("links rebuild PDF and image children and their anchors from authoritative records", async () => {
  const { root } = await temporary(false);
  await writeFile(join(root, "parent.md"), "Text.");
  await writeFile(join(root, "child.pdf"), "%PDF-1.7\n");
  await writeFile(join(root, "chart.png"), Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+XOW5CYII=", "base64",
  ));
  const store = await ForestStore.open(root);
  const snapshot = await store.explorerSnapshot();
  const source = snapshot.forest.resources.find(item => item.kind === "markdown")!;
  const pdf = snapshot.forest.resources.find(item => item.kind === "pdf")!;
  const [image] = snapshot.images;
  const parent = { kind: "markdown", id: source.resourceId } as const;
  const anchor = { version: 1, kind: "markdown-text", revision: source.revision,
    source: { kind: source.kind, resourceId: source.resourceId, relativePath: source.relativePath },
    text: { from: 0, to: 4, quote: "Text", prefix: "", suffix: "." } };
  const pdfPath = `.meta/pdf/${pdf.resourceId}.json`;
  const imagePath = `.meta/images/${image.id}.json`;
  for (const path of [pdfPath, imagePath]) {
    const previous = JSON.parse(await readFile(join(root, path), "utf8"));
    await writeFile(join(root, path), JSON.stringify({ ...previous, parent, anchor }));
  }
  await writeFile(join(root, ".meta/links.json"), "{");

  const reopened = await ForestStore.open(root);
  const next = await reopened.explorerSnapshot();
  assert.deepEqual(next.forest.children, [parent]);
  const children = next.links[parent.id];
  assert.deepEqual(children.map(({ id, kind, metaPath, anchor }) => ({ id, kind, metaPath, anchor })), [
    { id: pdf.resourceId, kind: "pdf", metaPath: pdfPath, anchor },
    { id: image.id, kind: "image", metaPath: imagePath, anchor },
  ]);
  assert.deepEqual(JSON.parse(await readFile(join(root, ".meta/links.json"), "utf8"))[parent.id], children);
});

test("legacy storage does not commit its version before rebuilding the relationship index", async () => {
  const { root } = await temporary();
  const path = join(root, ".meta/forest.json");
  const original = await readFile(path, "utf8");
  const notes = (await readdir(join(root, ".meta/notes"))).map(name => name.replace(/\.json$/, "")).sort();
  assert.equal(JSON.parse(original).version, 1);
  const write = ForestFiles.prototype.write;
  ForestFiles.prototype.write = function (name, ...args) {
    if (this.root === root && name === ".meta/links.json") return Promise.reject(new Error("Interrupted link index write"));
    return write.call(this, name, ...args);
  };
  try {
    await assert.rejects(ForestStore.open(root), /Interrupted link index write/);
  } finally { ForestFiles.prototype.write = write; }
  assert.equal(JSON.parse(await readFile(path, "utf8")).version, 1);
  assert.equal(await readFile(join(root, ".meta/forest.v1.bak"), "utf8"), original);

  const recovered = await ForestStore.open(root);
  const snapshot = await recovered.explorerSnapshot();
  assert.equal(JSON.parse(await readFile(path, "utf8")).version, 2);
  assert.equal(await readFile(join(root, ".meta/forest.v1.bak"), "utf8"), original);
  assert.deepEqual(snapshot.notes.map(note => note.id).sort(), notes);
  assert.deepEqual(Object.values(snapshot.links).flat().map(child => child.id).filter(id => notes.includes(id)).sort(), notes);
  assert.deepEqual(JSON.parse(await readFile(join(root, ".meta/links.json"), "utf8")), JSON.parse(JSON.stringify(snapshot.links)));
});

test("user images are stored in place and retain identity when Drawbridge moves them", async () => {
  const { root, parent } = await temporary(false);
  const screenshot = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jIU0AAAAASUVORK5CYII=";
  const png = Buffer.from(screenshot, "base64");
  await writeFile(join(root, "chart.png"), png);
  await mkdir(join(root, "Figures"));
  const store = await ForestStore.open(root);
  const snapshot = await store.explorerSnapshot();
  const [image] = snapshot.images;
  assert.equal(image.storage, "user");
  assert.equal(image.relativePath, "chart.png");
  assert.ok(snapshot.forest.children?.some(entry => entry.kind === "image" && entry.id === image.id));
  assert.deepEqual(await store.readImage(image.id), { bytes: new Uint8Array(png), mediaType: "image/png" });
  await store.moveEntry("chart.png", "Figures", "file");
  const copied = join(parent, "Image forest copy");
  await cp(root, copied, { recursive: true });
  const reopened = await ForestStore.open(copied);
  const moved = await reopened.explorerSnapshot();
  assert.equal(moved.images[0].id, image.id);
  assert.equal(moved.images[0].relativePath, "Figures/chart.png");
  assert.deepEqual(await reopened.readImage(image.id), { bytes: new Uint8Array(png), mediaType: "image/png" });
});

test("the chat index uses summaries on reopen and rebuilds after authoritative changes or damage", async () => {
  const { root } = await temporary();
  const store = await ForestStore.open(root);
  const first = await store.explorerSnapshot();
  const entry = first.chats[0];
  const indexPath = join(root, ".meta", "conversation", "index.json");
  assert.equal(JSON.parse(await readFile(indexPath, "utf8")).version, 1);
  let reads = 0;
  const read = ForestFiles.prototype.read;
  ForestFiles.prototype.read = function (name) {
    if (name.startsWith(".meta/conversation/") && name !== ".meta/conversation/index.json") reads++;
    return read.call(this, name);
  };
  let reopened: ForestStore;
  try {
    reopened = await ForestStore.open(root);
    assert.deepEqual((await reopened.explorerSnapshot()).chats, first.chats);
  } finally { ForestFiles.prototype.read = read; }
  assert.equal(reads, 0);
  const record = await reopened.updateChatDetails(entry.id, "Indexed label", true);
  const expected = summarizeChat(record);
  assert.deepEqual(JSON.parse(await readFile(indexPath, "utf8")).entries[entry.id].summary, expected);
  await writeFile(indexPath, "{");
  const repaired = await ForestStore.open(root);
  assert.deepEqual((await repaired.chatSummaries()).find(chat => chat.id === entry.id), expected);
  record.label = "Changed on disk";
  await writeFile(join(root, ".meta", "conversation", `${entry.id}.json`), JSON.stringify(record));
  assert.equal((await repaired.chatSummaries()).find(chat => chat.id === entry.id)?.title, "Changed on disk");
});

test("a published cheatsheet and its original chat result recover together after interruption", async () => {
  const { root } = await temporary();
  const store = await ForestStore.open(root);
  const chat = (await store.snapshot()).chats.find(record => record.turns.at(-1)?.attempt.status === "completed")!;
  const attempt = chat.turns.at(-1)!.attempt;
  if (attempt.status !== "completed") throw new Error("Expected a completed fixture turn");
  await store.updateChat(chat.id, current => ({ ...current!, turns: [...current!.turns.slice(0, -1), {
    ...current!.turns.at(-1)!, attempt: { id: attempt.id, status: "running", startedAt: attempt.startedAt },
  }] }));
  const relativePath = parseForestRelativePath("cheatsheets/recovery.md");
  const content = `# Recovered sheet\n\n[Source conversation](drawbridge:chat/${chat.id})\n`;
  const file = { resourceId: parseUuid(randomUUID()), relativePath, kind: "markdown",
    revision: parseDocumentRevision("sha256:" + createHash("sha256").update(content).digest("hex")) };
  const journal = join(root, ".meta", "create-cheatsheet.pending.json");
  await writeFile(journal, JSON.stringify({ version: 1, chatId: chat.id, attemptId: attempt.id, file, content,
    answer: attempt.answer, finishedAt: attempt.finishedAt }));
  await writeFile(join(root, relativePath), content);
  const reopened = await ForestStore.open(root);
  assert.equal((await reopened.readResource(file.resourceId)).content, content);
  const completed = (await reopened.readChat(chat.id)).turns.at(-1)!.attempt;
  assert.equal(completed.status, "completed");
  if (completed.status === "completed") assert.equal(completed.cheatsheet?.resourceId, file.resourceId);
  assert.equal((await reopened.chatSummaries()).find(entry => entry.id === chat.id)?.latestAttempt?.status, "completed");
  await assert.rejects(readFile(journal), { code: "ENOENT" });
});

test("a failed cheatsheet file write leaves the forest usable and keeps the destination free", async () => {
  const { root } = await temporary();
  const store = await ForestStore.open(root);
  const chat = (await store.snapshot()).chats.find(record => record.turns.at(-1)?.attempt.status === "completed")!;
  const attempt = chat.turns.at(-1)!.attempt;
  if (attempt.status !== "completed") throw new Error("Expected a completed fixture turn");
  await store.updateChat(chat.id, current => ({ ...current!, turns: [...current!.turns.slice(0, -1), {
    ...current!.turns.at(-1)!, attempt: { id: attempt.id, status: "running", startedAt: attempt.startedAt },
  }] }));
  const relativePath = "cheatsheets/write-denied.md";
  const write = ForestFiles.prototype.write;
  ForestFiles.prototype.write = function (path, ...args) {
    if (path === relativePath) return Promise.reject(Object.assign(new Error("Simulated access denied"), { code: "EACCES" }));
    return write.call(this, path, ...args);
  };
  try {
    await assert.rejects(store.publishCheatsheet(chat.id, attempt.id, relativePath, "# Work", attempt.answer), { code: "EACCES" });
    const reopened = await ForestStore.open(root);
    await assert.rejects(readFile(join(root, relativePath)), { code: "ENOENT" });
    await assert.rejects(readFile(join(root, ".meta", "create-cheatsheet.pending.json")), { code: "ENOENT" });
    assert.equal((await reopened.explorerSnapshot()).chats.find(item => item.id === chat.id)?.id, chat.id);
  } finally { ForestFiles.prototype.write = write; }
});

test("standalone chat locations agree with the index after direct moves and interrupted folder moves", async () => {
  const { root } = await temporary();
  const store = await ForestStore.open(root);
  const session = await store.explorerSnapshot();
  const standalone = session.chats.find(chat => chat.location.kind === "standalone")!;
  const attached = session.chats.find(chat => chat.location.kind === "file")!;
  assert.ok(standalone && attached);
  await mkdir(join(root, "archive"));
  await mkdir(join(root, "archive", "nested"));
  await mkdir(join(root, "moved"));
  await assert.rejects(store.moveChat(attached.id, "archive"), /Only standalone/);
  await store.moveChat(standalone.id, "archive/nested");
  const position = async (current: ForestStore, folder: string) => {
    const record = await current.readChat(standalone.id);
    assert.equal(record.id, standalone.id);
    assert.equal(record.folder ?? "", folder);
    assert.deepEqual((await current.chatSummaries()).find(chat => chat.id === standalone.id)?.location,
      { kind: "standalone", folder });
  };
  await position(store, "archive/nested");
  await writeFile(join(root, ".meta", "move-entry.pending.json"), JSON.stringify({ from: "archive", to: "moved/archive", kind: "folder" }));
  await rename(join(root, "archive"), join(root, "moved", "archive"));
  const reopened = await ForestStore.open(root);
  await position(reopened, "moved/archive/nested");
  const index = join(root, ".meta", "conversation", "index.json");
  await writeFile(index, "invalid");
  const rebuilt = await ForestStore.open(root);
  await position(rebuilt, "moved/archive/nested");
  await rebuilt.moveChat(standalone.id, "moved/archive");
  await position(rebuilt, "moved/archive");
  await rebuilt.moveChat(standalone.id, "");
  await position(await ForestStore.open(root), "");
});

test("Explorer creation preserves explicit extensions, reports occupied names and persists empty folders", async () => {
  const { root } = await temporary(false);
  const store = await ForestStore.open(root);
  await store.createExplorerItem("", "Fresh", "folder");
  await store.createExplorerItem("Fresh", "Draft", "file");
  await store.createExplorerItem("Fresh", "Data.csv", "file");
  for (const name of ["", "bad/name", "..", "NUL"]) await assert.rejects(store.createExplorerItem("Fresh", name, "file"));
  await assert.rejects(store.createExplorerItem("Fresh", "Draft.md", "file"), /already in use/);
  await store.createExplorerItem("Fresh", "Empty", "folder");
  const reopened = await (await ForestStore.open(root)).explorerSnapshot();
  assert.deepEqual(reopened.folders, ["Fresh", "Fresh/Empty"]);
  assert.deepEqual(reopened.otherFiles, ["Fresh/Data.csv"]);
  assert.equal(reopened.forest.resources[0].relativePath, "Fresh/Draft.md");
  assert.equal(await readFile(join(root, "Fresh", "Draft.md"), "utf8"), "");
});

test("fixture round trip, source changes and deletions preserve portable notes and quotes", async () => {
  const { root, parent } = await temporary();
  const store = await ForestStore.open(root);
  const first = await store.snapshot();
  assert.equal(first.chats.length, 5);
  assert.equal(first.notes.length, 2);
  assert.equal(first.availableResourceIds.length, 4);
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
  await store.updateNote(note.id, note.title ?? "", note.body);
  await store.saveAnchor(anchorId, note.anchor!);
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+XOWQAAAAASUVORK5CYII=", "base64");
  await store.saveScreenshot(anchorId, png);
  const relocated = join(parent, "Moved copy");
  await cp(root, relocated, { recursive: true });
  const copy = await ForestStore.open(relocated);
  const reopened = await copy.snapshot();
  assert.equal(reopened.forest.id, first.forest.id);
  assert.deepEqual(reopened.chats, first.chats);
  assert.deepEqual(await copy.readNote(note.id), note);
  const archived = JSON.parse(await readFile(join(relocated, ".meta", "anchors-v1-backup", anchorId + ".json"), "utf8"));
  assert.deepEqual(archived.anchor, note.anchor);
  assert.deepEqual(await copy.readScreenshot(anchorId), png);
  assert.equal(reopened.availableResourceIds.includes(source.resourceId), false);
  assert.deepEqual(reopened.notes[1], first.notes[1]);
});

test("partial chat or note preserves healthy siblings and invalid bytes", async () => {
  const { root } = await temporary();
  const store = await ForestStore.open(root);
  const first = await store.snapshot();
  const chat = first.chats[0];
  const path = join(root, ".meta", "conversation", chat.id + ".json");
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
    const chat: ChatRecordV1 = { id: parseUuid(randomUUID()), version: 1, treeId: tree.id,
      reference: { parent: { kind: resource.kind, id: resource.resourceId } }, turns: [] };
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
  const transaction = { tree: one.tree, chat: { ...third.chat, treeId: first.treeId, reference: undefined, parent: null } };
  await writeFile(join(root, ".meta/create-chat.pending.json"), JSON.stringify(transaction));
  const legacyPath = join(root, ".meta", "conversation", `${second.id}.json`);
  await writeFile(legacyPath, JSON.stringify({ ...second, reference: undefined, parent: null }));
  const recovered = await ForestStore.open(root);
  const after = await recovered.snapshot();
  assert.equal(after.forest.trees.length, 1);
  assert.equal(after.chats.length, 3);
  const reference = { parent: { kind: resource.kind, id: resource.resourceId } };
  assert.deepEqual(await recovered.readChat(transaction.chat.id), { ...third.chat, treeId: first.treeId, reference });
  assert.deepEqual(JSON.parse(await readFile(legacyPath, "utf8")), second);
  const explorer = await recovered.explorerSnapshot();
  assert.ok(explorer.links[resource.resourceId].some(child => child.id === second.id && child.anchor === undefined));

  const rootChatId = parseUuid(randomUUID());
  await recovered.saveChat({ version: 1, id: rootChatId, treeId: first.treeId, turns: [] });
  const reloaded = await (await ForestStore.open(root)).explorerSnapshot();
  assert.equal(reloaded.chats.find(chat => chat.id === rootChatId)?.location.kind, "standalone");
  assert.ok(!reloaded.links[resource.resourceId].some(child => child.id === rootChatId));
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
  const localNotes = join(root, ".meta/markdown");
  await rename(localNotes, externalNotes);
  await symlink(externalNotes, localNotes, process.platform === "win32" ? "junction" : "dir");
  await assert.rejects(store.updateNote(first.notes[0].id, "overwrite", "overwrite"));
  assert.equal(await readFile(join(root, first.notes[0].relativePath!), "utf8"), first.notes[0].body);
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
test("PDF deletion rejects a stale conversation preview and replays after partial removal", async () => {
  const { root } = await temporary();
  const path = "paper.pdf";
  await cp(join(windowsFixtures, "faults/two-columns.replacement.pdf"), join(root, path));
  let store = await ForestStore.open(root);
  const historical = (await store.snapshot()).forest.resources.find(file => file.relativePath === path)!;
  await cp(join(windowsFixtures, "forest/papers/two-columns.pdf"), join(root, path));
  const before = await store.snapshot();
  const source = before.forest.resources.find(file => file.relativePath === path && file.resourceId !== historical.resourceId)!;
  const anchor = {
    version: 1 as const, kind: "pdf-text" as const, source: { ...source, kind: "pdf" as const }, revision: source.revision,
    pageIndex: 0, extractionVersion: "test-v1", text: { from: 0, to: 4, quote: "Keep", prefix: "", suffix: "" },
  };
  const reference = referenceAt(anchor);
  const historicalReference = referenceAt({ ...anchor, revision: historical.revision, source: { ...historical, kind: "pdf" } });
  for (const [chat, savedReference] of [[before.chats[0], reference], [before.chats[3], historicalReference]] as const) {
    await writeFile(join(root, ".meta", "conversation", chat.id + ".json"), JSON.stringify({ ...chat, reference: savedReference }));
  }
  store = await ForestStore.open(root);
  const prior = await store.planEntryDeletion(path, "file");
  assert.deepEqual(prior.research?.chats, before.chats.slice(0, 3).map(chat => chat.id));
  const added = await store.saveChat({ ...before.chats[3], id: parseUuid(randomUUID()), reference });
  await assert.rejects(store.deleteEntry(path, "file", prior.version), /linked research changed/);
  assert.equal((await store.snapshot()).chats.length, 6);
  const confirmed = await store.planEntryDeletion(path, "file");
  assert.deepEqual(new Set(confirmed.research?.chats), new Set([...before.chats.slice(0, 3).map(chat => chat.id), added.id]));

  const remove = ForestFiles.prototype.remove;
  ForestFiles.prototype.remove = function (name) {
    if (this.root === root && name === `.meta/conversation/${before.chats[1].id}.json`) return Promise.reject(new Error("Interrupted chat removal"));
    return remove.call(this, name);
  };
  try {
    await assert.rejects(store.deleteEntry(path, "file", confirmed.version), /Interrupted chat removal/);
  } finally { ForestFiles.prototype.remove = remove; }
  await assert.rejects(readFile(join(root, path)), { code: "ENOENT" });
  const reopened = await ForestStore.open(root);
  assert.deepEqual((await reopened.snapshot()).chats, [{ ...before.chats[3], reference: historicalReference }, before.chats[4]]);
  assert.ok(!(await readdir(join(root, ".meta"))).some(name => name.startsWith("delete-file")));
});

test("linked deletion previews distinct descendants, rejects stale confirmation and preserves unrelated conversations", async () => {
  const { root } = await temporary();
  const store = await ForestStore.open(root);
  const { chats } = await store.snapshot();
  const anchor = chats[0].reference?.anchor;
  assert.ok(anchor?.kind === "markdown-text");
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
  const anchor = before.chats[0].reference!.anchor!;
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
  assert.equal(after.anchors.length, 0);
  assert.ok(await readFile(join(root, ".meta", "anchors-v1-backup", mark.id + ".json")));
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
  assert.equal(after.availableResourceIds.length, 3);
  assert.equal((await store.readResource(source.resourceId)).resource.relativePath, "readings/renamed.pdf");
  const replacement = after.forest.resources.find(item => item.relativePath === "paper.pdf");
  assert.ok(replacement && replacement.resourceId !== source.resourceId);
  await rename(moved, join(parent, "away.pdf"));
  assert.equal((await store.snapshot()).availableResourceIds.includes(source.resourceId), false);
  await rename(join(parent, "away.pdf"), path);
  const returned = await store.snapshot();
  assert.deepEqual(new Set(returned.availableResourceIds), new Set([source.resourceId, note.id]));
  await assert.rejects(store.readResource(replacement.resourceId), /unavailable/);
  const copy = join(parent, "copied forest");
  await cp(root, copy, { recursive: true });
  const reopened = await ForestStore.open(copy);
  assert.deepEqual(new Set((await reopened.snapshot()).availableResourceIds), new Set([source.resourceId, note.id]));
  const { relativePath: _relativePath, ...saved } = await reopened.readNote(note.id);
  assert.deepEqual(saved, note);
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
test("a missing Markdown Parent leaves a published Anchor destination recoverable and discards an unpublished one", async () => {
  for (const published of [false, true]) {
    const { root } = await temporary();
    const store = await ForestStore.open(root);
    const content = "Selected passage";
    const source = await store.createMarkdown("Selected.md", content);
    const treeId = parseUuid(randomUUID());
    const chatId = parseUuid(randomUUID());
    const anchor = {
      version: 1, kind: "markdown-text", source: { kind: "markdown", resourceId: source.resourceId, relativePath: source.relativePath },
      revision: source.revision, text: { from: 0, to: content.length, quote: content, prefix: "", suffix: "" },
    } as const;
    const write = ForestFiles.prototype.write;
    ForestFiles.prototype.write = function (path, ...args) {
      if (path === (published ? `.meta/conversation/${chatId}.json` : source.relativePath)) {
        return Promise.reject(new Error("Simulated interruption publishing an Anchor"));
      }
      return write.call(this, path, ...args);
    };
    try {
      await assert.rejects(store.createChat({
        version: 1, id: chatId, treeId, reference: referenceAt(anchor), turns: [],
      }, { version: 1, id: treeId, root: { kind: "markdown", resourceId: source.resourceId, relativePath: source.relativePath },
        title: "Selected", overrides: {} }), /Simulated interruption/);
    } finally { ForestFiles.prototype.write = write; }
    await rm(join(root, source.relativePath));
    const reopened = await ForestStore.open(root);
    if (!published) {
      await assert.rejects(reopened.readChat(chatId), { code: "ENOENT" });
      continue;
    }
    const saved = await reopened.readChat(chatId);
    assert.deepEqual(saved.reference?.parent, { kind: "markdown", id: source.resourceId });
    const savedAnchor = saved.reference?.anchor;
    assert.ok(savedAnchor?.kind === "markdown-text" && savedAnchor.redirectPath);
    assert.equal(await reopened.resolveNodePath(`.meta/conversation/${chatId}.json`).then(node => node?.id), chatId);
  }
});

test("moving and removing a file-backed Markdown Anchor updates its portable redirects", async () => {
  const { root } = await temporary(false);
  let store = await ForestStore.open(root);
  const first = await store.createMarkdown("First.md", "Original passage.");
  const second = await store.createMarkdown("Second.md", "New passage.");
  const child = await store.createMarkdown("Branch.md", "Branch body.");
  const node = { kind: "markdown", id: child.resourceId } as const;
  async function attach(source: typeof first, quote: string, interruptRedirect?: string) {
    const change = { node, parent: { kind: "markdown", id: source.resourceId }, anchor: {
      version: 1, kind: "markdown-text", source: { kind: "markdown", resourceId: source.resourceId, relativePath: source.relativePath },
      revision: source.revision, text: { from: 0, to: quote.length, quote, prefix: "", suffix: "" },
    } } as const;
    const { version } = await store.previewParentChange(change);
    if (interruptRedirect) {
      const write = ForestFiles.prototype.write;
      ForestFiles.prototype.write = function (path, ...args) {
        if (this.root === root && path === interruptRedirect) throw new Error("Interrupted old redirect update");
        return write.call(this, path, ...args);
      };
      try {
        await assert.rejects(store.confirmParentChange(change, version), /Interrupted old redirect update/);
      } finally { ForestFiles.prototype.write = write; }
      store = await ForestStore.open(root);
    } else await store.confirmParentChange(change, version);
    const branch = (await store.readResource(child.resourceId)).resource;
    assert.equal(branch.kind, "markdown");
    const saved = branch.anchor;
    assert.ok(saved?.kind === "markdown-text" && saved.redirectPath);
    assert.equal((await store.readResource(source.resourceId)).content, `[[${saved.redirectPath}|${quote}]]`);
    return saved.redirectPath;
  }
  const firstPath = await attach(first, "Original passage.");
  const destination = ".meta/markdown/" + child.resourceId + ".json";
  assert.deepEqual(await store.resolveMarkdownRedirect(firstPath), [{ path: destination, node }]);
  const secondPath = await attach(second, "New passage.", firstPath);
  assert.deepEqual(await store.resolveMarkdownRedirect(firstPath), []);
  assert.deepEqual(await store.resolveMarkdownRedirect(secondPath), [{ path: destination, node }]);
  const remove = { node, parent: { kind: "markdown", id: second.resourceId } } as const;
  await store.confirmParentChange(remove, (await store.previewParentChange(remove)).version);
  const reopened = await ForestStore.open(root);
  assert.deepEqual(await reopened.resolveMarkdownRedirect(secondPath), []);
  const branch = (await reopened.readResource(child.resourceId)).resource;
  assert.equal(branch.kind, "markdown");
  assert.deepEqual(branch.parent, remove.parent);
  assert.equal(branch.anchor, undefined);
});

test("a file-backed branch can approve a larger span on its existing Markdown redirect", async () => {
  const { root } = await temporary(false);
  const store = await ForestStore.open(root);
  const source = await store.createMarkdown("Parent.md", "Before chosen after.");
  const child = await store.createMarkdown("Branch.md", "Branch body.");
  const node = { kind: "markdown", id: child.resourceId } as const;
  const parent = { kind: "markdown", id: source.resourceId } as const;
  const anchor = { version: 1, kind: "markdown-text", source: { kind: "markdown", resourceId: source.resourceId, relativePath: source.relativePath },
    revision: source.revision, text: { from: 7, to: 13, quote: "chosen", prefix: "", suffix: "" } } as const;
  const original = { node, parent, anchor };
  await store.confirmParentChange(original, (await store.previewParentChange(original)).version);
  const linked = await store.readResource(source.resourceId);
  assert.equal(typeof linked.content, "string");
  const link = /\[\[(\.meta\/redirects\/[^|]+)\|chosen\]\]/.exec(linked.content as string);
  assert.ok(link);
  const text = String(linked.content);
  const from = text.indexOf("|chosen") + 1;
  const to = text.indexOf(" after.") + " after".length;
  const shift = { node, parent, anchor: { ...anchor, revision: linked.resource.revision,
    text: { from, to, quote: text.slice(from, to), visibleQuote: "chosen after", prefix: "", suffix: "" } } };
  const preview = await store.previewParentChange(shift);
  assert.equal(preview.markdownLabel, "chosen after");
  assert.equal((await store.readResource(source.resourceId)).content, linked.content);
  await store.confirmParentChange(shift, preview.version);
  assert.equal((await store.readResource(source.resourceId)).content, `Before [[${link[1]}|chosen after]].`);
  assert.deepEqual(await store.resolveMarkdownRedirect(link[1]), [{ path: `.meta/markdown/${child.resourceId}.json`, node }]);
});
