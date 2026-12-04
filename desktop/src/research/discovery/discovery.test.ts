import assert from "node:assert/strict";
import { test } from "bun:test";
import { cp, mkdtemp, readFile, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { ForestStore } from "../../store/forest-store";
import { DiscoveryService } from "./service";
import { parseRasterise } from "../writing/cheatsheet";
import { forestGraph, searchForest } from "./index-data";
import { ForestJobs } from "../conversation/forest-jobs";
import { MockProvider } from "../../providers/mock-provider";
import { setTimeout as delay } from "node:timers/promises";
import type { ChatProviderAnswer, ProviderReply } from "../../shared/provider-contracts";

const fixture = fileURLToPath(new URL("../../../fixtures/portable-forest/", import.meta.url));
test("nested branch cheatsheets, derived search, map edges and library folders survive forest copies", async () => {
  const temporary = await realpath(tmpdir());
  const parent = await mkdtemp(join(temporary, "drawbridge-discovery-"));
  try {
    const root = join(parent, "Original");
    await cp(fixture, root, { recursive: true });
    const store = await ForestStore.open(root);
    const service = new DiscoveryService(store);
    const before = await store.snapshot();
    const nested = before.chats.find(chat => chat.label === "Zero wealth")!;
    const originalJobs = new ForestJobs(store, new MockProvider(0));
    const makeCheatsheet = async (command: string) => {
      const receipt = await originalJobs.ask(null, command, nested.id);
      while (originalJobs.activeCount) await delay(10);
      return (await store.readChat(receipt.chatId)).turns.at(-1)!.attempt;
    };
    const created = await makeCheatsheet("/rasterise Growth, loss and zero wealth as cheatsheets/zero.md");
    if (created.status !== "completed" || !created.cheatsheet) throw new Error("Cheatsheet was not saved");
    const file = created.cheatsheet;
    const content = await readFile(join(root, file.relativePath), "utf8");
    assert.match(content, /Open conversation\]\(drawbridge:chat\//);
    assert.match(content, /Conversation summary \(unverified\)/);
    assert.match(content, /factor of one and multiply it by zero/);
    assert.match(content, /After losing the full stake, wealth is zero/);
    assert.doesNotMatch(content, /Expected log growth compares compounded wealth|## Saved source/);
    assert.doesNotMatch(content, /drawdown constraint/);
    assert.equal((await makeCheatsheet("/rasterise Another as cheatsheets/zero.md")).status, "failed");
    assert.equal(await readFile(join(root, file.relativePath), "utf8"), content);
    const entered = Promise.withResolvers<void>();
    const response = Promise.withResolvers<ProviderReply<ChatProviderAnswer>>();
    const cancellable = new ForestJobs(store, { propose: new MockProvider(0).propose, async answer() {
      entered.resolve();
      return response.promise;
    } });
    const canceled = await cancellable.ask(null, "/rasterise Growth as cheatsheets/canceled.md", nested.id);
    await entered.promise;
    await cancellable.cancel(canceled.attemptId);
    response.resolve({ status: "completed", answer: { text: "", citations: [], research: {
      answerMarkdown: "", localCitations: [], toolCalls: [{ name: "create_markdown_file", title: "Late sheet", markdown: "Late response." }],
    } } });
    while (cancellable.activeCount) await delay(10);
    assert.equal((await store.readChat(nested.id)).turns.at(-1)!.attempt.status, "canceled");
    await assert.rejects(readFile(join(root, "cheatsheets", "canceled.md")), { code: "ENOENT" });
    assert.throws(() => parseRasterise("/rasterise Escape as ../unsafe.md"));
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
    const links = await new DiscoveryService(reopened).cheatsheetLinks();
    const graph = forestGraph(session, links);
    assert.ok(graph.edges.some(edge => edge.source === nested.id && edge.target === file.resourceId && edge.label === "Cheat sheet"));
    assert.ok(graph.edges.some(edge => edge.target === nested.id && edge.label === "Anchored reference" && edge.anchor?.kind === "chat-text"));
    const hits = searchForest(session, "factor of one", tree.root.resourceId, "Answer");
    assert.equal(hits.length, 1);
    assert.equal(hits[0].target, nested.id);
    assert.ok(hits[0].anchor?.kind === "chat-text" && hits[0].anchor.text.quote === "factor of one");
    assert.equal(searchForest(session, "factor of one", "", "", true).length, 0);
    assert.ok(searchForest(session, "My title").some(match => match.kind === "Library title"));
    const question = session.chats.find(chat => chat.id === nested.id)!.turns[0].question;
    assert.ok(searchForest(session, question.text, "", "Opening question").some(match => match.target === nested.id));
    const jobs = new ForestJobs(reopened, new MockProvider(0));
    const receipt = await jobs.ask(file.resourceId, "How does the cheatsheet explain growth?");
    while (jobs.activeCount) await delay(10);
    const independent = await reopened.readChat(receipt.chatId);
    assert.notEqual(independent.treeId, nested.treeId);
    assert.deepEqual(independent.reference, { parent: { kind: "markdown", id: file.resourceId } });
    assert.ok(forestGraph(await reopened.snapshot(), links).edges.some(edge =>
      edge.source === file.resourceId && edge.target === independent.id && edge.label === "Unanchored reference"));
    const newTree = await reopened.readTree(independent.treeId);
    assert.ok(newTree.root.kind === "markdown" && newTree.root.resourceId === file.resourceId);
    const library = new DiscoveryService(reopened);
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
