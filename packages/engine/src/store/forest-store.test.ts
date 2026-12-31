import workspaceLocations from "../../configs/workspace-locations.json" with { type: "json" };
import assert from "node:assert/strict";
import { afterEach, test } from "bun:test";
import { createHash, randomUUID } from "node:crypto";
import { cp, link, lstat, mkdir, mkdtemp, readFile, readdir, readlink, realpath, rename, rm, rmdir, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseDocumentRevision, parseForestRelativePath, parseUuid, referenceAt, type ChatParentV1, type ChatRecordV1 } from "../shared/forest-contracts";
import { managedImagePath, parseImageSource } from "../shared/image-records";
import { summarizeChat } from "../shared/chat-summary";
import { projectForestDiscovery } from "../research/discovery/projection";
import { ForestStore } from "./forest-store";
import { ForestFiles } from "./files";

const fixture = fileURLToPath(new URL("../../" + workspaceLocations.fixtures.portable + "/", import.meta.url));
const legacyFixture = fileURLToPath(new URL("../../" + workspaceLocations.fixtures.legacyPortable + "/", import.meta.url));
const parents: string[] = [];
async function temporary(copy: boolean | "legacy" = true) {
  const parent = await mkdtemp(join(await realpath(tmpdir()), "drawbridge-store-"));
  parents.push(parent);
  const root = join(parent, "Forest Δ");
  if (copy) await cp(copy === "legacy" ? legacyFixture : fixture, root, { recursive: true });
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

test("Forest links use the case sensitivity of the source filesystem", async () => {
  const { root } = await temporary(false);
  await writeFile(join(root, "Source.md"), "Upper case");
  const separate = !await lstat(join(root, "source.md")).catch(() => undefined);
  if (separate) await writeFile(join(root, "source.md"), "Lower case");
  const store = await ForestStore.open(root);
  await store.explorerSnapshot();
  const upper = await store.resolveNodePath("Source.md");
  const lower = await store.resolveNodePath("source.md");
  assert.ok(upper && lower);
  assert.equal(upper.id !== lower.id, separate);
  assert.equal((await store.readResource(lower.id)).content, separate ? "Lower case" : "Upper case");
});

test("a Markdown link through differently capitalized directories follows the filesystem", async () => {
  const { root } = await temporary(false);
  await mkdir(join(root, "Sources"));
  await writeFile(join(root, "Sources", "Paper.md"), "Paper");
  const alias = "sources/paper.md";
  const resolvesOnDisk = Boolean(await lstat(join(root, alias)).catch(() => undefined));
  const store = await ForestStore.open(root);
  await store.explorerSnapshot();
  const original = await store.resolveNodePath("Sources/Paper.md");
  assert.ok(original);
  assert.deepEqual(await store.resolveNodePath(alias), resolvesOnDisk ? original : undefined);
});

test("a damaged Evidence record preserves the Conversation, healthy siblings, and the original bytes", async () => {
  const { root } = await temporary();
  const store = await ForestStore.open(root);
  const { chats } = await store.snapshot();
  const original = chats.find(chat => chat.turns[0]?.attempt.status === "completed")!;
  const sibling = chats.find(chat => chat.id !== original.id)!;
  const turn = original.turns[0];
  const previous = { ...turn.attempt, id: parseUuid(randomUUID()), evidence: { sources: [], searches: [], skipped: "damaged", citations: [] } };
  const damaged = JSON.stringify({ ...original, turns: [{ ...turn, previousAttempts: [previous],
    attempt: { ...turn.attempt, evidence: { sources: [], searches: [], skipped: [], citations: [], webActivity: ["damaged"] } } }] });
  const directory = join(root, ".meta", "conversation");
  const path = join(directory, original.id + ".json");
  await writeFile(path, damaged);
  const reopened = await ForestStore.open(root);
  const repaired = await reopened.readChat(original.id);
  assert.deepEqual(repaired.turns[0].question, turn.question);
  for (const attempt of [repaired.turns[0].attempt, repaired.turns[0].previousAttempts![0]]) {
    assert.match(attempt.evidence!.skipped[0], /original Conversation record is preserved/);
    assert.deepEqual(attempt.evidence!.citations, []);
  }
  assert.deepEqual(await reopened.readChat(sibling.id), sibling);
  assert.equal(await readFile(path, "utf8"), damaged);
  await reopened.saveChat({ ...repaired, bookmarked: true });
  const backups = (await readdir(directory)).filter(name => name.startsWith(original.id) && name.endsWith(".bak"));
  assert.equal(backups.length, 1);
  assert.equal(await readFile(join(directory, backups[0]), "utf8"), damaged);
  assert.equal((await reopened.readChat(original.id)).bookmarked, true);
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
  const guide = fileURLToPath(new URL("../../" + workspaceLocations.examples["reading-research"].source + "/Returning to a source.pdf", import.meta.url));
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
  await cp(fileURLToPath(new URL("../../" + workspaceLocations.examples["reading-research"].source + "/Returning to a source.pdf", import.meta.url)), join(root, "Guide.pdf"));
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

test("cursor tags in a blank Markdown Parent link directly to PDF and Image files", async () => {
  const { root } = await temporary(false);
  await mkdir(join(root, "notes"));
  await writeFile(join(root, "Paper (1) #2.pdf"), "PDF bytes");
  const png = Buffer.from("89504e470d0a1a0a", "hex");
  await writeFile(join(root, "Chart.png"), png);
  const store = await ForestStore.open(root);
  const parent = await store.createMarkdown("notes/Parent.md", "");
  const snapshot = await store.explorerSnapshot();
  const pdf = snapshot.forest.resources.find(item => item.kind === "pdf")!;
  const id = parseUuid(randomUUID());
  await store.saveScreenshot(id, png);
  for (const [node, path, href] of [
    [{ kind: "pdf", id: pdf.resourceId }, pdf.relativePath, "../Paper%20%281%29%20%232.pdf"],
    [{ kind: "image", id: snapshot.images[0].id }, "Chart.png", "../Chart.png"],
    [{ kind: "image", id }, ".meta/image-store/" + id + ".png", "../.meta/image-store/" + id + ".png"],
  ] as const) {
    const { resource } = await store.readResource(parent.resourceId);
    const change = { node, parent: { kind: "markdown", id: parent.resourceId }, anchor: {
      version: 1, kind: "markdown-text", revision: resource.revision,
      source: { kind: "markdown", resourceId: parent.resourceId, relativePath: parent.relativePath },
      text: { from: 0, to: 0, quote: "", prefix: "", suffix: "" },
    } } as const;
    await store.confirmParentChange(change, (await store.previewParentChange(change)).version);
    const text = String((await store.readResource(parent.resourceId)).content);
    assert.ok(text.startsWith("[\u2693](" + href + ")"));
    assert.ok(!text.includes(".meta/redirects/"));
    assert.deepEqual(await store.resolveNodePath(path), node);
  }
});

test("File Nodes can change Parent without moving their bytes", async () => {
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

test("detaching an anchored Markdown Document replays placement and redirect cleanup together", async () => {
  const { root } = await temporary(false);
  await mkdir(join(root, "archive"));
  let store = await ForestStore.open(root);
  const quote = "Selected passage.";
  const source = await store.createMarkdown("Parent.md", quote);
  const id = parseUuid(randomUUID());
  await store.saveNote({ version: 1, id, title: "Observation", body: "Saved research", anchor: {
    version: 1, kind: "markdown-text",
    source: { kind: "markdown", resourceId: source.resourceId, relativePath: source.relativePath },
    revision: source.revision, text: { from: quote.length, to: quote.length, quote: "", prefix: "", suffix: "" },
  } });
  const original = await store.readNote(id);
  assert.ok(original.relativePath && original.anchor?.kind === "markdown-text" && original.anchor.linkId);
  const redirect = original.anchor.linkId;
  const destination = join(root, "archive", "Observation.md");
  const change = { node: { kind: "markdown", id }, parent: null, destinationFolder: "archive" } as const;
  const { version } = await store.previewParentChange(change);
  const relocate = ForestFiles.prototype.relocateDetachedFile;
  ForestFiles.prototype.relocateDetachedFile = async function (...args) {
    if (this.root !== root) return relocate.call(this, ...args);
    await link(join(root, original.relativePath!), destination);
    throw new Error("Interrupted detachment");
  };
  try {
    await assert.rejects(store.confirmParentChange(change, version), /Interrupted detachment/);
  } finally { ForestFiles.prototype.relocateDetachedFile = relocate; }

  const moveJournalPath = join(root, ".meta", "move-entry.pending.json");
  const { detachedRedirect, entryIdentity, ...legacyMove } = JSON.parse(await readFile(moveJournalPath, "utf8"));
  assert.equal(detachedRedirect, redirect);
  assert.equal(entryIdentity, legacyMove.detachedIdentity);
  await writeFile(moveJournalPath, JSON.stringify(legacyMove));
  await writeFile(join(root, ".meta", "change-region-parent.pending.json"), JSON.stringify({
    kind: "markdown", node: change.node, previousRedirect: redirect,
    relocation: "archive/Observation.md", originalPath: original.relativePath,
  }));
  await writeFile(destination, "Edited research");

  store = await ForestStore.open(root);
  const preserved = await store.readNote(id);
  assert.equal(preserved.body, "Edited research");
  assert.equal(preserved.relativePath, original.relativePath);
  assert.deepEqual(preserved.anchor, original.anchor);
  assert.ok(String((await store.readResource(source.resourceId)).content).includes(redirect));
  await assert.rejects(readFile(destination), { code: "ENOENT" });

  const retry = await store.previewParentChange(change);
  const write = ForestFiles.prototype.write;
  ForestFiles.prototype.write = function (name, ...args) {
    if (this.root === root && name === source.relativePath) return Promise.reject(new Error("Interrupted redirect cleanup"));
    return write.call(this, name, ...args);
  };
  try {
    await assert.rejects(store.confirmParentChange(change, retry.version), /Interrupted redirect cleanup/);
  } finally { ForestFiles.prototype.write = write; }

  const reopened = await ForestStore.open(root);
  const detached = (await reopened.readManifest()).resources.find(file => file.resourceId === id);
  assert.equal(detached?.relativePath, "archive/Observation.md");
  assert.equal(detached?.parent, undefined);
  assert.equal(detached?.anchor, undefined);
  assert.equal(await readFile(destination, "utf8"), "Edited research");
  assert.equal((await reopened.readResource(source.resourceId)).content, quote);
});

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

test("interrupted file moves finish with the original Node when the source path is reused", async () => {
  const { root } = await temporary(false);
  await mkdir(join(root, "archive"));
  const store = await ForestStore.open(root);
  const source = await store.createMarkdown("Source.md", "Saved source.");
  const node = { kind: "markdown", id: source.resourceId } as const;
  const noteId = parseUuid(randomUUID());
  await store.saveNote({ version: 1, id: noteId, parent: node, body: "Child research." });
  const note = await store.readNote(noteId);

  const move = ForestFiles.prototype.move;
  ForestFiles.prototype.move = async function (from, ...args) {
    await move.call(this, from, ...args);
    if (this.root === root && from === source.relativePath) throw new Error("Interrupted source move");
  };
  try {
    await assert.rejects(store.moveEntry(source.relativePath, "archive", "file"), /Interrupted source move/);
  } finally { ForestFiles.prototype.move = move; }
  await writeFile(join(root, source.relativePath), "Replacement source.");

  const reopened = await ForestStore.open(root);
  const { forest, links } = await reopened.explorerSnapshot();
  assert.equal((await reopened.readResource(source.resourceId)).resource.relativePath, "archive/Source.md");
  const replacement = forest.resources.find(file => file.relativePath === source.relativePath && !file.deleted);
  assert.ok(replacement && replacement.resourceId !== source.resourceId);
  assert.equal((await reopened.readResource(replacement.resourceId)).content, "Replacement source.");
  assert.equal((await reopened.readNote(noteId)).relativePath, "archive/" + note.relativePath);
  assert.deepEqual(links[source.resourceId].map(child => child.id), [noteId]);
});

test.each([[false], [true]])("a copied Forest replays a pending file move with stable Nodes (already moved: %s)", async alreadyMoved => {
  const { root, parent } = await temporary(false);
  await mkdir(join(root, "archive"));
  const store = await ForestStore.open(root);
  const source = await store.createMarkdown("Source.md", "Saved source.");
  const node = { kind: "markdown", id: source.resourceId } as const;
  const noteId = parseUuid(randomUUID());
  await store.saveNote({ version: 1, id: noteId, parent: node, body: "Nested observations." });
  const note = await store.readNote(noteId);

  const move = ForestFiles.prototype.move;
  ForestFiles.prototype.move = async function (from, ...args) {
    if (this.root !== root || from !== source.relativePath) return move.call(this, from, ...args);
    if (alreadyMoved) await move.call(this, from, ...args);
    throw new Error("Interrupted portable move");
  };
  try {
    await assert.rejects(store.moveEntry(source.relativePath, "archive", "file"), /Interrupted portable move/);
  } finally { ForestFiles.prototype.move = move; }

  const copy = join(parent, "Portable copy");
  await cp(root, copy, { recursive: true });
  const reopened = await ForestStore.open(copy);
  const { forest, links } = await reopened.explorerSnapshot();
  const record = forest.resources.find(file => file.resourceId === source.resourceId);
  assert.equal(record?.relativePath, "archive/Source.md");
  assert.equal(record?.deleted, undefined);
  assert.equal((await reopened.readResource(source.resourceId)).content, "Saved source.");
  const movedNote = await reopened.readNote(noteId);
  assert.equal(movedNote.relativePath, "archive/" + note.relativePath);
  assert.deepEqual(movedNote.parent, node);
  assert.deepEqual(links[source.resourceId].map(child => child.id), [noteId]);
  await assert.rejects(readFile(join(copy, ".meta", "move-entry.pending.json")), { code: "ENOENT" });
});

test.each([[false, false], [true, false], [false, true], [true, true]])(
  "a copied Forest replays a folder move with a hard-linked bystander (already moved: %s, legacy journal: %s)", async (alreadyMoved, legacy) => {
  const { root, parent } = await temporary();
  await mkdir(join(root, "archive"));
  await writeFile(join(parent, "bystander.txt"), "Unrelated to the Forest Nodes.");
  await link(join(parent, "bystander.txt"), join(root, "readings", "bystander.txt"));
  const store = await ForestStore.open(root);
  const before = await store.snapshot();
  const source = before.forest.resources.find(file => file.kind === "markdown" && file.relativePath.startsWith("readings/"))!;
  const chat = before.chats.find(chat => chat.reference?.parent.id === source.resourceId && chat.reference.anchor)!;
  const anchor = chat.reference!.anchor!;
  assert.equal(anchor.kind, "markdown-text");
  const original = await store.readResource(source.resourceId);

  const move = ForestFiles.prototype.move;
  ForestFiles.prototype.move = async function (from, ...args) {
    if (this.root !== root || from !== "readings") return move.call(this, from, ...args);
    if (alreadyMoved) await move.call(this, from, ...args);
    throw new Error("Interrupted folder move");
  };
  try {
    await assert.rejects(store.moveEntry("readings", "archive", "folder"), /Interrupted folder move/);
  } finally { ForestFiles.prototype.move = move; }
  if (legacy) {
    const journal = join(root, ".meta", "move-entry.pending.json");
    const saved = JSON.parse(await readFile(journal, "utf8"));
    delete saved.sourceNodes;
    delete saved.sourceImages;
    await writeFile(journal, JSON.stringify(saved));
  }

  const copy = join(parent, "Portable copy");
  await cp(root, copy, { recursive: true });
  for (let attempt = 0; attempt < 2; attempt++) {
    const reopened = await ForestStore.open(copy);
    const { forest } = await reopened.explorerSnapshot();
    const target = `archive/${source.relativePath}`;
    assert.deepEqual(forest.resources.filter(file => file.relativePath === target).map(file => file.resourceId), [source.resourceId]);
    assert.equal((await reopened.readResource(source.resourceId)).content, original.content);
    assert.deepEqual((await reopened.readChat(chat.id)).reference, {
      ...chat.reference, anchor: { ...anchor, source: { ...anchor.source, relativePath: target } },
    });
    await assert.rejects(readFile(join(copy, source.relativePath)), { code: "ENOENT" });
    assert.equal(await readFile(join(copy, "archive", "readings", "bystander.txt"), "utf8"), "Unrelated to the Forest Nodes.");
  }
});

test("a temporary source Image read failure leaves the move unstaged", async () => {
  const { root } = await temporary(false);
  await mkdir(join(root, "archive"));
  const sourcePath = "Figure.png";
  const destinationPath = "archive/Figure.png";
  const bytes = Buffer.from("89504e470d0a1a0a01", "hex");
  await writeFile(join(root, sourcePath), bytes);
  const store = await ForestStore.open(root);
  const [source] = (await store.explorerSnapshot()).images;

  const read = ForestFiles.prototype.read;
  ForestFiles.prototype.read = async function (path) {
    if (this.root === root && path === sourcePath) {
      throw Object.assign(new Error("Temporary source Image read failure"), { code: "EPERM" });
    }
    return read.call(this, path);
  };
  try {
    await assert.rejects(store.moveEntry(sourcePath, "archive", "file"), { code: "EPERM" });
  } finally { ForestFiles.prototype.read = read; }

  await assert.rejects(readFile(join(root, ".meta", "move-entry.pending.json")), { code: "ENOENT" });
  await assert.rejects(readFile(join(root, destinationPath)), { code: "ENOENT" });
  assert.deepEqual(await store.resolveNodePath(sourcePath), { kind: "image", id: source.id });
  await store.moveEntry(sourcePath, "archive", "file");
  assert.deepEqual(await store.resolveNodePath(destinationPath), { kind: "image", id: source.id });
});

test("a temporary destination Image read failure keeps the source identity recoverable after rename", async () => {
  const { root } = await temporary(false);
  await mkdir(join(root, "archive"));
  const sourcePath = "Figure.png";
  const destinationPath = "archive/Figure.png";
  const bytes = Buffer.from("89504e470d0a1a0a01", "hex");
  await writeFile(join(root, sourcePath), bytes);
  await writeFile(join(root, destinationPath), bytes);
  const store = await ForestStore.open(root);
  const { images } = await store.explorerSnapshot();
  const source = images.find(image => image.relativePath === sourcePath)!;
  const history = images.find(image => image.relativePath === destinationPath)!;
  await rm(join(root, destinationPath));
  await store.explorerSnapshot();

  const read = ForestFiles.prototype.read;
  ForestFiles.prototype.read = async function (path) {
    if (this.root === root && path === destinationPath) {
      throw Object.assign(new Error("Temporary destination Image read failure"), { code: "EPERM" });
    }
    return read.call(this, path);
  };
  try {
    await assert.rejects(store.moveEntry(sourcePath, "archive", "file"));
  } finally { ForestFiles.prototype.read = read; }

  const journal = join(root, ".meta", "move-entry.pending.json");
  await readFile(journal);
  assert.deepEqual(await readFile(join(root, destinationPath)), bytes);
  assert.equal(await store.resolveNodePath(destinationPath), undefined);
  await assert.rejects(store.readImage(history.id), /move is still pending/);
  const reopened = await ForestStore.open(root);
  assert.deepEqual(await reopened.resolveNodePath(destinationPath), { kind: "image", id: source.id });
  assert.deepEqual(await reopened.readImage(source.id), { bytes: new Uint8Array(bytes), mediaType: "image/png" });
  await assert.rejects(reopened.readImage(history.id), /unavailable/);
  await assert.rejects(readFile(journal), { code: "ENOENT" });
});

test.each(["Figure.bin", "Figure.jpg"])("an Image renamed to %s retains its identity when renamed back after reopening", async genericPath => {
  const { root } = await temporary(false);
  const sourcePath = "Figure.png";
  const bytes = Buffer.from("89504e470d0a1a0a01", "hex");
  const journal = join(root, ".meta", "move-entry.pending.json");
  await writeFile(join(root, sourcePath), bytes);
  const store = await ForestStore.open(root);
  const [source] = (await store.explorerSnapshot()).images;

  await store.renameFile(sourcePath, genericPath);
  await assert.rejects(readFile(join(root, sourcePath)), { code: "ENOENT" });
  assert.deepEqual(await readFile(join(root, genericPath)), bytes);
  await assert.rejects(readFile(journal), { code: "ENOENT" });

  const reopened = await ForestStore.open(root);
  assert.deepEqual((await reopened.explorerSnapshot()).images, []);
  assert.equal((await reopened.readManifest()).resources.find(item => item.resourceId === source.id)?.relativePath, sourcePath);
  await reopened.renameFile(genericPath, sourcePath);
  await assert.rejects(readFile(join(root, genericPath)), { code: "ENOENT" });
  await assert.rejects(readFile(journal), { code: "ENOENT" });
  assert.deepEqual((await reopened.explorerSnapshot()).images.map(({ id, relativePath }) => ({ id, relativePath })),
    [{ id: source.id, relativePath: sourcePath }]);
  assert.deepEqual(await reopened.readImage(source.id), { bytes: new Uint8Array(bytes), mediaType: "image/png" });
});

test("a folder move preserves a file that replaced a previously tracked Image", async () => {
  const { root } = await temporary(false);
  await mkdir(join(root, "readings"));
  await mkdir(join(root, "archive"));
  const sourcePath = "readings/Figure.png";
  const destinationPath = "archive/readings/Figure.png";
  const journal = join(root, ".meta", "move-entry.pending.json");
  await writeFile(join(root, sourcePath), Buffer.from("89504e470d0a1a0a01", "hex"));
  const store = await ForestStore.open(root);
  const [source] = (await store.explorerSnapshot()).images;

  await writeFile(join(root, sourcePath), "Replacement text.");
  assert.deepEqual((await store.explorerSnapshot()).images, []);
  await store.moveEntry("readings", "archive", "folder");
  await assert.rejects(readFile(join(root, sourcePath)), { code: "ENOENT" });
  assert.equal(await readFile(join(root, destinationPath), "utf8"), "Replacement text.");
  await assert.rejects(readFile(journal), { code: "ENOENT" });

  const reopened = await ForestStore.open(root);
  assert.equal(await reopened.resolveNodePath(destinationPath), undefined);
  assert.equal((await reopened.readManifest()).resources.find(item => item.resourceId === source.id)?.relativePath, sourcePath);
});

test("a staged Image rename stays pending if the destination bytes cease to match its format", async () => {
  const { root } = await temporary(false);
  const sourcePath = "Figure.png";
  const destinationPath = "Chart.png";
  const destination = join(root, destinationPath);
  const bytes = Buffer.from("89504e470d0a1a0a01", "hex");
  const journal = join(root, ".meta", "move-entry.pending.json");
  await writeFile(join(root, sourcePath), bytes);
  const store = await ForestStore.open(root);
  const [source] = (await store.explorerSnapshot()).images;

  const move = ForestFiles.prototype.move;
  ForestFiles.prototype.move = async function (from, ...args) {
    await move.call(this, from, ...args);
    if (this.root === root && from === sourcePath) await writeFile(destination, "Replacement text.");
  };
  try { await assert.rejects(store.renameFile(sourcePath, destinationPath)); }
  finally { ForestFiles.prototype.move = move; }

  const reopened = await ForestStore.open(root);
  await readFile(journal);
  await assert.rejects(reopened.readImage(source.id), /move is still pending/);
  assert.equal(await reopened.resolveNodePath(destinationPath), undefined);

  await writeFile(destination, bytes);
  const recovered = await ForestStore.open(root);
  assert.deepEqual(await recovered.resolveNodePath(destinationPath), { kind: "image", id: source.id });
  await assert.rejects(readFile(journal), { code: "ENOENT" });
});

test("a withdrawn destination Image cannot verify a different Image's move in a copied Forest", async () => {
  const { root, parent } = await temporary(false);
  await mkdir(join(root, "readings"));
  await mkdir(join(root, "archive", "readings"), { recursive: true });
  await writeFile(join(parent, "bystander.txt"), "Unrelated file.");
  await link(join(parent, "bystander.txt"), join(root, "readings", "bystander.txt"));
  const store = await ForestStore.open(root);
  const sourcePath = "readings/Figure.png";
  const destinationPath = "archive/readings/Figure.png";
  const sourceBytes = Buffer.from("89504e470d0a1a0a01", "hex");
  const destinationBytes = Buffer.from("89504e470d0a1a0a02", "hex");
  await writeFile(join(root, sourcePath), sourceBytes);
  await writeFile(join(root, destinationPath), destinationBytes);
  const { images } = await store.explorerSnapshot();
  const source = images.find(image => image.relativePath === sourcePath)!;
  const previous = images.find(image => image.relativePath === destinationPath)!;
  await rename(join(root, "archive", "readings"), join(parent, "Withdrawn destination"));
  await store.explorerSnapshot();

  const move = ForestFiles.prototype.move;
  ForestFiles.prototype.move = async function (from, ...args) {
    await move.call(this, from, ...args);
    if (this.root === root && from === "readings") throw new Error("Interrupted folder move");
  };
  try {
    await assert.rejects(store.moveEntry("readings", "archive", "folder"), /Interrupted folder move/);
  } finally { ForestFiles.prototype.move = move; }

  const copy = join(parent, "Portable copy");
  await cp(root, copy, { recursive: true });
  await writeFile(join(copy, destinationPath), destinationBytes);
  const reopened = await ForestStore.open(copy);
  const paths = new Map((await reopened.readManifest()).resources.map(file => [file.resourceId, file.relativePath]));
  assert.equal(paths.get(source.id), sourcePath);
  assert.equal(paths.get(previous.id), destinationPath);
  await assert.rejects(reopened.readResource(source.id), /move is still pending/);
  await assert.rejects(reopened.readResource(previous.id), /move is still pending/);
  assert.deepEqual(await readFile(join(copy, destinationPath)), destinationBytes);

  await writeFile(join(copy, destinationPath), sourceBytes);
  const recovered = await (await ForestStore.open(copy)).explorerSnapshot();
  assert.equal(recovered.images.find(image => image.relativePath === destinationPath)?.id, source.id);
});

test.each([["stale available destination"], ["withdrawn destination"], ["restored source"], ["legacy journal"]])(
  "a copied folder move preserves the source Image ID when destination history has identical bytes (%s)", async state => {
  const { root, parent } = await temporary(false);
  const bytes = Buffer.from("89504e470d0a1a0a01", "hex");
  for (const location of ["first", "second"]) {
    await mkdir(join(root, location, "readings"), { recursive: true });
    await writeFile(join(root, location, "readings", "Figure.png"), bytes);
  }
  const store = await ForestStore.open(root);
  const before = await store.explorerSnapshot();
  const [previous, source] = before.images.sort((left, right) => left.id.localeCompare(right.id));
  const sourceFolder = dirname(source.relativePath);
  const destinationFolder = dirname(previous.relativePath);
  await writeFile(join(parent, "bystander.txt"), "Unrelated file.");
  await link(join(parent, "bystander.txt"), join(root, sourceFolder, "bystander.txt"));
  await rename(join(root, destinationFolder), join(parent, "Withdrawn destination"));
  if (state === "withdrawn destination") assert.deepEqual((await store.explorerSnapshot()).images.map(image => image.id), [source.id]);
  if (state === "restored source") {
    const withdrawn = join(parent, "Withdrawn source");
    await rename(join(root, sourceFolder), withdrawn);
    assert.deepEqual((await store.explorerSnapshot()).images, []);
    await rename(withdrawn, join(root, sourceFolder));
    assert.deepEqual(await store.readImage(source.id), { bytes: new Uint8Array(bytes), mediaType: "image/png" });
  }

  const move = ForestFiles.prototype.move;
  ForestFiles.prototype.move = async function (from, ...args) {
    await move.call(this, from, ...args);
    if (this.root === root && from === sourceFolder) throw new Error("Interrupted folder move");
  };
  try {
    await assert.rejects(store.moveEntry(sourceFolder, dirname(destinationFolder), "folder"), /Interrupted folder move/);
  } finally { ForestFiles.prototype.move = move; }
  if (state === "legacy journal") {
    const journal = join(root, ".meta", "move-entry.pending.json");
    const saved = JSON.parse(await readFile(journal, "utf8"));
    delete saved.sourceImages;
    await writeFile(journal, JSON.stringify(saved));
  }

  const copy = join(parent, "Portable copy");
  await cp(root, copy, { recursive: true });
  const reopened = await ForestStore.open(copy);
  assert.equal((await reopened.readManifest()).resources.find(file => file.resourceId === previous.id)?.relativePath, previous.relativePath);
  const selected = { kind: "image", id: source.id };
  assert.deepEqual(await reopened.resolveNodePath(previous.relativePath), selected);
  assert.deepEqual(await reopened.resolveNodePath(`.meta/images/${source.id}.json`), selected);
  assert.equal(await reopened.resolveNodePath(`.meta/images/${previous.id}.json`), undefined);
  await assert.rejects(reopened.readImage(previous.id), /unavailable/);
  await assert.rejects(reopened.readResource(previous.id), /unavailable/);
  const { images } = await reopened.explorerSnapshot();
  assert.equal(images.find(image => image.relativePath === previous.relativePath)?.id, source.id);
});

test("a copied Forest leaves ambiguous legacy Image ownership pending while unrelated work continues", async () => {
  const { root, parent } = await temporary(false);
  await mkdir(join(root, "readings"));
  await mkdir(join(root, "archive", "readings"), { recursive: true });
  const sourcePath = "readings/Figure.png";
  const destinationPath = "archive/readings/Figure.png";
  const bytes = Buffer.from("89504e470d0a1a0a01", "hex");
  await writeFile(join(root, sourcePath), bytes);
  await writeFile(join(root, destinationPath), bytes);
  await writeFile(join(parent, "bystander.txt"), "Unrelated file.");
  await link(join(parent, "bystander.txt"), join(root, "readings", "bystander.txt"));
  const store = await ForestStore.open(root);
  const { images } = await store.explorerSnapshot();
  const source = images.find(image => image.relativePath === sourcePath)!;
  const history = images.find(image => image.relativePath === destinationPath)!;
  await rename(join(root, "archive", "readings"), join(parent, "Withdrawn destination"));

  const move = ForestFiles.prototype.move;
  ForestFiles.prototype.move = async function (from, ...args) {
    await move.call(this, from, ...args);
    if (this.root === root && from === "readings") throw new Error("Interrupted folder move");
  };
  try {
    await assert.rejects(store.moveEntry("readings", "archive", "folder"), /Interrupted folder move/);
  } finally { ForestFiles.prototype.move = move; }

  const copy = join(parent, "Portable copy");
  await cp(root, copy, { recursive: true });
  const journal = join(copy, ".meta", "move-entry.pending.json");
  const saved = JSON.parse(await readFile(journal, "utf8"));
  assert.equal(saved.entryRevision, undefined);
  assert.deepEqual(saved.sourceNodes, [{ kind: "image", relativePath: sourcePath, revision: source.revision }]);
  delete saved.sourceImages;
  await writeFile(journal, JSON.stringify(saved));
  const metadataPaths = [source, history].map(image => `.meta/images/${image.id}.json`);
  await writeFile(join(copy, metadataPaths[0]), JSON.stringify({ ...source, relativePath: destinationPath }));
  const originalRecords = await Promise.all(metadataPaths.map(path => readFile(join(copy, path), "utf8")));

  const reopened = await ForestStore.open(copy);
  assert.equal(await reopened.resolveNodePath(destinationPath), undefined);
  for (const [index, image] of [source, history].entries()) {
    assert.equal(await reopened.resolveNodePath(metadataPaths[index]), undefined);
    await assert.rejects(reopened.readImage(image.id), /move is still pending/);
    await assert.rejects(reopened.readResource(image.id), /move is still pending/);
  }
  const markdown = await reopened.createMarkdown("Unrelated.md", "Independent work.");
  assert.equal((await reopened.readResource(markdown.resourceId)).content, "Independent work.");
  assert.ok(!(await reopened.explorerSnapshot()).images.some(image => image.relativePath === destinationPath));
  const capture = randomUUID();
  await reopened.saveScreenshot(capture, bytes);
  assert.deepEqual(await reopened.readScreenshot(capture), bytes);
  const imageIndex = JSON.parse(await readFile(join(copy, ".meta", "images", "index.json"), "utf8"));
  assert.equal(imageIndex[destinationPath], undefined);
  assert.equal(imageIndex[`.meta/image-store/${capture}.png`]?.id, capture);
  assert.deepEqual(await Promise.all(metadataPaths.map(path => readFile(join(copy, path), "utf8"))), originalRecords);
  assert.deepEqual(JSON.parse(await readFile(journal, "utf8")), saved);
});

test.each([[false], [true]])("a withdrawn Markdown Document leaves intact siblings recoverable in a copied Forest (legacy journal: %s)", async legacy => {
  const { root, parent } = await temporary();
  await mkdir(join(root, "archive"));
  await writeFile(join(parent, "bystander.txt"), "Unrelated file.");
  await link(join(parent, "bystander.txt"), join(root, "readings", "bystander.txt"));
  const store = await ForestStore.open(root);
  const before = await store.snapshot();
  const source = before.forest.resources.find(file => file.kind === "markdown" && file.relativePath.startsWith("readings/"))!;
  const chat = before.chats.find(chat => chat.reference?.parent.id === source.resourceId && chat.reference.anchor)!;
  const anchor = chat.reference!.anchor!;
  assert.equal(anchor.kind, "markdown-text");
  const original = await store.readResource(source.resourceId);
  const withdrawn = await store.createMarkdown("readings/Withdrawn.md", "Withdrawn source.");
  await rename(join(root, withdrawn.relativePath), join(parent, "Withdrawn.md"));

  const move = ForestFiles.prototype.move;
  ForestFiles.prototype.move = async function (from, ...args) {
    if (this.root === root && from === "readings") throw new Error("Interrupted folder move");
    return move.call(this, from, ...args);
  };
  try {
    await assert.rejects(store.moveEntry("readings", "archive", "folder"), /Interrupted folder move/);
  } finally { ForestFiles.prototype.move = move; }
  if (legacy) {
    const journal = join(root, ".meta", "move-entry.pending.json");
    const saved = JSON.parse(await readFile(journal, "utf8"));
    delete saved.sourceNodes;
    delete saved.sourceImages;
    await writeFile(journal, JSON.stringify(saved));
  }

  const copy = join(parent, "Portable copy");
  await cp(root, copy, { recursive: true });
  const target = `archive/${source.relativePath}`;
  for (let attempt = 0; attempt < 2; attempt++) {
    const reopened = await ForestStore.open(copy);
    const { forest, availableResourceIds } = await reopened.explorerSnapshot();
    assert.deepEqual(forest.resources.filter(file => file.relativePath === target).map(file => file.resourceId), [source.resourceId]);
    assert.ok(availableResourceIds.includes(source.resourceId));
    assert.ok(!availableResourceIds.includes(withdrawn.resourceId));
    assert.equal((await reopened.readResource(source.resourceId)).content, original.content);
    assert.deepEqual((await reopened.readChat(chat.id)).reference, {
      ...chat.reference, anchor: { ...anchor, source: { ...anchor.source, relativePath: target } },
    });
  }
});

test.each([
  ["Markdown Document", "md", Buffer.from("Withdrawn source."), Buffer.from("Replacement source.")],
  ["PDF Document", "pdf", Buffer.from("%PDF-1.7\nWithdrawn source."), Buffer.from("%PDF-1.7\nReplacement source.")],
  ["Image", "png", Buffer.from("89504e470d0a1a0a01", "hex"), Buffer.from("89504e470d0a1a0a02", "hex")],
] as const)("a replacement for a withdrawn %s keeps a copied Forest move pending", async (_kind, extension, original, replacementBytes) => {
  const { root, parent } = await temporary(false);
  await mkdir(join(root, "readings"));
  await mkdir(join(root, "archive"));
  await writeFile(join(parent, "bystander.txt"), "Unrelated file.");
  await link(join(parent, "bystander.txt"), join(root, "readings", "bystander.txt"));
  const store = await ForestStore.open(root);
  const source = await store.createMarkdown("readings/Source.md", "Saved source.");
  const withdrawnPath = `readings/Withdrawn.${extension}`;
  await writeFile(join(root, withdrawnPath), original);
  await store.explorerSnapshot();
  const withdrawn = (await store.readManifest()).resources.find(file => file.relativePath === withdrawnPath)!;
  await rename(join(root, withdrawnPath), join(parent, `Withdrawn.${extension}`));
  await store.explorerSnapshot();

  const move = ForestFiles.prototype.move;
  ForestFiles.prototype.move = async function (from, ...args) {
    await move.call(this, from, ...args);
    if (this.root === root && from === "readings") throw new Error("Interrupted folder move");
  };
  try {
    await assert.rejects(store.moveEntry("readings", "archive", "folder"), /Interrupted folder move/);
  } finally { ForestFiles.prototype.move = move; }

  const copy = join(parent, "Portable copy");
  await cp(root, copy, { recursive: true });
  const replacement = join(copy, "archive", withdrawn.relativePath);
  await writeFile(replacement, replacementBytes);
  const reopened = await ForestStore.open(copy);
  await reopened.explorerSnapshot();
  const forest = await reopened.readManifest();
  assert.deepEqual(forest.resources.find(file => file.resourceId === source.resourceId), source);
  assert.deepEqual(forest.resources.find(file => file.resourceId === withdrawn.resourceId), withdrawn);
  await assert.rejects(reopened.readResource(withdrawn.resourceId), /move is still pending/);
  assert.deepEqual(await readFile(replacement), replacementBytes);

  await rename(replacement, join(parent, `Replacement.${extension}`));
  const recovered = await reopened.explorerSnapshot();
  assert.equal((await reopened.readResource(source.resourceId)).resource.relativePath, `archive/${source.relativePath}`);
  assert.ok(!recovered.availableResourceIds.includes(withdrawn.resourceId));
  assert.ok(!recovered.images.some(image => image.id === withdrawn.resourceId));
});

test("a copied Forest replays a second Image move after publication without reviving identical history", async () => {
  const { root, parent } = await temporary(false);
  await mkdir(join(root, "readings"));
  await mkdir(join(root, "archive", "readings"), { recursive: true });
  await mkdir(join(root, "second"));
  const store = await ForestStore.open(root);
  const sourcePath = "readings/Figure.png";
  const firstTarget = `archive/${sourcePath}`;
  const target = `second/${sourcePath}`;
  const bytes = Buffer.from("89504e470d0a1a0a01", "hex");
  await writeFile(join(root, sourcePath), bytes);
  await writeFile(join(root, firstTarget), bytes);
  const before = await store.explorerSnapshot();
  const source = before.images.find(image => image.relativePath === sourcePath)!;
  const previous = before.images.find(image => image.relativePath === firstTarget)!;
  await rename(join(root, "archive", "readings"), join(parent, "Withdrawn destination"));
  await store.moveEntry("readings", "archive", "folder");
  await writeFile(join(parent, "bystander.txt"), "Unrelated file.");
  await link(join(parent, "bystander.txt"), join(root, "archive", "readings", "bystander.txt"));

  const remove = ForestFiles.prototype.remove;
  ForestFiles.prototype.remove = function (name, ...args) {
    if (this.root === root && name === ".meta/move-entry.pending.json") return Promise.reject(new Error("Interrupted journal removal"));
    return remove.call(this, name, ...args);
  };
  try {
    await assert.rejects(store.moveEntry("archive/readings", "second", "folder"), /Interrupted journal removal/);
  } finally { ForestFiles.prototype.remove = remove; }
  assert.equal((await store.readResource(source.id)).resource.relativePath, target);

  const copy = join(parent, "Portable copy");
  await cp(root, copy, { recursive: true });
  for (let attempt = 0; attempt < 2; attempt++) {
    const reopened = await ForestStore.open(copy);
    const { images } = await reopened.explorerSnapshot();
    assert.equal(images.find(image => image.relativePath === target)?.id, source.id);
    assert.deepEqual((await reopened.readResource(source.id)).content, new Uint8Array(bytes));
    assert.equal((await reopened.readManifest()).resources.find(file => file.resourceId === previous.id)?.relativePath, firstTarget);
  }
});

test("a restored Image with indistinguishable withdrawn identities receives a new UUID", async () => {
  const { root, parent } = await temporary(false);
  const bytes = Buffer.from("89504e470d0a1a0a01", "hex");
  await mkdir(join(root, "archive"));
  await writeFile(join(root, "Figure.png"), bytes);
  await writeFile(join(root, "archive", "Figure.png"), bytes);
  const store = await ForestStore.open(root);
  const before = await store.explorerSnapshot();
  await rename(join(root, "archive", "Figure.png"), join(parent, "Previous.png"));
  await store.moveEntry("Figure.png", "archive", "file");
  await rename(join(root, "archive", "Figure.png"), join(parent, "Withdrawn.png"));
  assert.deepEqual((await store.explorerSnapshot()).images, []);
  await rename(join(parent, "Withdrawn.png"), join(root, "archive", "Figure.png"));
  assert.equal(await store.resolveNodePath("archive/Figure.png"), undefined);

  const { images: [restored] } = await store.explorerSnapshot();
  assert.ok(restored);
  assert.ok(before.images.every(image => image.id !== restored.id));
  assert.deepEqual(await store.resolveNodePath("archive/Figure.png"), { kind: "image", id: restored.id });
});

test("a copied Forest leaves an uncertain folder move pending until its placement can be verified", async () => {
  const { root, parent } = await temporary(false);
  await mkdir(join(root, "readings"));
  await mkdir(join(root, "archive"));
  await writeFile(join(parent, "bystander.txt"), "Unrelated file.");
  await link(join(parent, "bystander.txt"), join(root, "readings", "bystander.txt"));
  const store = await ForestStore.open(root);
  const source = await store.createMarkdown("readings/Source.md", "Saved source.");
  const noteId = parseUuid(randomUUID());
  await store.saveNote({ version: 1, id: noteId, title: "Observation", body: "Saved observation.",
    parent: { kind: "markdown", id: source.resourceId } });
  const note = await store.readNote(noteId);
  const png = Buffer.from("89504e470d0a1a0a", "hex");
  await writeFile(join(root, "readings", "Figure.png"), png);
  const image = (await store.explorerSnapshot()).images.find(entry => entry.relativePath === "readings/Figure.png")!;
  const independent = await store.createMarkdown("Independent.md", "Independent.");

  const move = ForestFiles.prototype.move;
  ForestFiles.prototype.move = async function (from, ...args) {
    if (this.root === root && from === "readings") throw new Error("Interrupted folder move");
    return move.call(this, from, ...args);
  };
  try {
    await assert.rejects(store.moveEntry("readings", "archive", "folder"), /Interrupted folder move/);
  } finally { ForestFiles.prototype.move = move; }

  const copy = join(parent, "Portable copy");
  await cp(root, copy, { recursive: true });
  const copiedSource = join(copy, "readings");
  const destination = join(copy, "archive", "readings");
  await cp(copiedSource, destination, { recursive: true });
  await writeFile(join(copy, note.relativePath!), "Replacement observation.");
  const reopened = await ForestStore.open(copy);
  const pending = await reopened.snapshot();
  assert.deepEqual(pending.forest.resources.find(file => file.resourceId === source.resourceId), source);
  assert.equal(pending.forest.resources.find(file => file.resourceId === noteId)?.relativePath, note.relativePath);
  assert.deepEqual(pending.notes, []);
  assert.deepEqual(pending.images, []);
  await assert.rejects(reopened.readNote(noteId), /move is still pending/);
  await assert.rejects(reopened.updateNote(noteId, "Observation", "Wrong copy."), /move is still pending/);
  await assert.rejects(reopened.readImage(image.id), /move is still pending/);
  await assert.rejects(reopened.readResource(image.id), /move is still pending/);
  await assert.rejects(reopened.planEntryDeletion(source.relativePath, "file"), /move is still pending/);
  await assert.rejects(reopened.planEntryDeletion("archive", "folder"), /move is still pending/);
  await assert.rejects(reopened.deleteEntry("archive", "folder", "stale preview"), /move is still pending/);
  const deletion = await reopened.planEntryDeletion(independent.relativePath, "file");
  await reopened.deleteEntry(independent.relativePath, "file", deletion.version);

  await rename(destination, join(parent, "Conflicting folder"));
  await writeFile(join(copiedSource, "Source.md"), "Replacement.");
  const replacementRevision = "sha256:" + createHash("sha256").update("Replacement.").digest("hex");
  assert.deepEqual((await reopened.explorerSnapshot()).forest.resources.find(file => file.resourceId === source.resourceId), source);
  await assert.rejects(reopened.readResource(source.resourceId), /move is still pending/);
  await assert.rejects(reopened.writeMarkdown(source.resourceId, replacementRevision, "Wrong copy."), /move is still pending/);
  assert.equal(await readFile(join(copiedSource, "Source.md"), "utf8"), "Replacement.");
  assert.equal(await readFile(join(copy, note.relativePath!), "utf8"), "Replacement observation.");

  await writeFile(join(copiedSource, "Source.md"), "Saved source.");
  await writeFile(join(copy, note.relativePath!), note.body);
  const recovered = await reopened.explorerSnapshot();
  assert.deepEqual(recovered.forest.resources.find(file => file.resourceId === source.resourceId), { ...source, relativePath: "archive/readings/Source.md" });
  assert.equal((await reopened.readResource(source.resourceId)).content, "Saved source.");
  assert.deepEqual(await reopened.readNote(noteId), { ...note, relativePath: `archive/${note.relativePath}` });
  assert.equal(recovered.images.find(entry => entry.id === image.id)?.relativePath, "archive/readings/Figure.png");
});

test("interrupted rename does not give a replacement destination the original Node identity", async () => {
  const { root } = await temporary(false);
  const store = await ForestStore.open(root);
  const text = "Saved source.";
  const source = await store.createMarkdown("Source.md", text);
  const move = ForestFiles.prototype.move;
  ForestFiles.prototype.move = async function (from, ...args) {
    await move.call(this, from, ...args);
    if (this.root === root && from === source.relativePath) throw new Error("Interrupted source rename");
  };
  try {
    await assert.rejects(store.renameFile(source.relativePath, "Destination.md"), /Interrupted source rename/);
  } finally { ForestFiles.prototype.move = move; }
  await rename(join(root, "Destination.md"), join(root, "Retained.md"));
  await writeFile(join(root, "Destination.md"), text);

  const reopened = await ForestStore.open(root);
  const { forest } = await reopened.explorerSnapshot();
  const replacement = forest.resources.find(file => file.relativePath === "Destination.md" && !file.deleted);
  assert.ok(replacement && replacement.resourceId !== source.resourceId);
  await assert.rejects(reopened.readResource(source.resourceId), /deleted/);
  assert.equal(await readFile(join(root, "Retained.md"), "utf8"), text);
  assert.equal(await readFile(join(root, "Destination.md"), "utf8"), text);
});

test("Explorer renames sources in place and deletion removes their research without linking a replacement", async () => {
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
  await store.renameFile(target, "renamed.md");
  assert.ok((await readdir(join(root, dirname(target)))).includes("renamed.md"));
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
  await assert.rejects(reopened.readChat(chat.id), { code: "ENOENT" });
  assert.equal((await reopened.readResource(replacement.resourceId)).content, "Newly created file.");
});

test("ordinary Explorer selections remain deletable when an unrelated Conversation is unreadable", async () => {
  const { root } = await temporary();
  const store = await ForestStore.open(root);
  const chat = (await store.snapshot()).chats[0];
  await writeFile(join(root, ".meta/conversation", `${chat.id}.json`), "broken");
  await writeFile(join(root, "ordinary.txt"), "one");
  const preview = await store.planEntryDeletion("ordinary.txt", "file");
  await store.deleteEntry("ordinary.txt", "file", preview.version);
  await assert.rejects(readFile(join(root, "ordinary.txt")), { code: "ENOENT" });
});

test("ordinary files and folders can be deleted together with an unreadable Conversation", async () => {
  const { root } = await temporary();
  const store = await ForestStore.open(root);
  const chat = (await store.snapshot()).chats[0];
  await writeFile(join(root, ".meta/conversation", `${chat.id}.json`), "broken");
  await mkdir(join(root, "ordinary-folder"));
  await writeFile(join(root, "ordinary-folder", "inside.txt"), "inside");
  await writeFile(join(root, "ordinary.txt"), "outside");
  const selection = [{ path: "ordinary-folder", kind: "folder" as const }, { path: "ordinary.txt", kind: "file" as const }];
  const preview = await store.planSelectedDeletion(selection);
  await store.deleteSelected(selection, preview.version);
  await assert.rejects(readFile(join(root, "ordinary-folder", "inside.txt")), { code: "ENOENT" });
  await assert.rejects(readFile(join(root, "ordinary.txt")), { code: "ENOENT" });
});

test("empty unrelated folders can be deleted with unreadable Image metadata", async () => {
  const { root } = await temporary(false);
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aY1sAAAAASUVORK5CYII=", "base64");
  await writeFile(join(root, "Chart.png"), png);
  const store = await ForestStore.open(root);
  const image = (await store.explorerSnapshot()).images.find(item => item.relativePath === "Chart.png")!;
  await writeFile(join(root, ".meta/images", image.id + ".json"), "broken");
  await mkdir(join(root, "empty"));
  const preview = await store.planEntryDeletion("empty", "folder");
  await store.deleteEntry("empty", "folder", preview.version);
  await assert.rejects(readdir(join(root, "empty")), { code: "ENOENT" });
  assert.deepEqual(await readFile(join(root, "Chart.png")), png);
});

test("empty folder selections reject changes and uncertain contents with unreadable Image metadata", async () => {
  const { root } = await temporary(false);
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aY1sAAAAASUVORK5CYII=", "base64");
  await writeFile(join(root, "Chart.png"), png);
  const store = await ForestStore.open(root);
  const image = (await store.explorerSnapshot()).images.find(item => item.relativePath === "Chart.png")!;
  await writeFile(join(root, ".meta/images", image.id + ".json"), "broken");
  await mkdir(join(root, "first"));
  await mkdir(join(root, "second"));
  const selection = [{ path: "first", kind: "folder" as const }, { path: "second", kind: "folder" as const }];
  const preview = await store.planSelectedDeletion(selection);
  await writeFile(join(root, "second", "new.txt"), "new data");
  await assert.rejects(store.deleteSelected(selection, preview.version));
  assert.equal(await readFile(join(root, "second", "new.txt"), "utf8"), "new data");
  await rm(join(root, "second", "new.txt"));
  await symlink(join(root, "Chart.png"), join(root, "second", "link"));
  await assert.rejects(store.planSelectedDeletion(selection));
  assert.deepEqual(await readFile(join(root, "second", "link")), png);
  await rm(join(root, "second", "link"));
  const confirmed = await store.planSelectedDeletion(selection);
  await store.deleteSelected(selection, confirmed.version);
  await assert.rejects(readdir(join(root, "first")), { code: "ENOENT" });
  await assert.rejects(readdir(join(root, "second")), { code: "ENOENT" });
});

test("an empty folder containing a missing registered Forest Node remains blocked with unreadable Image metadata", async () => {
  const { root } = await temporary(false);
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aY1sAAAAASUVORK5CYII=", "base64");
  await writeFile(join(root, "Chart.png"), png);
  const store = await ForestStore.open(root);
  const image = (await store.explorerSnapshot()).images.find(item => item.relativePath === "Chart.png")!;
  await mkdir(join(root, "folder"));
  await store.createMarkdown("folder/source.md", "source");
  await rm(join(root, "folder/source.md"));
  await writeFile(join(root, ".meta/images", image.id + ".json"), "broken");
  await assert.rejects(store.planEntryDeletion("folder", "folder"), /unreadable/i);
  assert.deepEqual(await readdir(join(root, "folder")), []);
});

test("new bytes in a staged empty folder survive deletion with unreadable Image metadata", async () => {
  const { root } = await temporary(false);
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aY1sAAAAASUVORK5CYII=", "base64");
  await writeFile(join(root, "Chart.png"), png);
  const store = await ForestStore.open(root);
  const image = (await store.explorerSnapshot()).images.find(item => item.relativePath === "Chart.png")!;
  await writeFile(join(root, ".meta/images", image.id + ".json"), "broken");
  await mkdir(join(root, "empty"));
  const preview = await store.planEntryDeletion("empty", "folder");
  const move = ForestFiles.prototype.move;
  ForestFiles.prototype.move = async function (from, to, ...args) {
    await move.call(this, from, to, ...args);
    if (this.root === root && from === "empty") await writeFile(join(root, to, "new.txt"), "new data");
  };
  try { await store.deleteEntry("empty", "folder", preview.version); }
  finally { ForestFiles.prototype.move = move; }
  const names = await readdir(root);
  const recovered = names.find(name => name.startsWith("empty") && name !== "empty");
  assert.ok(recovered);
  assert.equal(await readFile(join(root, recovered, "new.txt"), "utf8"), "new data");
  assert.deepEqual(await readFile(join(root, "Chart.png")), png);
});

test("unreadable Image metadata blocks uncertain ordinary and mixed selections", async () => {
  const { root } = await temporary();
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aY1sAAAAASUVORK5CYII=", "base64");
  await writeFile(join(root, "Chart.png"), png);
  const store = await ForestStore.open(root);
  const image = (await store.explorerSnapshot()).images.find(item => item.relativePath === "Chart.png")!;
  const metadata = join(root, ".meta/images", image.id + ".json");
  await writeFile(metadata, "broken");
  await mkdir(join(root, "ordinary-folder"));
  await writeFile(join(root, "ordinary-folder", "inside.txt"), "inside");
  await writeFile(join(root, "ordinary.txt"), "outside");
  const selection = [{ path: "ordinary-folder", kind: "folder" as const }, { path: "ordinary.txt", kind: "file" as const }];
  const diagnostic = new RegExp(`unreadable.*${image.id}\\.json`, "i");
  await assert.rejects(store.planEntryDeletion("ordinary.txt", "file"), diagnostic);
  await assert.rejects(store.deleteEntry("ordinary.txt", "file", "stale"), diagnostic);
  await assert.rejects(store.planSelectedDeletion(selection), diagnostic);
  await assert.rejects(store.deleteSelected(selection, "stale"), diagnostic);
  assert.equal(await readFile(join(root, "ordinary-folder", "inside.txt"), "utf8"), "inside");
  assert.equal(await readFile(join(root, "ordinary.txt"), "utf8"), "outside");
  assert.deepEqual(await readFile(join(root, "Chart.png")), png);
  assert.equal(await readFile(metadata, "utf8"), "broken");
});

test("an externally renamed and edited Image cannot be deleted when its metadata is unreadable", async () => {
  const { root } = await temporary();
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aY1sAAAAASUVORK5CYII=", "base64");
  await writeFile(join(root, "Chart.png"), png);
  const store = await ForestStore.open(root);
  const image = (await store.explorerSnapshot()).images.find(item => item.relativePath === "Chart.png")!;
  await rename(join(root, "Chart.png"), join(root, "renamed.txt"));
  await writeFile(join(root, "renamed.txt"), "edited image bytes");
  await writeFile(join(root, ".meta/images", image.id + ".json"), "broken");
  await assert.rejects(store.planEntryDeletion("renamed.txt", "file"), /unreadable/i);
  await assert.rejects(store.deleteEntry("renamed.txt", "file", "stale"), /unreadable/i);
  assert.equal(await readFile(join(root, "renamed.txt"), "utf8"), "edited image bytes");
});

test("a mixed selection cannot delete a Forest Node with an unreadable Image", async () => {
  const { root } = await temporary();
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aY1sAAAAASUVORK5CYII=", "base64");
  await writeFile(join(root, "Chart.png"), png);
  const store = await ForestStore.open(root);
  const image = (await store.explorerSnapshot()).images.find(item => item.relativePath === "Chart.png")!;
  const source = await store.createMarkdown("Selected.md", "Research source");
  await writeFile(join(root, ".meta/images", image.id + ".json"), "broken");
  await writeFile(join(root, "ordinary.txt"), "ordinary");
  for (const path of [source.relativePath, "Chart.png"]) {
    const selection = [{ path, kind: "file" as const }, { path: "ordinary.txt", kind: "file" as const }];
    await assert.rejects(store.planSelectedDeletion(selection), /unreadable research/);
    await assert.rejects(store.deleteSelected(selection, "stale"), /unreadable research/);
  }
  assert.equal(await readFile(join(root, "Selected.md"), "utf8"), "Research source");
  assert.deepEqual(await readFile(join(root, "Chart.png")), png);
  assert.equal(await readFile(join(root, "ordinary.txt"), "utf8"), "ordinary");
});

test("a mixed selection with a Forest Node requires readable research", async () => {
  const { root } = await temporary();
  const store = await ForestStore.open(root);
  const source = await store.createMarkdown("Selected.md", "Research source");
  const chat = (await store.snapshot()).chats[0];
  await writeFile(join(root, ".meta/conversation", `${chat.id}.json`), "broken");
  await writeFile(join(root, "ordinary.txt"), "ordinary");
  const selection = [{ path: source.relativePath, kind: "file" as const }, { path: "ordinary.txt", kind: "file" as const }];
  await assert.rejects(store.planSelectedDeletion(selection), /unreadable research/);
  await assert.rejects(store.deleteSelected(selection, "stale"), /unreadable research/);
  assert.equal(await readFile(join(root, "Selected.md"), "utf8"), "Research source");
  assert.equal(await readFile(join(root, "ordinary.txt"), "utf8"), "ordinary");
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

test.each(["markdown", "pdf", "image", "chat", "managed image"] as const)(
  "deleting a node of kind %s cascades through direct children of every kind", async kind => {
    const { root } = await temporary(false);
    const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jIU0AAAAASUVORK5CYII=", "base64");
    await writeFile(join(root, "Figure.png"), png);
    await cp(join(windowsFixtures, "forest/papers/two-columns.pdf"), join(root, "Paper.pdf"));
    const store = await ForestStore.open(root);
    const markdown = await store.createMarkdown("Source.md", "Source.");
    const before = await store.snapshot();
    const pdf = before.forest.resources.find(file => file.kind === "pdf")!;
    const [image] = before.images;
    const managedId = parseUuid(randomUUID());
    await store.saveScreenshot(managedId, png);
    const chatId = parseUuid(randomUUID());
    const markdownRef = { kind: "markdown", id: markdown.resourceId } as const;
    const pdfRef = { kind: "pdf", id: pdf.resourceId } as const;
    const imageRef = { kind: "image", id: image.id } as const;
    const chatRef = { kind: "chat", id: chatId } as const;
    const managedRef = { kind: "image", id: managedId } as const;
    async function attach(node: typeof pdfRef | typeof imageRef | typeof markdownRef,
      parent: typeof markdownRef | typeof pdfRef | typeof chatRef | typeof managedRef) {
      const change = { node, parent };
      await store.confirmParentChange(change, (await store.previewParentChange(change)).version);
    }
    await attach(pdfRef, markdownRef);
    await attach(imageRef, pdfRef);
    await store.saveChat({ version: 1, id: chatId, treeId: parseUuid(randomUUID()), turns: [], reference: { parent: imageRef } });
    const note = await store.createMarkdownBranch({ parent: chatRef, title: "Observation", body: "Observation." });
    assert.equal(note.status, "saved");
    if (note.status !== "saved") throw new Error("Expected a saved note");
    const noteRecord = await store.readNote(note.id);
    await attach(managedRef, { kind: "markdown", id: parseUuid(note.id) });
    const leaf = await store.createMarkdown("Leaf.md", "Leaf.");
    await attach({ kind: "markdown", id: leaf.resourceId }, managedRef);
    const survivor = await store.createMarkdown("Independent.md", "Independent.");

    const path = kind === "markdown" ? markdown.relativePath : kind === "pdf" ? pdf.relativePath : "Figure.png";
    if (kind === "chat" || kind === "managed image") {
      const target = kind === "chat" ? { kind: "conversation", id: chatId } as const : managedRef;
      const plan = await store.planDeletion(target);
      assert.ok(plan.files.some(file => file.id === leaf.resourceId));
      await store.confirmDeletion(target, plan);
    } else {
      const plan = await store.planEntryDeletion(path, "file");
      assert.deepEqual(plan.research?.chats, [chatId]);
      assert.ok(plan.research?.files.some(file => file.id === leaf.resourceId));
      await writeFile(join(root, leaf.relativePath), "Edited after preview.");
      await assert.rejects(store.deleteEntry(path, "file", plan.version), /linked research changed/);
      await store.deleteEntry(path, "file", (await store.planEntryDeletion(path, "file")).version);
    }
    const reopened = await ForestStore.open(root);
    const snapshot = await reopened.snapshot();
    const deletedFrom = ["markdown", "pdf", "image", "chat", "managed image"].indexOf(kind);
    for (const [index, node] of [markdownRef, pdfRef, imageRef, chatRef, managedRef].entries()) {
      if (node.kind === "chat") assert.equal(snapshot.chats.some(chat => chat.id === node.id), index < deletedFrom);
      else if (index < deletedFrom) await reopened.readResource(node.id);
      else await assert.rejects(reopened.readResource(node.id));
    }
    if (kind !== "managed image") await assert.rejects(readFile(join(root, noteRecord.relativePath!)), { code: "ENOENT" });
    else assert.equal((await reopened.readNote(note.id)).body, "Observation.");
    await assert.rejects(readFile(join(root, leaf.relativePath)), { code: "ENOENT" });
    await assert.rejects(reopened.readScreenshot(managedId), { code: "ENOENT" });
    assert.equal((await reopened.readResource(survivor.resourceId)).content, "Independent.");
  });

test("deleting a Parent removes unchanged uncovered descendants without recovered copies", async () => {
  const { root } = await temporary(false);
  const store = await ForestStore.open(root);
  const parent = await store.createMarkdown("Parent.md", "Parent.");
  const child = await store.createMarkdown("Child.md", "Child.");
  const id = parseUuid(randomUUID());
  await store.saveScreenshot(id, Buffer.from("89504e470d0a1a0a6f726967696e616c", "hex"));
  for (const node of [{ kind: "markdown", id: child.resourceId }, { kind: "image", id }] as const) {
    const change = { node, parent: { kind: "markdown", id: parent.resourceId } } as const;
    await store.confirmParentChange(change, (await store.previewParentChange(change)).version);
  }
  await store.deleteEntry(parent.relativePath, "file", (await store.planEntryDeletion(parent.relativePath, "file")).version);
  const reopened = await ForestStore.open(root);
  await assert.rejects(reopened.readResource(child.resourceId), /deleted/);
  await assert.rejects(reopened.readScreenshot(id));
  await assert.rejects(readFile(join(root, child.relativePath)), { code: "ENOENT" });
  assert.ok(!(await readdir(root)).some(name => name.startsWith("Recovered ")));
});

test("a selection deletes shared branches once and resumes after interruption", async () => {
  const { root } = await temporary(false);
  await mkdir(join(root, "folder"));
  const store = await ForestStore.open(root);
  const parent = await store.createMarkdown("Parent.md", "Parent.");
  const child = await store.createMarkdown("folder/Child.md", "Child.");
  const leaf = await store.createMarkdown("Leaf.md", "Leaf.");
  for (const [node, source] of [[child, parent], [leaf, child]]) {
    const change = {
      node: { kind: "markdown", id: node.resourceId }, parent: { kind: "markdown", id: source.resourceId },
    } as const;
    await store.confirmParentChange(change, (await store.previewParentChange(change)).version);
  }
  const selection = [{ path: parent.relativePath, kind: "file" }, { path: "folder", kind: "folder" }] as const;
  const plan = await store.planSelectedDeletion([...selection]);
  assert.deepEqual(plan.research?.files.map(file => file.id), [leaf.resourceId]);
  await writeFile(join(root, leaf.relativePath), "Edited after preview.");
  await assert.rejects(store.deleteSelected([...selection], plan.version), /linked research changed/);

  const reviewed = await store.planSelectedDeletion([...selection]);
  const move = ForestFiles.prototype.move;
  ForestFiles.prototype.move = async function (...args) {
    await move.call(this, ...args);
    if (this.root === root && args[0] === parent.relativePath) {
      await writeFile(join(root, child.relativePath), "Edited during staging.");
    }
  };
  try {
    await assert.rejects(store.deleteSelected([...selection], reviewed.version), /selection changed/);
  } finally { ForestFiles.prototype.move = move; }
  assert.equal(await readFile(join(root, parent.relativePath), "utf8"), "Parent.");
  assert.equal(await readFile(join(root, child.relativePath), "utf8"), "Edited during staging.");

  const confirmed = await store.planSelectedDeletion([...selection]);

  const interruptRemove = ForestFiles.prototype.remove;
  ForestFiles.prototype.remove = async function (path, ...args) {
    if (this.root === root && path === leaf.relativePath) throw new Error("Interrupted branch removal");
    return interruptRemove.call(this, path, ...args);
  };
  try {
    await assert.rejects(store.deleteSelected([...selection], confirmed.version), /Interrupted branch removal/);
  } finally { ForestFiles.prototype.remove = interruptRemove; }
  await rename(join(root, leaf.relativePath), join(root, "Replacement source.txt"));
  await writeFile(join(root, leaf.relativePath), "Replacement leaf.");

  const reopened = await ForestStore.open(root);
  for (const node of [parent, child, leaf]) await assert.rejects(reopened.readResource(node.resourceId), /deleted/);
  await assert.rejects(readdir(join(root, "folder")), { code: "ENOENT" });
  assert.equal(await readFile(join(root, leaf.relativePath), "utf8"), "Replacement leaf.");
});

test("recovery preserves an in-place descendant edit and completes the approved cascade", async () => {
  const { root } = await temporary(false);
  const store = await ForestStore.open(root);
  const parent = await store.createMarkdown("Parent.md", "Parent.");
  const child = await store.createMarkdown("Child.md", "Child.");
  const change = { node: { kind: "markdown", id: child.resourceId },
    parent: { kind: "markdown", id: parent.resourceId } } as const;
  await store.confirmParentChange(change, (await store.previewParentChange(change)).version);
  const plan = await store.planEntryDeletion(parent.relativePath, "file");
  const interruptRemove = ForestFiles.prototype.remove;
  ForestFiles.prototype.remove = async function (path, ...args) {
    if (this.root === root && path === child.relativePath) throw new Error("Interrupted descendant removal");
    return interruptRemove.call(this, path, ...args);
  };
  try {
    await assert.rejects(store.deleteEntry(parent.relativePath, "file", plan.version), /Interrupted descendant removal/);
  } finally { ForestFiles.prototype.remove = interruptRemove; }
  await writeFile(join(root, child.relativePath), "Newer descendant contents.");

  const reopened = await ForestStore.open(root);
  await assert.rejects(reopened.readResource(parent.resourceId), /deleted/);
  await assert.rejects(reopened.readResource(child.resourceId), /deleted/);
  assert.equal(await readFile(join(root, child.relativePath), "utf8"), "Newer descendant contents.");
  const snapshot = await reopened.explorerSnapshot();
  const preserved = snapshot.forest.resources.find(file => file.relativePath === child.relativePath && !file.deleted);
  assert.ok(preserved && preserved.resourceId !== child.resourceId);
  assert.equal(preserved.parent, undefined);
  await reopened.createMarkdown("Another.md", "Still usable.");
  await ForestStore.open(root);
});

test.each([
  { replaced: false, bytes: Buffer.from("89504e470d0a1a0a6e6577", "hex"), extension: ".png", mediaType: "image/png" },
  { replaced: true, bytes: Buffer.from("ffd8ff6e6577", "hex"), extension: ".jpg", mediaType: "image/jpeg" },
  { replaced: false, bytes: Buffer.from("GIF89anew"), extension: ".gif", mediaType: "image/gif" },
  { replaced: true, bytes: Buffer.from("RIFF0000WEBPnew"), extension: ".webp", mediaType: "image/webp" },
  { replaced: false, bytes: Buffer.from("unknown replacement bytes"), extension: ".bin", mediaType: undefined },
])("recovery preserves changed managed Image bytes as $extension", async ({ replaced, bytes: edited, extension, mediaType }) => {
  const { root } = await temporary(false);
  const store = await ForestStore.open(root);
  const parent = await store.createMarkdown("Parent.md", "Parent.");
  const id = parseUuid(randomUUID());
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jIU0AAAAASUVORK5CYII=", "base64");
  await store.saveScreenshot(id, png);
  const change = { node: { kind: "image", id }, parent: { kind: "markdown", id: parent.resourceId } } as const;
  await store.confirmParentChange(change, (await store.previewParentChange(change)).version);
  const plan = await store.planEntryDeletion(parent.relativePath, "file");
  const imagePath = managedImagePath(id);
  const interruptRemove = ForestFiles.prototype.remove;
  ForestFiles.prototype.remove = async function (path, ...args) {
    if (this.root === root && path === imagePath) throw new Error("Interrupted Image removal");
    return interruptRemove.call(this, path, ...args);
  };
  try { await assert.rejects(store.deleteEntry(parent.relativePath, "file", plan.version), /Interrupted Image removal/); }
  finally { ForestFiles.prototype.remove = interruptRemove; }
  if (replaced) await rename(join(root, imagePath), join(root, "original-image.png"));
  await writeFile(join(root, imagePath), edited);
  const reopened = await ForestStore.open(root);
  await assert.rejects(reopened.readResource(parent.resourceId), /deleted/);
  await assert.rejects(reopened.readScreenshot(id));
  const recovered = (await readdir(root)).find(name => name.startsWith("Recovered image-") && name.endsWith(extension));
  assert.ok(recovered);
  assert.deepEqual(await readFile(join(root, recovered)), edited);
  const snapshot = await reopened.explorerSnapshot();
  const image = snapshot.images.find(item => item.relativePath === recovered);
  if (mediaType) {
    assert.ok(image);
    assert.deepEqual(await reopened.readImage(image.id), { bytes: new Uint8Array(edited), mediaType });
  } else assert.equal(image, undefined);
  await reopened.createMarkdown("Another.md", "Still usable.");
});

test.each([false, true])("recovery preserves managed Image edits made while publishing the replacement (interrupted: %s)", async interrupted => {
  const { root } = await temporary(false);
  const store = await ForestStore.open(root);
  const parent = await store.createMarkdown("Parent.md", "Parent.");
  const id = parseUuid(randomUUID());
  const original = Buffer.from("89504e470d0a1a0a6f726967696e616c", "hex");
  const first = Buffer.from("89504e470d0a1a0a6669727374", "hex");
  const latest = Buffer.from("ffd8ff6c6174657374", "hex");
  await store.saveScreenshot(id, original);
  const change = { node: { kind: "image", id }, parent: { kind: "markdown", id: parent.resourceId } } as const;
  await store.confirmParentChange(change, (await store.previewParentChange(change)).version);
  const plan = await store.planEntryDeletion(parent.relativePath, "file");
  const path = managedImagePath(id);
  const interruptRemove = ForestFiles.prototype.remove;
  ForestFiles.prototype.remove = async function (name, ...args) {
    if (this.root === root && name === path) throw new Error("Interrupted Image removal");
    return interruptRemove.call(this, name, ...args);
  };
  try { await assert.rejects(store.deleteEntry(parent.relativePath, "file", plan.version), /Interrupted Image removal/); }
  finally { ForestFiles.prototype.remove = interruptRemove; }
  await writeFile(join(root, path), first);
  const write = ForestFiles.prototype.write;
  const move = ForestFiles.prototype.move;
  let edited = false;
  ForestFiles.prototype.write = async function (name, data, options) {
    const result = await write.call(this, name, data, options);
    if (this.root === root && name.startsWith("Recovered image-")) {
      edited = true;
      await writeFile(join(root, path), latest);
    }
    return result;
  };
  ForestFiles.prototype.move = async function (from, to, ...args) {
    if (this.root === root && from === path) {
      edited = true;
      await writeFile(join(root, path), latest);
    }
    const result = await move.call(this, from, to, ...args);
    if (this.root === root && from === path && interrupted) throw new Error("Interrupted after Image recovery");
    return result;
  };
  let reopened;
  try {
    if (interrupted) await assert.rejects(ForestStore.open(root), /Interrupted after Image recovery/);
    else reopened = await ForestStore.open(root);
  }
  finally { ForestFiles.prototype.write = write; ForestFiles.prototype.move = move; }
  assert.ok(edited);
  reopened ??= await ForestStore.open(root);
  const snapshot = await reopened.explorerSnapshot();
  const recovered = snapshot.images.find(item => item.relativePath.startsWith("Recovered image-"));
  assert.ok(recovered);
  assert.deepEqual(await reopened.readImage(recovered.id), { bytes: new Uint8Array(latest), mediaType: "image/jpeg" });
  await ForestStore.open(root);
});

test.each([false, true])("interrupted deletion keeps a branch consistent when staging is verified: %s", async verified => {
  const { root } = await temporary(false);
  const store = await ForestStore.open(root);
  const text = "Saved source.";
  const source = await store.createMarkdown("Source.md", text);
  const child = await store.createMarkdown("Child.md", "Child.");
  const leaf = await store.createMarkdown("Leaf.md", "Leaf.");
  for (const [node, parent] of [[child, source], [leaf, child]]) {
    const change = { node: { kind: "markdown", id: node.resourceId }, parent: { kind: "markdown", id: parent.resourceId } } as const;
    await store.confirmParentChange(change, (await store.previewParentChange(change)).version);
  }
  const { version } = await store.planEntryDeletion(source.relativePath, "file");
  const move = ForestFiles.prototype.move;
  let staged: string | undefined;
  ForestFiles.prototype.move = async function (from, to, ...args) {
    await move.call(this, from, to, ...args);
    if (this.root === root && from === source.relativePath) {
      staged = to;
      throw new Error("Interrupted staged deletion");
    }
  };
  try {
    await assert.rejects(store.deleteEntry(source.relativePath, "file", version), /Interrupted staged deletion/);
  } finally { ForestFiles.prototype.move = move; }
  assert.ok(staged);
  if (!verified) {
    await rename(join(root, staged), join(root, "Retained.md"));
    await writeFile(join(root, staged), "Unrelated staged entry.");
  }
  await writeFile(join(root, source.relativePath), text);

  const reopened = await ForestStore.open(root);
  const { forest } = await reopened.explorerSnapshot();
  const replacement = forest.resources.find(file => file.relativePath === source.relativePath && !file.deleted);
  assert.ok(replacement);
  if (verified) {
    assert.notEqual(replacement.resourceId, source.resourceId);
    for (const node of [source, child, leaf]) await assert.rejects(reopened.readResource(node.resourceId), /deleted/);
  } else {
    const recovered = forest.resources.find(item => item.relativePath.startsWith("Source (recovered ") && !item.deleted);
    assert.ok(recovered);
    assert.equal(await readFile(join(root, recovered.relativePath), "utf8"), "Unrelated staged entry.");
    assert.equal(await readFile(join(root, "Retained.md"), "utf8"), text);
    for (const node of [child, leaf]) {
      await reopened.readResource(node.resourceId);
      assert.ok(forest.resources.find(file => file.resourceId === node.resourceId)?.parent);
    }
    const parentRecord = forest.resources.find(file => file.resourceId === source.resourceId);
    assert.ok(parentRecord && !parentRecord.deleted);
  }
  await reopened.createMarkdown("Continue.md", "Continue.");
  await assert.rejects(readFile(join(root, ".meta", "delete-selection.pending.json")), { code: "ENOENT" });
});

test.each([false, true])("removal recovery preserves an unstarted branch when staging is replaced: %s", async replaced => {
  const { root } = await temporary(false);
  const store = await ForestStore.open(root);
  const parent = await store.createMarkdown("Parent.md", "Parent.");
  const child = await store.createMarkdown("Child.md", "Child.");
  const leaf = await store.createMarkdown("Leaf.md", "Leaf.");
  for (const [node, source] of [[child, parent], [leaf, child]]) {
    const change = { node: { kind: "markdown", id: node.resourceId }, parent: { kind: "markdown", id: source.resourceId } } as const;
    await store.confirmParentChange(change, (await store.previewParentChange(change)).version);
  }
  const plan = await store.planEntryDeletion(parent.relativePath, "file");
  const move = ForestFiles.prototype.move;
  let staged = "";
  ForestFiles.prototype.move = async function (from, to, ...args) {
    await move.call(this, from, to, ...args);
    if (this.root === root && from === parent.relativePath) { staged = to; throw new Error("Interrupted staging"); }
  };
  try { await assert.rejects(store.deleteEntry(parent.relativePath, "file", plan.version), /Interrupted staging/); }
  finally { ForestFiles.prototype.move = move; }
  const journalPath = join(root, ".meta", "delete-selection.pending.json");
  const journal = JSON.parse(await readFile(journalPath, "utf8"));
  journal.phase = "remove";
  await writeFile(journalPath, JSON.stringify(journal));
  await rename(join(root, staged), join(root, "Retained.md"));
  if (replaced) await writeFile(join(root, staged), "Unrelated staged bytes.");
  await writeFile(join(root, parent.relativePath), "Replacement.");
  if (replaced) {
    ForestFiles.prototype.move = async function (from, to, ...args) {
      await move.call(this, from, to, ...args);
      if (this.root === root && from === staged) throw new Error("Interrupted replacement recovery");
    };
    try { await assert.rejects(ForestStore.open(root), /Interrupted replacement recovery/); }
    finally { ForestFiles.prototype.move = move; }
  }
  const reopened = await ForestStore.open(root);
  for (const node of [parent, child, leaf]) await reopened.readResource(node.resourceId);
  const { forest } = await reopened.explorerSnapshot();
  for (const node of [child, leaf]) assert.ok(forest.resources.find(item => item.resourceId === node.resourceId)?.parent);
  assert.equal(await readFile(join(root, parent.relativePath), "utf8"), "Replacement.");
  assert.equal(await readFile(join(root, "Retained.md"), "utf8"), "Parent.");
  if (replaced) {
    const recovered = forest.resources.find(item => item.relativePath.startsWith("Parent (recovered ") && !item.deleted);
    assert.ok(recovered);
    assert.equal(await readFile(join(root, recovered.relativePath), "utf8"), "Unrelated staged bytes.");
    await assert.rejects(readFile(join(root, staged)), { code: "ENOENT" });
    const reopenedAgain = await ForestStore.open(root);
    assert.equal(await readFile(join(root, recovered.relativePath), "utf8"), "Unrelated staged bytes.");
    await reopenedAgain.readResource(parent.resourceId);
  }
  await reopened.createMarkdown("Continue.md", "Continue.");
  await ForestStore.open(root);
});

test.each([false, true])("removal recovery completes a started branch when staging is replaced: %s", async replaced => {
  const { root } = await temporary(false);
  const store = await ForestStore.open(root);
  const parent = await store.createMarkdown("Parent.md", "Parent.");
  const child = await store.createMarkdown("Child.md", "Child.");
  const leaf = await store.createMarkdown("Leaf.md", "Leaf.");
  for (const [node, source] of [[child, parent], [leaf, child]]) {
    const change = { node: { kind: "markdown", id: node.resourceId }, parent: { kind: "markdown", id: source.resourceId } } as const;
    await store.confirmParentChange(change, (await store.previewParentChange(change)).version);
  }
  const plan = await store.planEntryDeletion(parent.relativePath, "file");
  const move = ForestFiles.prototype.move;
  let staged = "";
  ForestFiles.prototype.move = async function (from, to, ...args) {
    await move.call(this, from, to, ...args);
    if (this.root === root && from === parent.relativePath) { staged = to; throw new Error("Interrupted staging"); }
  };
  try { await assert.rejects(store.deleteEntry(parent.relativePath, "file", plan.version), /Interrupted staging/); }
  finally { ForestFiles.prototype.move = move; }
  const journalPath = join(root, ".meta", "delete-selection.pending.json");
  const journal = JSON.parse(await readFile(journalPath, "utf8"));
  journal.phase = "remove";
  await writeFile(journalPath, JSON.stringify(journal));
  await rename(join(root, staged), join(root, "Retained.md"));
  if (replaced) await writeFile(join(root, staged), "Unrelated staged bytes.");
  await writeFile(join(root, parent.relativePath), "Replacement.");
  const metadataPath = join(root, ".meta", "markdown", parent.resourceId + ".json");
  const metadata = JSON.parse(await readFile(metadataPath, "utf8"));
  await writeFile(metadataPath, JSON.stringify({ ...metadata, deleted: true }));
  if (replaced) {
    ForestFiles.prototype.move = async function (from, to, ...args) {
      await move.call(this, from, to, ...args);
      if (this.root === root && from === staged) throw new Error("Interrupted replacement recovery");
    };
    try { await assert.rejects(ForestStore.open(root), /Interrupted replacement recovery/); }
    finally { ForestFiles.prototype.move = move; }
  }
  const reopened = await ForestStore.open(root);
  for (const node of [parent, child, leaf]) await assert.rejects(reopened.readResource(node.resourceId), /deleted/);
  assert.equal(await readFile(join(root, parent.relativePath), "utf8"), "Replacement.");
  assert.equal(await readFile(join(root, "Retained.md"), "utf8"), "Parent.");
  if (replaced) {
    const { forest } = await reopened.explorerSnapshot();
    const recovered = forest.resources.find(item => item.relativePath.startsWith("Parent (recovered ") && !item.deleted);
    assert.ok(recovered);
    assert.equal(await readFile(join(root, recovered.relativePath), "utf8"), "Unrelated staged bytes.");
    await assert.rejects(readFile(join(root, staged)), { code: "ENOENT" });
    await ForestStore.open(root);
    assert.equal(await readFile(join(root, recovered.relativePath), "utf8"), "Unrelated staged bytes.");
  }
  await reopened.createMarkdown("Continue.md", "Continue.");
  await ForestStore.open(root);
});

test("a deleted managed Image is excluded from a later Parent deletion preview", async () => {
  const { root } = await temporary(false);
  const store = await ForestStore.open(root);
  const parent = await store.createMarkdown("Parent.md", "Parent.");
  const id = parseUuid(randomUUID());
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jIU0AAAAASUVORK5CYII=", "base64");
  await store.saveScreenshot(id, png);
  const change = { node: { kind: "image", id }, parent: { kind: "markdown", id: parent.resourceId } } as const;
  await store.confirmParentChange(change, (await store.previewParentChange(change)).version);
  const target = { kind: "image", id } as const;
  await store.confirmDeletion(target, await store.planDeletion(target));
  assert.equal(JSON.parse(await readFile(join(root, ".meta/images", id + ".json"), "utf8")).deleted, true);
  const reopened = await ForestStore.open(root);
  const preview = await reopened.planEntryDeletion(parent.relativePath, "file");
  assert.equal(preview.research?.files.some(file => file.id === id) ?? false, false);
  await reopened.deleteEntry(parent.relativePath, "file", preview.version);
});

test.each([false, true])("recovery completes a managed Image cascade after staging disappears (before bytes removed: %s)", async beforeBytes => {
  const { root } = await temporary(false);
  const store = await ForestStore.open(root);
  const parent = await store.createMarkdown("Parent.md", "Parent.");
  const id = parseUuid(randomUUID());
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jIU0AAAAASUVORK5CYII=", "base64");
  await store.saveScreenshot(id, png);
  const leaf = await store.createMarkdown("Leaf.md", "Leaf.");
  for (const change of [
    { node: { kind: "image", id }, parent: { kind: "markdown", id: parent.resourceId } },
    { node: { kind: "markdown", id: leaf.resourceId }, parent: { kind: "image", id } },
  ] as const) await store.confirmParentChange(change, (await store.previewParentChange(change)).version);
  const plan = await store.planEntryDeletion(parent.relativePath, "file");
  const interruptRemove = ForestFiles.prototype.remove;
  ForestFiles.prototype.remove = async function (path, ...args) {
    if (this.root === root && path === (beforeBytes ? managedImagePath(id) : leaf.relativePath)) throw new Error("Interrupted descendant removal");
    return interruptRemove.call(this, path, ...args);
  };
  try { await assert.rejects(store.deleteEntry(parent.relativePath, "file", plan.version), /Interrupted descendant removal/); }
  finally { ForestFiles.prototype.remove = interruptRemove; }
  const journal = JSON.parse(await readFile(join(root, ".meta/delete-selection.pending.json"), "utf8"));
  await rm(join(root, `.meta/delete-file-${journal.targets[0].stagedId}.tmp`));
  await writeFile(join(root, parent.relativePath), "Replacement.");
  const reopened = await ForestStore.open(root);
  await assert.rejects(reopened.readResource(leaf.resourceId), /deleted/);
  await assert.rejects(reopened.readScreenshot(id));
  assert.equal(await readFile(join(root, parent.relativePath), "utf8"), "Replacement.");
  const replacement = (await reopened.explorerSnapshot()).forest.resources.find(item => item.relativePath === parent.relativePath && !item.deleted);
  assert.ok(replacement && !replacement.parent);
  await ForestStore.open(root);
});

test("recovery completes a cascade started by an uncovered Image descendant", async () => {
  const { root } = await temporary(false);
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jIU0AAAAASUVORK5CYII=", "base64");
  await writeFile(join(root, "Child.png"), png);
  const store = await ForestStore.open(root);
  const parent = await store.createMarkdown("Parent.md", "Parent.");
  const image = (await store.explorerSnapshot()).images.find(item => item.relativePath === "Child.png")!;
  const leaf = await store.createMarkdown("Leaf.md", "Leaf.");
  for (const change of [
    { node: { kind: "image", id: image.id }, parent: { kind: "markdown", id: parent.resourceId } },
    { node: { kind: "markdown", id: leaf.resourceId }, parent: { kind: "image", id: image.id } },
  ] as const) await store.confirmParentChange(change, (await store.previewParentChange(change)).version);
  const plan = await store.planEntryDeletion(parent.relativePath, "file");
  const write = ForestFiles.prototype.write;
  ForestFiles.prototype.write = async function (path, data, ...args) {
    const result = await write.call(this, path, data, ...args);
    if (this.root === root && path === `.meta/images/${image.id}.json` && JSON.parse(data.toString()).deleted) {
      throw new Error("Interrupted after descendant deletion");
    }
    return result;
  };
  try { await assert.rejects(store.deleteEntry(parent.relativePath, "file", plan.version), /Interrupted after descendant deletion/); }
  finally { ForestFiles.prototype.write = write; }
  const journal = JSON.parse(await readFile(join(root, ".meta/delete-selection.pending.json"), "utf8"));
  await rm(join(root, `.meta/delete-file-${journal.targets[0].stagedId}.tmp`));
  await writeFile(join(root, parent.relativePath), "Replacement.");
  const reopened = await ForestStore.open(root);
  for (const node of [parent, leaf]) await assert.rejects(reopened.readResource(node.resourceId), /deleted/);
  assert.equal(await readFile(join(root, parent.relativePath), "utf8"), "Replacement.");
  const { forest } = await reopened.explorerSnapshot();
  const replacement = forest.resources.find(item => item.relativePath === parent.relativePath && !item.deleted);
  assert.ok(replacement && !replacement.parent);
  await ForestStore.open(root);
});

test.each([false, true])("mixed selection recovery separates started cascades (descendant deleted: %s)", async descendantDeleted => {
  const { root } = await temporary(false);
  const store = await ForestStore.open(root);
  const first = await store.createMarkdown("First.md", "First.");
  const second = await store.createMarkdown("Second.md", "Second.");
  const firstChild = await store.createMarkdown("First child.md", "First child.");
  const secondChild = await store.createMarkdown("Second child.md", "Second child.");
  for (const [node, source] of [[firstChild, first], [secondChild, second]]) {
    const change = { node: { kind: "markdown", id: node.resourceId }, parent: { kind: "markdown", id: source.resourceId } } as const;
    await store.confirmParentChange(change, (await store.previewParentChange(change)).version);
  }
  const selection = [first, second].map(node => ({ path: node.relativePath, kind: "file" as const }));
  const plan = await store.planSelectedDeletion(selection);
  const move = ForestFiles.prototype.move;
  ForestFiles.prototype.move = async function (from, to, ...args) {
    await move.call(this, from, to, ...args);
    if (this.root === root && from === second.relativePath) throw new Error("Interrupted staging");
  };
  try { await assert.rejects(store.deleteSelected(selection, plan.version), /Interrupted staging/); }
  finally { ForestFiles.prototype.move = move; }
  const journalPath = join(root, ".meta", "delete-selection.pending.json");
  const journal = JSON.parse(await readFile(journalPath, "utf8"));
  journal.phase = "remove";
  await writeFile(journalPath, JSON.stringify(journal));
  for (const target of journal.targets) await rm(join(root, ".meta/delete-file-" + target.stagedId + ".tmp"));
  const metadataPath = join(root, ".meta", "markdown", (descendantDeleted ? firstChild : first).resourceId + ".json");
  const metadata = JSON.parse(await readFile(metadataPath, "utf8"));
  await writeFile(metadataPath, JSON.stringify({ ...metadata, deleted: true }));
  await writeFile(join(root, second.relativePath), "Replacement.");
  const reopened = await ForestStore.open(root);
  for (const node of [first, firstChild]) await assert.rejects(reopened.readResource(node.resourceId), /deleted/);
  for (const node of [second, secondChild]) await reopened.readResource(node.resourceId);
  assert.equal(await readFile(join(root, second.relativePath), "utf8"), "Replacement.");
  await reopened.createMarkdown("Continue.md", "Continue.");
});

test("recovery preserves an in-place edit to a staged file", async () => {
  const { root } = await temporary(false);
  const store = await ForestStore.open(root);
  const source = await store.createMarkdown("Source.md", "Reviewed.");
  const plan = await store.planEntryDeletion(source.relativePath, "file");
  const move = ForestFiles.prototype.move;
  let staged = "";
  ForestFiles.prototype.move = async function (from, to, ...args) {
    await move.call(this, from, to, ...args);
    if (this.root === root && from === source.relativePath) {
      staged = to;
      throw new Error("Interrupted staging");
    }
  };
  try { await assert.rejects(store.deleteEntry(source.relativePath, "file", plan.version), /Interrupted staging/); }
  finally { ForestFiles.prototype.move = move; }
  await writeFile(join(root, staged), "Newer contents.");
  const reopened = await ForestStore.open(root);
  await assert.rejects(reopened.readResource(source.resourceId), /deleted/);
  const recovered = (await readdir(root)).find(name => name.startsWith("Source (recovered ") && name.endsWith(".md"));
  assert.ok(recovered);
  assert.equal(await readFile(join(root, recovered), "utf8"), "Newer contents.");
  await ForestStore.open(root);
});

test.each(["Folder", "Folder.backup"])("recovery preserves edits inside staged folder %s without retaining deleted References", async folder => {
  const { root } = await temporary(false);
  await mkdir(join(root, folder));
  const store = await ForestStore.open(root);
  const source = await store.createMarkdown(`${folder}/Source.md`, "Reviewed.");
  const child = await store.createMarkdown("Child.md", "Branch.");
  const change = { node: { kind: "markdown", id: child.resourceId }, parent: { kind: "markdown", id: source.resourceId } } as const;
  await store.confirmParentChange(change, (await store.previewParentChange(change)).version);
  const plan = await store.planEntryDeletion(folder, "folder");
  const move = ForestFiles.prototype.move;
  let staged = "";
  ForestFiles.prototype.move = async function (from, to, ...args) {
    await move.call(this, from, to, ...args);
    if (this.root === root && from === folder) {
      staged = to;
      throw new Error("Interrupted staging");
    }
  };
  try { await assert.rejects(store.deleteEntry(folder, "folder", plan.version), /Interrupted staging/); }
  finally { ForestFiles.prototype.move = move; }
  await writeFile(join(root, staged, "Source.md"), "Edited within folder.");
  await writeFile(join(root, staged, "Extra.txt"), "Additional file.");
  const reopened = await ForestStore.open(root);
  for (const node of [source, child]) await assert.rejects(reopened.readResource(node.resourceId), /deleted/);
  const recovered = (await readdir(root)).find(name => name.startsWith(`${folder} (recovered `));
  assert.ok(recovered);
  assert.equal(await readFile(join(root, recovered, "Source.md"), "utf8"), "Edited within folder.");
  assert.equal(await readFile(join(root, recovered, "Extra.txt"), "utf8"), "Additional file.");
  const snapshot = await reopened.explorerSnapshot();
  const preserved = snapshot.forest.resources.find(file => file.relativePath === recovered + "/Source.md" && !file.deleted);
  assert.ok(preserved && preserved.resourceId !== source.resourceId && !preserved.parent);
  await ForestStore.open(root);
});

test("recovery preserves a staged folder containing a symlink after interruption", async () => {
  const { root } = await temporary(false);
  await mkdir(join(root, "Folder"));
  await writeFile(join(root, "Folder", "ordinary.txt"), "Reviewed.");
  const store = await ForestStore.open(root);
  const plan = await store.planEntryDeletion("Folder", "folder");
  const move = ForestFiles.prototype.move;
  let staged = "";
  ForestFiles.prototype.move = async function (from, to, ...args) {
    await move.call(this, from, to, ...args);
    if (this.root === root && from === "Folder") {
      staged = to;
      throw new Error("Interrupted staging");
    }
  };
  try { await assert.rejects(store.deleteEntry("Folder", "folder", plan.version), /Interrupted staging/); }
  finally { ForestFiles.prototype.move = move; }
  await symlink("ordinary.txt", join(root, staged, "link"));
  ForestFiles.prototype.move = async function (from, to, ...args) {
    await move.call(this, from, to, ...args);
    if (this.root === root && from === staged) throw new Error("Interrupted recovery");
  };
  try { await assert.rejects(ForestStore.open(root), /Interrupted recovery/); }
  finally { ForestFiles.prototype.move = move; }
  const reopened = await ForestStore.open(root);
  const recovered = (await readdir(root)).find(name => name.startsWith("Folder (recovered "));
  assert.ok(recovered);
  assert.equal(await readFile(join(root, recovered, "link"), "utf8"), "Reviewed.");
  await reopened.createMarkdown("Continue.md", "Continue.");
  await ForestStore.open(root);
});

test("folder deletion removes a symlink without touching its external target", async () => {
  const { root } = await temporary(false);
  const outside = await mkdtemp(join(tmpdir(), "drawbridge-external-"));
  await writeFile(join(outside, "target"), "External data.");
  await mkdir(join(root, "Folder"));
  await symlink(join(outside, "target"), join(root, "Folder", "link"));
  const store = await ForestStore.open(root);
  const plan = await store.planEntryDeletion("Folder", "folder");
  await store.deleteEntry("Folder", "folder", plan.version);
  assert.ok(!(await readdir(root)).includes("Folder"));
  assert.equal(await readFile(join(outside, "target"), "utf8"), "External data.");
});

test("folder deletion unlinks a hard-linked entry without changing its other name", async () => {
  const { root } = await temporary(false);
  await writeFile(join(root, "outside.txt"), "Shared data.");
  await mkdir(join(root, "Folder"));
  await link(join(root, "outside.txt"), join(root, "Folder", "hard-link"));
  const store = await ForestStore.open(root);
  const preview = await store.planEntryDeletion("Folder", "folder");
  await store.deleteEntry("Folder", "folder", preview.version);
  assert.equal(await readFile(join(root, "outside.txt"), "utf8"), "Shared data.");
  await assert.rejects(readdir(join(root, "Folder")), { code: "ENOENT" });
});

test("selection deletion rejects a changed symlink and deletes reviewed folders safely", async () => {
  const { root } = await temporary(false);
  await writeFile(join(root, "outside.txt"), "Keep me.");
  await mkdir(join(root, "first"));
  await mkdir(join(root, "second"));
  await symlink(join(root, "outside.txt"), join(root, "first", "link"));
  await symlink("missing", join(root, "second", "link"));
  const store = await ForestStore.open(root);
  const selection = [{ path: "first", kind: "folder" as const }, { path: "second", kind: "folder" as const }];
  const preview = await store.planSelectedDeletion(selection);
  await rm(join(root, "second", "link"));
  await symlink("changed", join(root, "second", "link"));
  await assert.rejects(store.deleteSelected(selection, preview.version), /changed/i);
  const confirmed = await store.planSelectedDeletion(selection);
  await store.deleteSelected(selection, confirmed.version);
  await assert.rejects(readdir(join(root, "first")), { code: "ENOENT" });
  await assert.rejects(readdir(join(root, "second")), { code: "ENOENT" });
  assert.equal(await readFile(join(root, "outside.txt"), "utf8"), "Keep me.");
});

test("interrupted deletion preserves a staged folder when its symlink is replaced", async () => {
  const { root } = await temporary(false);
  await mkdir(join(root, "Folder"));
  await symlink("old", join(root, "Folder", "link"));
  const store = await ForestStore.open(root);
  const preview = await store.planEntryDeletion("Folder", "folder");
  const move = ForestFiles.prototype.move;
  let staged = "";
  ForestFiles.prototype.move = async function (from, to, ...args) {
    await move.call(this, from, to, ...args);
    if (this.root === root && from === "Folder") { staged = to; throw new Error("Interrupted staging"); }
  };
  try { await assert.rejects(store.deleteEntry("Folder", "folder", preview.version), /Interrupted staging/); }
  finally { ForestFiles.prototype.move = move; }
  await rm(join(root, staged, "link"));
  await symlink("replacement", join(root, staged, "link"));
  await ForestStore.open(root);
  const recovered = (await readdir(root)).find(name => name.startsWith("Folder (recovered "));
  assert.ok(recovered);
  assert.equal(await readlink(join(root, recovered, "link")), "replacement");
});

test("folder deletion cascades from its files, preserves standalone Conversations, and recovers", async () => {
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

  const { version: confirmed, research } = await store.planEntryDeletion("readings", "folder");
  const deletedIds = new Set(research?.chats);
  assert.ok(deletedIds.size > 0);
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
  assert.deepEqual(after.chats.map(item => item.id), before.chats.filter(item => !deletedIds.has(item.id)).map(item => item.id));
  for (const note of before.notes) await assert.rejects(reopened.readNote(note.id), /deleted note/);
  await assert.rejects(reopened.readResource(nested.resourceId), /deleted/);
  const replacement = after.forest.resources.find(item => item.relativePath === nested.relativePath && !item.deleted)!;
  assert.notEqual(replacement.resourceId, nested.resourceId);
  assert.equal((await reopened.readResource(replacement.resourceId)).content, "Replacement source.");
  assert.equal((await reopened.readResource(adjacent.resourceId)).content, "Adjacent source.");
  assert.ok(!(await readdir(join(root, ".meta"))).some(name => name.startsWith("delete-")));
});

test("the current portable fixture opens with the same Nodes, References and Turns as its legacy counterpart", async () => {
  const current = await temporary();
  const legacy = await temporary("legacy");
  assert.equal(JSON.parse(await readFile(join(current.root, ".meta/forest.json"), "utf8")).version, 2);
  const opened = await ForestStore.open(current.root);
  const migrated = await ForestStore.open(legacy.root);
  assert.deepEqual(await opened.snapshot(), await migrated.snapshot());
  await assert.rejects(readFile(join(current.root, ".meta/forest.v1.bak")), { code: "ENOENT" });
});

test("restoring damaged PDF and Markdown file records retains every Reference in a portable Forest", async () => {
  const { root } = await temporary();
  const opened = await ForestStore.open(root);
  const original = await opened.snapshot();
  const { links } = await opened.explorerSnapshot();
  const records = original.forest.resources.filter(file => file.kind === "pdf" || file.anchor);
  assert.ok(records.some(file => file.kind === "pdf"));
  assert.ok(records.some(file => file.kind === "markdown" && file.parent && file.anchor));
  const paths = records.map(file => `.meta/${file.kind}/${file.resourceId}.json`);
  const originals = await Promise.all(paths.map(name => readFile(join(root, name))));
  await Promise.all(paths.map(name => writeFile(join(root, name), "{")));
  const restored = await ForestStore.open(root);
  const after = await restored.explorerSnapshot();
  assert.deepEqual(after.links, links);
  for (const [index, name] of paths.entries()) {
    assert.ok(after.warnings.some(warning => warning.includes(name)));
    assert.deepEqual(await readFile(join(root, name)), originals[index]);
  }
  assert.deepEqual(await (await ForestStore.open(root)).snapshot(), original);
});

test("mixed Forest References agree across Explorer, the map, reparenting, and a deletion preview", async () => {
  const { root } = await temporary(false);
  const store = await ForestStore.open(root);
  const document = await store.createMarkdown("Root.md", "Root");
  const parent = { kind: "markdown" as const, id: document.resourceId };
  const hidden = { kind: "image" as const, id: parseUuid(randomUUID()) };
  await store.saveScreenshot(hidden.id, Buffer.from("89504e470d0a1a0a", "hex"));
  const attach = { node: hidden, parent };
  await store.confirmParentChange(attach, (await store.previewParentChange(attach)).version);
  const branch = await store.createMarkdownBranch({ parent: hidden, title: "Child", body: "Observed." });
  if (branch.status !== "saved") throw new Error("Expected a saved Branch");
  const leaf = { kind: "markdown" as const, id: parseUuid(branch.id) };
  const chat = { kind: "chat" as const, id: parseUuid(randomUUID()) };
  await store.saveChat({ version: 1, id: chat.id, treeId: parseUuid(randomUUID()), reference: { parent: leaf }, turns: [] });
  const session = await store.explorerSnapshot();
  const edges = projectForestDiscovery(session).graph([]).edges;
  for (const [from, to] of [[parent, hidden], [hidden, leaf], [leaf, chat]]) {
    assert.deepEqual(session.links[from.id].map(child => child.id), [to.id]);
    assert.ok(edges.some(edge => edge.source === from.id && edge.target === to.id));
  }
  await assert.rejects(store.previewParentChange({ node: parent, parent: chat }), /descendant/);
  const preview = await store.planDeletion({ kind: "image", id: hidden.id });
  assert.deepEqual(preview.chats, [chat.id]);
  assert.deepEqual(preview.notes, [leaf.id]);

  const target = await store.createMarkdown("Independent.md", "Independent.");
  const change = { node: { kind: "markdown" as const, id: target.resourceId }, parent: chat };
  const metadataPath = join(root, ".meta/markdown", parent.id + ".json");
  const record = JSON.parse(await readFile(metadataPath, "utf8"));
  await writeFile(metadataPath, JSON.stringify({ ...record, parent: chat }));
  await assert.rejects(store.previewParentChange(change), /cyclic ancestry/);
  await writeFile(metadataPath, JSON.stringify({ ...record, parent: { ...chat, id: parseUuid(randomUUID()) } }));
  await assert.rejects(store.previewParentChange(change), /Parents is unavailable/);
});

test("opening a legacy forest moves conversations and adds references without changing their content", async () => {
  const { root, parent } = await temporary("legacy");
  const legacy = join(root, ".chats");
  const files = await readdir(legacy);
  const records = await Promise.all(files.map(async file => {
    const { parent, ...original } = JSON.parse(await readFile(join(legacy, file), "utf8")) as ChatRecordV1 & { parent: ChatParentV1 | null };
    return { file, parent, original };
  }));
  const anchored = records.find(record => record.parent?.kind === "source");
  assert.ok(anchored?.parent, "Expected a legacy Conversation anchored to a source");
  await writeFile(join(legacy, anchored.file), JSON.stringify({
    ...anchored.original, parent: null, reference: referenceAt(anchored.parent.anchor),
  }));
  const first = await ForestStore.open(root);
  assert.equal((await first.snapshot()).chats.length, records.length);
  await assert.rejects(readdir(legacy), { code: "ENOENT" });
  for (const { file, parent, original } of records) {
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
  await cp(fileURLToPath(new URL("../../" + workspaceLocations.examples["reading-research"].source + "/Returning to a source.pdf", import.meta.url)), join(root, "Guide.pdf"));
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

test("interrupted discovery reuses published Forest Node IDs when the manifest is replayed", async () => {
  const { root } = await temporary(false);
  const store = await ForestStore.open(root);
  await writeFile(join(root, "topic.md"), "# Topic");
  const write = ForestFiles.prototype.write;
  ForestFiles.prototype.write = function (name, ...args) {
    if (this.root === root && name === ".meta/forest.json") return Promise.reject(new Error("Interrupted manifest commit"));
    return write.call(this, name, ...args);
  };
  try {
    await assert.rejects(store.explorerSnapshot(), /Interrupted manifest commit/);
  } finally { ForestFiles.prototype.write = write; }

  const recordDirectory = join(root, ".meta", "markdown");
  const recordNames = (await readdir(recordDirectory)).filter(name => name !== "index.json");
  assert.equal(recordNames.length, 1);
  const recordName = recordNames[0];
  const record = JSON.parse(await readFile(join(recordDirectory, recordName), "utf8"));
  const reopened = await ForestStore.open(root);
  const snapshot = await reopened.explorerSnapshot();
  assert.deepEqual(snapshot.forest.resources.map(file => file.resourceId), [record.resourceId]);
  assert.deepEqual((await store.explorerSnapshot()).forest.resources, snapshot.forest.resources);
  assert.deepEqual((await readdir(recordDirectory)).filter(name => name !== "index.json"), [recordName]);
  await assert.rejects(readFile(join(root, ".meta", "write-forest.pending.json")), { code: "ENOENT" });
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
  const primaryRecord = await readFile(join(root, pdfPath));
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
  assert.deepEqual(await readFile(join(root, pdfPath)), primaryRecord);
});

test("legacy storage does not commit its version before rebuilding the relationship index", async () => {
  const { root } = await temporary("legacy");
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

test("deleting an Image branch restores its Markdown Parent's Anchor text", async () => {
  const { root } = await temporary(false);
  await writeFile(join(root, "chart.png"), Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jIU0AAAAASUVORK5CYII=", "base64"));
  const store = await ForestStore.open(root);
  const [image] = (await store.explorerSnapshot()).images;
  const source = await store.createMarkdown("Parent.md", "An image.");
  const change = { node: { kind: "image", id: image.id }, parent: { kind: "markdown", id: source.resourceId }, anchor: {
    version: 1, kind: "markdown-text", source: { kind: "markdown", resourceId: source.resourceId, relativePath: source.relativePath },
    revision: source.revision, text: { from: 8, to: 8, quote: "", prefix: "", suffix: "" },
  } } as const;
  await store.confirmParentChange(change, (await store.previewParentChange(change)).version);
  await store.deleteEntry("chart.png", "file", (await store.planEntryDeletion("chart.png", "file")).version);
  assert.equal((await store.readResource(source.resourceId)).content, "An image.");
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
  await reopened.renameFile("Figures/chart.png", "Chart.png");
  assert.equal((await reopened.readResource(image.id)).resource.relativePath, "Figures/Chart.png");
  assert.deepEqual(await reopened.resolveNodePath("Figures/Chart.png"), { kind: "image", id: image.id });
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

test("a temporary Conversation read failure is retried on Explorer refresh or reopen", async () => {
  const { root } = await temporary();
  const store = await ForestStore.open(root);
  const first = await store.explorerSnapshot();
  const ids = first.chats.slice(0, 2).map(chat => chat.id);
  const unavailable = new Set(ids.map(id => `.meta/conversation/${id}.json`));
  for (const path of unavailable) {
    const file = join(root, path);
    await writeFile(file, await readFile(file, "utf8") + "\n");
  }
  const read = ForestFiles.prototype.read;
  ForestFiles.prototype.read = async function(path) {
    if (this.root === root && unavailable.has(path)) throw Object.assign(new Error("Busy Conversation"), { code: "EBUSY" });
    return read.call(this, path);
  };
  try {
    const missed = await store.explorerSnapshot();
    for (const id of ids) {
      assert.ok(!missed.chats.some(chat => chat.id === id));
      assert.ok(missed.warnings.some(warning => warning.includes(id)));
    }
    unavailable.delete(`.meta/conversation/${ids[0]}.json`);
    const retried = await store.explorerSnapshot();
    assert.ok(retried.chats.some(chat => chat.id === ids[0]));
    assert.ok(!retried.chats.some(chat => chat.id === ids[1]));
  } finally { ForestFiles.prototype.read = read; }
  assert.deepEqual((await (await ForestStore.open(root)).explorerSnapshot()).chats, first.chats);
});

test("a published Markdown Document and its Conversation result recover together after interruption", async () => {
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
    title: "Recovered sheet", parent: { kind: "chat", id: chat.id },
    revision: parseDocumentRevision("sha256:" + createHash("sha256").update(content).digest("hex")) };
  const journal = join(root, ".meta", "create-markdown-file.pending.json");
  await writeFile(journal, JSON.stringify({ version: 1, chatId: chat.id, attemptId: attempt.id, file, content,
    answer: attempt.answer, finishedAt: attempt.finishedAt,
    output: { title: file.title, evidence: { sources: [], skipped: [], searches: [], citations: [] } } }));
  await writeFile(join(root, relativePath), content);
  const reopened = await ForestStore.open(root);
  assert.equal((await reopened.readResource(file.resourceId)).content, content);
  const completed = (await reopened.readChat(chat.id)).turns.at(-1)!.attempt;
  assert.equal(completed.status, "completed");
  if (completed.status === "completed") assert.equal(completed.markdownFile?.resourceId, file.resourceId);
  assert.equal((await reopened.chatSummaries()).find(entry => entry.id === chat.id)?.latestAttempt?.status, "completed");
  await assert.rejects(readFile(journal), { code: "ENOENT" });
});

test("a failed Markdown file write leaves the forest usable and keeps the destination free", async () => {
  const { root } = await temporary();
  const store = await ForestStore.open(root);
  const chat = (await store.snapshot()).chats.find(record => record.turns.at(-1)?.attempt.status === "completed")!;
  const attempt = chat.turns.at(-1)!.attempt;
  if (attempt.status !== "completed") throw new Error("Expected a completed fixture turn");
  await store.updateChat(chat.id, current => ({ ...current!, turns: [...current!.turns.slice(0, -1), {
    ...current!.turns.at(-1)!, attempt: { id: attempt.id, status: "running", startedAt: attempt.startedAt },
  }] }));
  const relativePath = "write-denied.md";
  const publish = ForestFiles.prototype.publishStagedFile;
  ForestFiles.prototype.publishStagedFile = function (from, destination, ...args) {
    if (destination === relativePath) return Promise.reject(Object.assign(new Error("Simulated access denied"), { code: "EACCES" }));
    return publish.call(this, from, destination, ...args);
  };
  try {
    await assert.rejects(store.publishMarkdownFile(chat.id, attempt.id, "# Work", attempt.answer, {
      title: "write-denied", evidence: { sources: [], skipped: [], searches: [], citations: [] },
    }), { code: "EACCES" });
    const reopened = await ForestStore.open(root);
    await assert.rejects(readFile(join(root, relativePath)), { code: "ENOENT" });
    await assert.rejects(readFile(join(root, ".meta", "create-markdown-file.pending.json")), { code: "ENOENT" });
    assert.equal((await reopened.explorerSnapshot()).chats.find(item => item.id === chat.id)?.id, chat.id);
  } finally { ForestFiles.prototype.publishStagedFile = publish; }
});

test("a pending Markdown publication commits its Turn while preserving newer edits to the published file", async () => {
  const { root } = await temporary();
  const store = await ForestStore.open(root);
  const chat = (await store.snapshot()).chats.find(item => item.turns.at(-1)?.attempt.status === "completed")!;
  const attempt = chat.turns.at(-1)!.attempt;
  if (attempt.status !== "completed") throw new Error("Expected a completed fixture Turn");
  await store.updateChat(chat.id, current => ({ ...current!, turns: [...current!.turns.slice(0, -1), {
    ...current!.turns.at(-1)!, attempt: { id: attempt.id, status: "running", startedAt: attempt.startedAt },
  }] }));
  const output = { title: "Edited output", evidence: { sources: [], skipped: [], searches: [], citations: [] } };
  const write = ForestFiles.prototype.write;
  ForestFiles.prototype.write = function (name, ...args) {
    if (this.root === root && name === `.meta/conversation/${chat.id}.json`) {
      return Promise.reject(new Error("Interrupted Turn save"));
    }
    return write.call(this, name, ...args);
  };
  try {
    await assert.rejects(store.publishMarkdownFile(chat.id, attempt.id, "# Output", attempt.answer, output), /Interrupted Turn save/);
  } finally { ForestFiles.prototype.write = write; }
  const path = join(root, "Edited output.md");
  await writeFile(path, "# Updated by researcher");
  const reopened = await ForestStore.open(root);
  const completed = (await reopened.readChat(chat.id)).turns.at(-1)!.attempt;
  assert.ok(completed.status === "completed" && completed.markdownFile);
  assert.equal((await reopened.readResource(completed.markdownFile.resourceId)).content, "# Updated by researcher");
  await reopened.publishMarkdownFile(chat.id, attempt.id, "# Output", attempt.answer, output);
  const matches = (await reopened.readManifest()).resources.filter(file => file.relativePath === "Edited output.md" && !file.deleted);
  assert.deepEqual(matches.map(file => file.resourceId), [completed.markdownFile.resourceId]);
  assert.equal(await readFile(path, "utf8"), "# Updated by researcher");
});

test("an interrupted standalone Markdown publication reopens with its staged Forest Node identity", async () => {
  const { root } = await temporary(false);
  const store = await ForestStore.open(root);
  const publish = ForestFiles.prototype.publishStagedFile;
  ForestFiles.prototype.publishStagedFile = async function (from, destination, ...args) {
    if (this.root !== root || destination !== "Draft.md") return publish.call(this, from, destination, ...args);
    await link(join(root, from), join(root, destination));
    throw new Error("Interrupted standalone publication");
  };
  try {
    await assert.rejects(store.createMarkdown("Draft.md", "# Original"), /Interrupted standalone publication/);
  } finally { ForestFiles.prototype.publishStagedFile = publish; }
  const journal = join(root, ".meta", "create-markdown-document.pending.json");
  const pending = JSON.parse(await readFile(journal, "utf8"));
  await writeFile(join(root, "Draft.md"), "# Continued draft");
  const reopened = await ForestStore.open(root);
  assert.equal((await reopened.readResource(pending.file.resourceId)).content, "# Continued draft");
  await assert.rejects(readFile(join(root, ".meta", `markdown-publication-${pending.file.resourceId}.tmp`)), { code: "ENOENT" });
  await assert.rejects(readFile(journal), { code: "ENOENT" });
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
  const { root } = await temporary("legacy");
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

test("opening an unsupported format leaves its directories and pending records untouched", async () => {
  const { root } = await temporary("legacy");
  const path = join(root, ".meta/forest.json");
  const future = JSON.stringify({ version: 99 });
  await writeFile(path, future);
  await writeFile(join(root, ".meta/write-forest.pending.json"), "Future journal");
  const before = (await readdir(root, { recursive: true })).sort();
  await assert.rejects(ForestStore.open(root), /Unsupported forest manifest version/);
  assert.deepEqual((await readdir(root, { recursive: true })).sort(), before);
  assert.equal(await readFile(path, "utf8"), future);
  assert.equal(await readFile(join(root, ".meta/write-forest.pending.json"), "utf8"), "Future journal");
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
  const [, , latest] = await Promise.all([
    a.updateChat(first.id, append), b.updateChat(first.id, append), a.readChat(first.id),
  ]);
  assert.equal(latest.label, "xx");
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

const windowsFixtures = fileURLToPath(new URL("../../" + workspaceLocations.fixtures.windows + "/", import.meta.url));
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
  const note = { version: 1 as const, id: parseUuid(randomUUID()), parent: { kind: "chat" as const, id: chats[0].id }, body: "Attached" };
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
  const note = { version: 1 as const, id: parseUuid(randomUUID()), parent: { kind: "chat" as const, id: before.chats[0].id }, body: "Independent note" };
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
  await assert.rejects(store.createMarkdown("extracted.md", "Stale section", {
    source: { ...source, revision }, signal: new AbortController().signal,
  }), /source changed/);
  await assert.rejects(readFile(join(root, "extracted.md")), { code: "ENOENT" });
  await writeFile(join(root, "new.md"), "Unregistered");
  await assert.rejects(store.createMarkdown("new.md", "Clobber"));
  assert.equal(await readFile(join(root, "new.md"), "utf8"), "Unregistered");
  await rename(join(root, source.relativePath), join(root, "moved.md"));
  await assert.rejects(store.createMarkdown(source.relativePath, "Clobber"));
  await assert.rejects(store.createMarkdown("../outside.md", "Escape"));
});
test("Conversation deletion recovers Anchor text after an interrupted Parent write", async () => {
  const { root } = await temporary(false);
  const store = await ForestStore.open(root);
  const source = await store.createMarkdown("Parent.md", "Selected passage");
  const treeId = parseUuid(randomUUID());
  const chatId = parseUuid(randomUUID());
  const anchor = { version: 1, kind: "markdown-text", source: {
    kind: "markdown", resourceId: source.resourceId, relativePath: source.relativePath,
  }, revision: source.revision, text: { from: 16, to: 16, quote: "", prefix: "", suffix: "" } } as const;
  await store.createChat({ version: 1, id: chatId, treeId, reference: referenceAt(anchor), turns: [] }, {
    version: 1, id: treeId, root: { kind: "markdown", resourceId: source.resourceId, relativePath: source.relativePath },
    title: "Selected", overrides: {},
  });
  const target = { kind: "conversation", id: chatId } as const;
  const plan = await store.planDeletion(target);
  const write = ForestFiles.prototype.write;
  ForestFiles.prototype.write = function (path, ...args) {
    if (this.root === root && path === source.relativePath) return Promise.reject(new Error("Interrupted Parent write"));
    return write.call(this, path, ...args);
  };
  try { await assert.rejects(store.confirmDeletion(target, plan), /Interrupted Parent write/); }
  finally { ForestFiles.prototype.write = write; }
  const reopened = await ForestStore.open(root);
  assert.equal((await reopened.readResource(source.resourceId)).content, "Selected passage");
  await assert.rejects(reopened.readChat(chatId));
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
      revision: source.revision, text: { from: content.length, to: content.length, quote: "", prefix: "", suffix: "" },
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

test("moving and removing a File Node Anchor updates its direct Markdown tag", async () => {
  const { root } = await temporary(false);
  let store = await ForestStore.open(root);
  const first = await store.createMarkdown("First.md", "Original passage.");
  const second = await store.createMarkdown("Second.md", "New passage.");
  const child = await store.createMarkdown("Branch.md", "Branch body.");
  const node = { kind: "markdown", id: child.resourceId } as const;
  async function attach(source: typeof first, quote: string, interruptRedirect?: string) {
    const change = { node, parent: { kind: "markdown", id: source.resourceId }, anchor: {
      version: 1, kind: "markdown-text", source: { kind: "markdown", resourceId: source.resourceId, relativePath: source.relativePath },
      revision: source.revision, text: { from: quote.length, to: quote.length, quote: "", prefix: "", suffix: "" },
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
    assert.ok(saved?.kind === "markdown-text" && saved.linkId);
    assert.equal(saved.redirectPath, undefined);
    assert.equal((await store.readResource(source.resourceId)).content, quote + "[\u2693](Branch.md)<!--drawbridge:" + saved.linkId + "-->");
  }
  await attach(first, "Original passage.");
  await attach(second, "New passage.", first.relativePath);
  assert.equal((await store.readResource(first.resourceId)).content, "Original passage.");
  const remove = { node, parent: { kind: "markdown", id: second.resourceId } } as const;
  await store.confirmParentChange(remove, (await store.previewParentChange(remove)).version);
  const reopened = await ForestStore.open(root);
  assert.equal((await reopened.readResource(second.resourceId)).content, "New passage.");
  const branch = (await reopened.readResource(child.resourceId)).resource;
  assert.equal(branch.kind, "markdown");
  assert.deepEqual(branch.parent, remove.parent);
  assert.equal(branch.anchor, undefined);
});

test("deleting a Markdown branch restores its Parent's Anchor text", async () => {
  const { root } = await temporary(false);
  const store = await ForestStore.open(root);
  const parent = await store.createMarkdown("Parent.md", "Before chosen after.");
  const child = await store.createMarkdown("Branch.md", "Branch body.");
  const change = { node: { kind: "markdown", id: child.resourceId }, parent: { kind: "markdown", id: parent.resourceId }, anchor: {
    version: 1, kind: "markdown-text", source: { kind: "markdown", resourceId: parent.resourceId, relativePath: parent.relativePath },
    revision: parent.revision, text: { from: 13, to: 13, quote: "", prefix: "", suffix: "" },
  } } as const;
  await store.confirmParentChange(change, (await store.previewParentChange(change)).version);
  await store.deleteEntry(child.relativePath, "file", (await store.planEntryDeletion(child.relativePath, "file")).version);
  assert.equal((await store.readResource(parent.resourceId)).content, "Before chosen after.");
});

test("moving one of two adjacent Markdown Anchor tags preserves the other tag", async () => {
  const { root } = await temporary(false);
  const store = await ForestStore.open(root);
  const source = await store.createMarkdown("Parent.md", "First and second.");
  const first = await store.createMarkdown("First.md", "First branch.");
  const second = await store.createMarkdown("Second.md", "Second branch.");
  const parent = { kind: "markdown", id: source.resourceId } as const;
  const node = (id: typeof first.resourceId) => ({ kind: "markdown", id } as const);
  const place = async (id: typeof first.resourceId, position: number) => {
    const current = await store.readResource(source.resourceId);
    const change = { node: node(id), parent, anchor: { version: 1, kind: "markdown-text", source: {
      kind: "markdown", resourceId: source.resourceId, relativePath: source.relativePath,
    }, revision: current.resource.revision, text: { from: position, to: position, quote: "", prefix: "", suffix: "" } } } as const;
    await store.confirmParentChange(change, (await store.previewParentChange(change)).version);
  };
  await place(first.resourceId, 5);
  let content = String((await store.readResource(source.resourceId)).content);
  await place(second.resourceId, 5);
  content = String((await store.readResource(source.resourceId)).content);
  const secondFrom = content.indexOf("second");
  await place(first.resourceId, secondFrom + 6);
  content = String((await store.readResource(source.resourceId)).content);
  assert.ok(content.startsWith("First[\u2693](Second.md)"));
  const remove = { node: node(second.resourceId), parent };
  await store.confirmParentChange(remove, (await store.previewParentChange(remove)).version);
  content = String((await store.readResource(source.resourceId)).content);
  assert.ok(content.includes(" and second[\u2693](First.md)"));
  const removeFirst = { node: node(first.resourceId), parent };
  await store.confirmParentChange(removeFirst, (await store.previewParentChange(removeFirst)).version);
  assert.equal((await store.readResource(source.resourceId)).content, "First and second.");
});

test("a File Node can move its Anchor across its old tag and follow file moves", async () => {
  const { root } = await temporary(false);
  const store = await ForestStore.open(root);
  const source = await store.createMarkdown("Parent.md", "Before chosen after.");
  const child = await store.createMarkdown("Branch.md", "Branch body.");
  const node = { kind: "markdown", id: child.resourceId } as const;
  const parent = { kind: "markdown", id: source.resourceId } as const;
  const anchor = { version: 1, kind: "markdown-text", source: { kind: "markdown", resourceId: source.resourceId, relativePath: source.relativePath },
    revision: source.revision, text: { from: 13, to: 13, quote: "", prefix: "", suffix: "" } } as const;
  const original = { node, parent, anchor };
  const { version } = await store.previewParentChange(original);
  await store.confirmParentChange(original, version);
  const linked = await store.readResource(source.resourceId);
  assert.equal(typeof linked.content, "string");
  const text = String(linked.content);
  const to = text.indexOf(" after.") + " after".length;
  const shift = { node, parent, anchor: { ...anchor, revision: linked.resource.revision,
    text: { from: to, to: to, quote: "", prefix: "", suffix: "" } } };
  await store.confirmParentChange(shift, (await store.previewParentChange(shift)).version);
  await mkdir(join(root, "My files"));
  await store.moveEntry(child.relativePath, "My files", "file");
  const moved = String((await store.readResource(source.resourceId)).content);
  assert.ok(moved.startsWith("Before chosen after[\u2693](My%20files/Branch.md)"));
  assert.equal(moved.split("<!--drawbridge:").length, 2);
  await store.moveEntry(source.relativePath, "My files", "file");
  assert.ok(String((await store.readResource(source.resourceId)).content).includes("](Branch.md)"));
});

test("selection rollback preserves a staged original when its path is reused", async () => {
  const { root } = await temporary(false);
  const store = await ForestStore.open(root);
  const parent = await store.createMarkdown("Parent.md", "Original parent.");
  const child = await store.createMarkdown("Child.md", "Child.");
  const other = await store.createMarkdown("Other.md", "Other.");
  const change = { node: { kind: "markdown", id: child.resourceId }, parent: { kind: "markdown", id: parent.resourceId } } as const;
  await store.confirmParentChange(change, (await store.previewParentChange(change)).version);
  const selection = [{ path: parent.relativePath, kind: "file" }, { path: other.relativePath, kind: "file" }] as const;
  const preview = await store.planSelectedDeletion([...selection]);
  const move = ForestFiles.prototype.move;
  ForestFiles.prototype.move = async function (from, to, ...args) {
    await move.call(this, from, to, ...args);
    if (this.root === root && from === parent.relativePath) {
      await writeFile(join(root, parent.relativePath), "Replacement parent.");
      await writeFile(join(root, other.relativePath), "Changed other.");
    }
  };
  try { await assert.rejects(store.deleteSelected([...selection], preview.version), /selection changed/i); }
  finally { ForestFiles.prototype.move = move; }
  const reopened = await ForestStore.open(root);
  assert.equal(await readFile(join(root, parent.relativePath), "utf8"), "Replacement parent.");
  const names = await readdir(root);
  const restored = names.find(name => name.startsWith("Parent (recovered ") && name.endsWith(".md"));
  assert.ok(restored);
  assert.equal(await readFile(join(root, restored), "utf8"), "Original parent.");
  assert.deepEqual(await reopened.resolveNodePath(restored), { kind: "markdown", id: parent.resourceId });
  assert.notDeepEqual(await reopened.resolveNodePath(parent.relativePath), { kind: "markdown", id: parent.resourceId });
  assert.deepEqual((await reopened.readManifest()).resources.find(file => file.resourceId === child.resourceId)?.parent, change.parent);
  assert.equal((await reopened.readResource(child.resourceId)).content, "Child.");
  await reopened.createMarkdown("Continue.md", "Continue.");
});

test.each([["symlink", false], ["hard link", false], ["symlink", true], ["hard link", true]] as const)('selection rollback preserves a staged Parent when a %s occupies its path (recovery interrupted: %s)', async (kind, interrupted) => {
  const { root, parent: outside } = await temporary(false);
  const store = await ForestStore.open(root);
  const parent = await store.createMarkdown("Parent.md", "Original parent.");
  const child = await store.createMarkdown("Child.md", "Child.");
  const other = await store.createMarkdown("Other.md", "Other.");
  const change = { node: { kind: "markdown", id: child.resourceId }, parent: { kind: "markdown", id: parent.resourceId } } as const;
  await store.confirmParentChange(change, (await store.previewParentChange(change)).version);
  const selection = [{ path: parent.relativePath, kind: "file" }, { path: other.relativePath, kind: "file" }] as const;
  const preview = await store.planSelectedDeletion([...selection]);
  const external = join(outside, "external.md");
  await writeFile(external, "External contents.");
  const move = ForestFiles.prototype.move;
  ForestFiles.prototype.move = async function (from, to, ...args) {
    await move.call(this, from, to, ...args);
    if (this.root === root && from === parent.relativePath) {
      if (kind === "symlink") await symlink(external, join(root, parent.relativePath));
      else await link(external, join(root, parent.relativePath));
      await writeFile(join(root, other.relativePath), "Changed other.");
      throw new Error("Interrupted staging");
    }
  };
  try { await assert.rejects(store.deleteSelected([...selection], preview.version), /Interrupted staging/); }
  finally { ForestFiles.prototype.move = move; }
  if (interrupted) {
    ForestFiles.prototype.move = async function (from, to, ...args) {
      await move.call(this, from, to, ...args);
      if (this.root === root && to.startsWith("Parent (recovered ")) throw new Error("Interrupted recovery");
    };
    try { await assert.rejects(ForestStore.open(root), /Interrupted recovery/); }
    finally { ForestFiles.prototype.move = move; }
  }
  const reopened = await ForestStore.open(root);
  if (kind === "symlink") assert.equal(await readlink(join(root, parent.relativePath)), external);
  else assert.equal((await lstat(join(root, parent.relativePath))).ino, (await lstat(external)).ino);
  assert.equal(await readFile(external, "utf8"), "External contents.");
  const restored = (await readdir(root)).find(name => name.startsWith("Parent (recovered ") && name.endsWith(".md"));
  assert.ok(restored);
  assert.equal(await readFile(join(root, restored), "utf8"), "Original parent.");
  assert.deepEqual(await reopened.resolveNodePath(restored), { kind: "markdown", id: parent.resourceId });
  assert.deepEqual((await reopened.readManifest()).resources.find(file => file.resourceId === child.resourceId)?.parent, change.parent);
  assert.equal((await reopened.readResource(child.resourceId)).content, "Child.");
  await reopened.createMarkdown("Continue.md", "Continue.");
});

test("selection rollback preserves the full folder name when its path is reused", async () => {
  const { root } = await temporary(false);
  const store = await ForestStore.open(root);
  await mkdir(join(root, "Folder.backup"));
  await writeFile(join(root, "Folder.backup", "Original.txt"), "Original contents.");
  const other = await store.createMarkdown("Other.md", "Other.");
  const folder = parseForestRelativePath("Folder.backup");
  const selection = [{ path: folder, kind: "folder" }, { path: other.relativePath, kind: "file" }] as const;
  const preview = await store.planSelectedDeletion([...selection]);
  const move = ForestFiles.prototype.move;
  ForestFiles.prototype.move = async function (from, to, ...args) {
    await move.call(this, from, to, ...args);
    if (this.root === root && from === folder) {
      await mkdir(join(root, folder));
      await writeFile(join(root, folder, "Replacement.txt"), "Replacement contents.");
      await writeFile(join(root, other.relativePath), "Changed other.");
    }
  };
  try { await assert.rejects(store.deleteSelected([...selection], preview.version), /selection changed/i); }
  finally { ForestFiles.prototype.move = move; }
  await ForestStore.open(root);
  assert.equal(await readFile(join(root, folder, "Replacement.txt"), "utf8"), "Replacement contents.");
  const restored = (await readdir(root)).find(name => name.startsWith("Folder.backup (recovered "));
  assert.ok(restored);
  assert.equal(await readFile(join(root, restored, "Original.txt"), "utf8"), "Original contents.");
});

test.each(["markdown", "pdf"] as const)("legacy manifest recovery recognizes a %s metadata tombstone", async kind => {
  const { root } = await temporary(false);
  const path = kind === "markdown" ? "Parent.md" : "Parent.pdf";
  await writeFile(join(root, path), kind === "markdown" ? "Parent." : "%PDF-1.7\n");
  const store = await ForestStore.open(root);
  const parent = (await store.explorerSnapshot()).forest.resources.find(node => node.relativePath === path)!;
  const child = await store.createMarkdown("Child.md", "Child.");
  const change = { node: { kind: "markdown", id: child.resourceId }, parent: { kind, id: parent.resourceId } } as const;
  await store.confirmParentChange(change, (await store.previewParentChange(change)).version);
  const forest = (await store.explorerSnapshot()).forest;
  const plan = await store.planEntryDeletion(path, "file");
  const move = ForestFiles.prototype.move;
  let staged = "";
  ForestFiles.prototype.move = async function (from, to, ...args) {
    await move.call(this, from, to, ...args);
    if (this.root === root && from === path) { staged = to; throw new Error("Interrupted staging"); }
  };
  try { await assert.rejects(store.deleteEntry(path, "file", plan.version), /Interrupted staging/); }
  finally { ForestFiles.prototype.move = move; }
  const journalPath = join(root, ".meta", "delete-selection.pending.json");
  const journal = JSON.parse(await readFile(journalPath, "utf8"));
  journal.phase = "remove";
  await writeFile(journalPath, JSON.stringify(journal));
  await rm(join(root, staged));
  await writeFile(join(root, path), "Replacement.");
  await writeFile(join(root, ".meta", "forest.json"), JSON.stringify(forest));
  const metadataPath = join(root, ".meta", kind, parent.resourceId + ".json");
  const metadata = JSON.parse(await readFile(metadataPath, "utf8"));
  await writeFile(metadataPath, JSON.stringify({ ...metadata, deleted: true }));
  const reopened = await ForestStore.open(root);
  for (const node of [parent, child]) await assert.rejects(reopened.readResource(node.resourceId), /deleted/);
  assert.equal(await readFile(join(root, path), "utf8"), "Replacement.");
  const again = await ForestStore.open(root);
  await assert.rejects(again.readResource(child.resourceId), /deleted/);
});

test.each([false, true])("recovery preserves staged symlink replacements (started: %s)", async started => {
  const { root, parent: outside } = await temporary(false);
  const store = await ForestStore.open(root);
  const parent = await store.createMarkdown("Parent.md", "Parent.");
  const child = await store.createMarkdown("Child.md", "Child.");
  const change = { node: { kind: "markdown", id: child.resourceId }, parent: { kind: "markdown", id: parent.resourceId } } as const;
  await store.confirmParentChange(change, (await store.previewParentChange(change)).version);
  const plan = await store.planEntryDeletion(parent.relativePath, "file");
  const move = ForestFiles.prototype.move;
  let staged = "";
  ForestFiles.prototype.move = async function (from, to, ...args) {
    await move.call(this, from, to, ...args);
    if (this.root === root && from === parent.relativePath) { staged = to; throw new Error("Interrupted staging"); }
  };
  try { await assert.rejects(store.deleteEntry(parent.relativePath, "file", plan.version), /Interrupted staging/); }
  finally { ForestFiles.prototype.move = move; }
  const journalPath = join(root, ".meta", "delete-selection.pending.json");
  const journal = JSON.parse(await readFile(journalPath, "utf8"));
  journal.phase = "remove";
  await writeFile(journalPath, JSON.stringify(journal));
  await rename(join(root, staged), join(root, "Retained.md"));
  const external = join(outside, "external.txt");
  await writeFile(external, "External bytes.");
  await symlink(external, join(root, staged));
  await writeFile(join(root, parent.relativePath), "Replacement.");
  if (started) {
    const metadataPath = join(root, ".meta", "markdown", parent.resourceId + ".json");
    const metadata = JSON.parse(await readFile(metadataPath, "utf8"));
    await writeFile(metadataPath, JSON.stringify({ ...metadata, deleted: true }));
  }
  ForestFiles.prototype.move = async function (from, to, ...args) {
    await move.call(this, from, to, ...args);
    if (this.root === root && from === staged) throw new Error("Interrupted replacement recovery");
  };
  try { await assert.rejects(ForestStore.open(root), /Interrupted replacement recovery/); }
  finally { ForestFiles.prototype.move = move; }
  const reopened = await ForestStore.open(root);
  const recovered = (await readdir(root)).find(name => name.startsWith("Parent (recovered "));
  assert.ok(recovered);
  assert.equal(await readlink(join(root, recovered)), external);
  assert.equal(await readFile(external, "utf8"), "External bytes.");
  assert.equal(await readFile(join(root, parent.relativePath), "utf8"), "Replacement.");
  if (started) await assert.rejects(reopened.readResource(child.resourceId), /deleted/);
  else {
    await reopened.readResource(child.resourceId);
    assert.ok((await reopened.explorerSnapshot()).forest.resources.find(item => item.resourceId === child.resourceId)?.parent);
  }
  await ForestStore.open(root);
  assert.equal(await readlink(join(root, recovered)), external);
});
