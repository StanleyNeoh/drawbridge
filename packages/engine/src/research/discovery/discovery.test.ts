import workspaceLocations from "../../../configs/workspace-locations.json" with { type: "json" };
import assert from "node:assert/strict";
import { test } from "bun:test";
import { cp, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { ForestStore } from "../../store/forest-store";
import { ForestFiles } from "../../store/files";
import { ForestDiscovery } from "./forest-discovery";
import { projectForestDiscovery } from "./projection";
import { projectForestSearch } from "./search";
import { ConversationJobs } from "../../jobs/conversation-attempts";
import { MockModel } from "../../providers/mock/protocol/model";
import { setTimeout as delay } from "node:timers/promises";
import type { ChatProviderAnswer, ProviderReply } from "../../shared/provider-contracts";

const fixture = fileURLToPath(new URL("../../../" + workspaceLocations.fixtures.portable + "/", import.meta.url));

test("Search reuses reconciled sources, orders concurrent writes, and refreshes externally edited Conversations", async () => {
  const root = await mkdtemp(join(await realpath(tmpdir()), "drawbridge-search-projection-"));
  const read = ForestFiles.prototype.read;
  const write = ForestFiles.prototype.write;
  const release = Promise.withResolvers<void>();
  try {
    await cp(fixture, root, { recursive: true });
    const store = await ForestStore.open(root);
    const { chats } = await store.explorerSnapshot();
    const discovery = new ForestDiscovery(store);
    const conversation = chats[0];
    let sourceReads = 0, conversationReads = 0;
    ForestFiles.prototype.read = async function(name) {
      const data = await read.call(this, name);
      if (this.root === root) {
        if (!name.startsWith(".meta/") && /\.(?:md|markdown|pdf)$/i.test(name)) sourceReads++;
        if (/^\.meta\/conversation\/[0-9a-f-]+\.json$/.test(name)) conversationReads++;
      }
      return data;
    };
    await Promise.all([discovery.search("growth", "", "", false), discovery.search("wealth", "", "", false)]);
    assert.equal(conversationReads, chats.length);
    await discovery.search("capital", "", "", false);
    assert.equal(conversationReads, chats.length);
    assert.equal(sourceReads, 0);
    const path = `.meta/conversation/${conversation.id}.json`;
    const entered = Promise.withResolvers<void>();
    ForestFiles.prototype.write = async function(name, ...args) {
      if (this.root === root && name === path) { entered.resolve(); await release.promise; }
      return write.call(this, name, ...args);
    };
    const changing = store.updateChatDetails(conversation.id, "Saved while searching", undefined);
    await entered.promise;
    const queued = discovery.search("Saved while searching", "", "Chat title", false);
    release.resolve();
    await changing;
    assert.deepEqual((await queued).map(match => match.target), [conversation.id]);
    assert.equal(sourceReads, 0);
    const record = await store.readChat(conversation.id);
    record.label = "Renamed externally";
    await writeFile(join(root, path), JSON.stringify(record));
    assert.equal((await discovery.search("Renamed externally", "", "Chat title", false)).length, 0);
    await store.explorerSnapshot();
    assert.deepEqual((await discovery.search("Renamed externally", "", "Chat title", false)).map(match => match.target), [conversation.id]);
  } finally {
    release.resolve();
    ForestFiles.prototype.read = read;
    ForestFiles.prototype.write = write;
    await rm(root, { recursive: true, force: true });
  }
}, 20_000);

test("nested branch Markdown Documents, derived search, map edges and library folders survive forest copies", async () => {
  const temporary = await realpath(tmpdir());
  const parent = await mkdtemp(join(temporary, "drawbridge-discovery-"));
  try {
    const root = join(parent, "Original");
    await cp(fixture, root, { recursive: true });
    const store = await ForestStore.open(root);
    const service = new ForestDiscovery(store);
    const before = await store.snapshot();
    const nested = before.chats.find(chat => chat.label === "Zero wealth")!;
    const originalJobs = new ConversationJobs(store, new MockModel(0));
    const makeMarkdown = async (command: string) => {
      const receipt = await originalJobs.sendQuestion({ target: { kind: "continue", chatId: nested.id }, question: command },
        undefined, { confirmPublication: async () => true });
      while (originalJobs.activeCount) await delay(10);
      return (await store.readChat(receipt.chatId)).turns.at(-1)!.attempt;
    };
    const created = await makeMarkdown('Create a Markdown document titled "Growth, loss and zero wealth" and link back.');
    if (created.status !== "completed" || !created.markdownFile) throw new Error("Markdown Document was not saved");
    const file = created.markdownFile;
    const content = await readFile(join(root, file.relativePath), "utf8");
    assert.match(content, /Open conversation\]\(drawbridge:chat\//);
    assert.match(content, /Conversation summary \(unverified\)/);
    assert.match(content, /factor of one and multiply it by zero/);
    assert.match(content, /After losing the full stake, wealth is zero/);
    assert.doesNotMatch(content, /## Saved source/);
    assert.doesNotMatch(content, /Expected log growth/);
    assert.doesNotMatch(content, /drawdown constraint/);
    const duplicate = await makeMarkdown('Create a Markdown document titled "Growth, loss and zero wealth".');
    assert.equal(duplicate.status, "completed");
    if (duplicate.status === "completed") assert.notEqual(duplicate.markdownFile?.relativePath, file.relativePath);
    assert.equal(await readFile(join(root, file.relativePath), "utf8"), content);
    const entered = Promise.withResolvers<void>();
    const response = Promise.withResolvers<ProviderReply<ChatProviderAnswer>>();
    const cancellable = new ConversationJobs(store, { async answer() {
      entered.resolve();
      return response.promise;
    } });
    const canceled = await cancellable.sendQuestion({ target: { kind: "continue", chatId: nested.id }, question: 'Create a Markdown document titled "Canceled".' });
    await entered.promise;
    await cancellable.cancel(canceled.attemptId);
    response.resolve({ status: "completed", answer: { text: "", citations: [], research: {
      answerMarkdown: "", localCitations: [], toolCalls: [{ name: "create_markdown_file", title: "Late sheet", markdown: "Late response." }],
    } } });
    while (cancellable.activeCount) await delay(10);
    assert.equal((await store.readChat(nested.id)).turns.at(-1)!.attempt.status, "canceled");
    await assert.rejects(readFile(join(root, "Late sheet.md")), { code: "ENOENT" });
    await service.organizeTree(nested.treeId, "My title", "Reading/Statistics");
    await Promise.all([service.prepareLibrary(), service.prepareLibrary()]);
    const copy = join(parent, "Copied");
    await cp(root, copy, { recursive: true });
    const reopened = await ForestStore.open(copy);
    const session = await reopened.snapshot();
    const tree = session.forest.trees.find(tree => tree.id === nested.treeId)!;
    assert.equal(tree.title, "My title");
    assert.equal(tree.libraryFolder, "Reading/Statistics");
    assert.ok(tree.root.kind === "markdown" && tree.root.relativePath === "readings/growth-strategy.md");
    assert.equal(session.forest.trees.length, before.forest.trees.length);
    const links = await new ForestDiscovery(reopened).cheatsheetLinks();
    const graph = projectForestDiscovery(session).graph(links);
    assert.ok(graph.edges.some(edge => edge.source === nested.id && edge.target === file.resourceId && edge.label === "Unanchored reference"));
    assert.ok(graph.edges.some(edge => edge.source === nested.id && edge.target === file.resourceId && edge.label === "Cheat sheet"));
    assert.ok(graph.edges.some(edge => edge.target === nested.id && edge.label === "Anchored reference" && edge.anchor?.kind === "chat-text"));
    const search = projectForestSearch(session);
    const hits = search("factor of one", tree.root.resourceId, "Answer");
    assert.equal(hits.length, 1);
    assert.equal(hits[0].target, nested.id);
    assert.ok(hits[0].anchor?.kind === "chat-text" && hits[0].anchor.text.quote === "factor of one");
    assert.equal(search("factor of one", "", "", true).length, 0);
    assert.ok(search("My title").some(match => match.kind === "Library title"));
    const question = session.chats.find(chat => chat.id === nested.id)!.turns[0].question;
    assert.ok(search(question.text, "", "Opening question").some(match => match.target === nested.id));
    const jobs = new ConversationJobs(reopened, new MockModel(0));
    const receipt = await jobs.sendQuestion({ target: { kind: "document", resourceId: file.resourceId }, question: "How does the cheatsheet explain growth?" });
    while (jobs.activeCount) await delay(10);
    const independent = await reopened.readChat(receipt.chatId);
    assert.notEqual(independent.treeId, nested.treeId);
    assert.deepEqual(independent.reference, { parent: { kind: "markdown", id: file.resourceId } });
    assert.ok(projectForestDiscovery(await reopened.snapshot()).graph(links).edges.some(edge =>
      edge.source === file.resourceId && edge.target === independent.id && edge.label === "Unanchored reference"));
    const newTree = await reopened.readTree(independent.treeId);
    assert.ok(newTree.root.kind === "markdown" && newTree.root.resourceId === file.resourceId);
    const library = new ForestDiscovery(reopened);
    // Allow the manual edit to commit after suggestions are read and before the generated title commits.
    const updateTree = reopened.updateTree.bind(reopened);
    let interleave = true;
    reopened.updateTree = async (id, update) => {
      if (id === newTree.id && interleave) {
        interleave = false;
        await library.organizeTree(id, "Manually named", "Cheatsheets");
      }
      return updateTree(id, update);
    };
    await library.prepareLibrary();
    assert.equal((await reopened.readTree(newTree.id)).title, "Manually named");
  } finally {
    const resolved = await realpath(parent);
    assert.equal(dirname(resolved), temporary); assert.ok(basename(resolved).startsWith("drawbridge-discovery-"));
    await rm(resolved, { recursive: true, force: true });
  }
});

test("discovery rebuilds after a failed link read and follows moved records and changed References in a copied Forest", async () => {
  const temporary = await realpath(tmpdir());
  const folder = await mkdtemp(join(temporary, "drawbridge-discovery-"));
  try {
    const root = join(folder, "Original");
    await cp(fixture, root, { recursive: true });
    const store = await ForestStore.open(root);
    const original = await store.snapshot();
    const source = original.forest.resources.find(file => file.relativePath === "readings/growth-strategy.md")!;
    const sheet = original.forest.resources.find(file => file.relativePath === "cheatsheets/growth.md")!;
    const nested = original.chats.find(chat => chat.label === "Zero wealth")!;
    const first = projectForestDiscovery(original).entry(nested.treeId)!.libraryTarget;
    const discovery = new ForestDiscovery(store);
    await discovery.organizeTree(nested.treeId, "Growth research", "Reading/Notes");
    await store.moveEntry("readings", "cheatsheets", "folder");
    const change = { node: { kind: "markdown", id: sheet.resourceId }, parent: { kind: "markdown", id: source.resourceId } } as const;
    await store.confirmParentChange(change, (await store.previewParentChange(change)).version);

    const copy = join(folder, "Copied");
    await cp(root, copy, { recursive: true });
    const reopened = await ForestStore.open(copy);
    const snapshot = await reopened.explorerSnapshot();
    const manifestPath = join(copy, ".meta/forest.json");
    const manifest = await readFile(manifestPath);
    const sheetPath = join(copy, "cheatsheets/growth.md");
    const sheetContents = await readFile(sheetPath);
    const copiedDiscovery = new ForestDiscovery(reopened);
    const projection = projectForestDiscovery(snapshot);
    const read = ForestFiles.prototype.read;
    ForestFiles.prototype.read = async function(name) {
      if (this.root === copy && name === "cheatsheets/growth.md") throw new Error("Temporary Markdown read failure");
      return read.call(this, name);
    };
    let failedLinks;
    try { failedLinks = await copiedDiscovery.cheatsheetLinks(); }
    finally { ForestFiles.prototype.read = read; }
    assert.ok(!failedLinks.some(link => link.resourceId === sheet.resourceId));
    const links = await copiedDiscovery.cheatsheetLinks();
    assert.ok(links.some(link => link.resourceId === sheet.resourceId && link.chatId === nested.id));
    const graph = projection.graph(links);
    assert.ok(graph.nodes.some(node => node.id === source.resourceId && node.label === "cheatsheets/readings/growth-strategy.md"));
    assert.deepEqual(graph.edges.filter(edge => edge.target === sheet.resourceId), [
      { source: source.resourceId, target: sheet.resourceId, label: "Unanchored reference", anchor: undefined },
      { source: nested.id, target: sheet.resourceId, label: "Cheat sheet" },
    ]);
    const library = projection.entry(nested.treeId)!;
    assert.equal(library.libraryTarget, first);
    assert.equal(library.tree.libraryFolder, "Reading/Notes");
    assert.ok(library.tree.root.kind === "markdown" && library.tree.root.relativePath === "cheatsheets/readings/growth-strategy.md");
    assert.equal(projection.currentFile(nested.id), source.resourceId);
    const matches = await copiedDiscovery.search("Growth research", source.resourceId, "Library title", false);
    assert.equal(matches.length, 1);
    assert.equal(matches[0].treeId, library.tree.id);
    assert.equal(matches[0].target, source.resourceId);
    assert.deepEqual(await readFile(manifestPath), manifest);
    assert.deepEqual(await readFile(sheetPath), sheetContents);
  } finally {
    const resolved = await realpath(folder);
    assert.equal(dirname(resolved), temporary); assert.ok(basename(resolved).startsWith("drawbridge-discovery-"));
    await rm(resolved, { recursive: true, force: true });
  }
}, 20_000);

test("Search includes standalone Markdown by path and revision, pages common hits, and excludes completed deletions", async () => {
  const root = await mkdtemp(join(await realpath(tmpdir()), "drawbridge-document-search-"));
  try {
    const path = join(root, "standalone.md");
    await writeFile(path, "First unique passage. " + "word ".repeat(251));
    const store = await ForestStore.open(root);
    const discovery = new ForestDiscovery(store);
    const first = (await store.explorerSnapshot()).forest.resources[0];
    const byName = await discovery.search("standalone.md", "", "", false);
    assert.equal(byName.length, 1);
    assert.equal(byName[0].target, first.resourceId);
    const [hit] = await discovery.search("unique passage", first.resourceId, "Markdown", false);
    assert.ok(hit.anchor?.kind === "markdown-text" && hit.anchor.revision === first.revision);
    assert.equal(hit.anchor.text.from, 6);
    assert.equal(hit.anchor.text.quote, "unique passage");
    const page = (offset: number) => discovery.search("word", "", "Markdown", false, offset);
    const pages = await Promise.all([page(0), page(100), page(200)]);
    assert.deepEqual(pages.map(page => page.length), [101, 101, 51]);
    const starts = pages.flatMap(page => page.slice(0, 100)).map(hit => hit.anchor?.kind === "markdown-text" && hit.anchor.text.from);
    assert.equal(new Set(starts).size, 251);
    await store.writeMarkdown(first.resourceId, first.revision, "Changed locally");
    assert.equal((await discovery.search("unique passage", "", "", false)).length, 0);
    assert.equal((await discovery.search("Changed locally", "", "", false)).length, 1);
    await writeFile(path, "Changed externally");
    await store.explorerSnapshot();
    assert.equal((await discovery.search("Changed externally", "", "", false)).length, 1);
    const plan = await store.planEntryDeletion(first.relativePath, "file");
    await store.deleteEntry(first.relativePath, "file", plan.version);
    await writeFile(path, "Replacement.");
    const snapshot = await store.explorerSnapshot();
    const projection = projectForestDiscovery(snapshot);
    assert.equal(projection.files.length, 1);
    assert.notEqual(projection.files[0].id, first.resourceId);
    assert.equal(projection.graph([]).nodes.some(file => file.id === first.resourceId), false);
    assert.equal((await discovery.search("standalone", "", "", true)).length, 0);
    await rm(path);
    const offline = projectForestDiscovery(await store.explorerSnapshot());
    assert.equal(offline.files.length, 1);
    assert.equal(offline.files[0].unavailable, true);
    assert.equal((await discovery.search("standalone", "", "", true)).length, 1);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("link lookup uses one Forest scan and invalidates changed Markdown and removed targets", async () => {
  const root = await mkdtemp(join(await realpath(tmpdir()), "drawbridge-link-reads-"));
  const read = ForestFiles.prototype.read;
  try {
    const store = await ForestStore.open(root);
    const jobs = new ConversationJobs(store, new MockModel(0));
    const { chatId } = await jobs.sendQuestion({ target: { kind: "standalone" }, question: "Research" });
    await jobs.settled();
    const link = "[Open](drawbridge:chat/" + chatId + ")";
    for (let i = 0; i < 24; i++) await writeFile(join(root, i + ".md"), i ? "Ordinary" : link);
    const discovery = new ForestDiscovery(store);
    const snapshot = await store.explorerSnapshot();
    const source = snapshot.forest.resources.find(file => file.relativePath === "0.md")!;
    let reads = 0;
    ForestFiles.prototype.read = async function(name) {
      if (this.root === root && name.startsWith(".meta/markdown/")) reads++;
      return read.call(this, name);
    };
    assert.deepEqual(await discovery.cheatsheetLinks(), [{ resourceId: source.resourceId, chatId }]);
    assert.ok(reads <= 24 * 3, "metadata reads should scale linearly, got " + reads);
    await store.writeMarkdown(source.resourceId, source.revision, "No links.");
    assert.deepEqual(await discovery.cheatsheetLinks(), []);
    await writeFile(join(root, source.relativePath), link);
    assert.deepEqual(await discovery.cheatsheetLinks(), [{ resourceId: source.resourceId, chatId }]);
  } finally {
    ForestFiles.prototype.read = read;
    await rm(root, { recursive: true, force: true });
  }
}, 20_000);
