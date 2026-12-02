import { test, expect } from "bun:test";
import { mkdtemp, writeFile, rm, copyFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { ForestJobs } from "../jobs/forest-jobs";
import { MockProvider } from "../jobs/mock-provider";
import { ForestStore } from "../store/forest-store";
import { parseForestRelativePath, type ResearchScope } from "../shared/forest-contracts";
import { emptyResearch, retrieve, validatedCitations } from "./research";

async function withStore(fn: (store: ForestStore, root: string) => Promise<void>) {
  const root = await mkdtemp(join(tmpdir(), "drawbridge-evidence-"));
  try { await fn(await ForestStore.open(root), root); }
  finally { await rm(root, { recursive: true, force: true }); }
}

async function wait(check: () => boolean) {
  const deadline = Date.now() + 4500;
  while (!check() && Date.now() < deadline) await Bun.sleep(5);
  expect(check()).toBe(true);
}

test("permission checks precede resource reads, grants carry only in one tree, exclusions and revocation take precedence", async () => {
  await withStore(async (store, root) => {
    await writeFile(join(root, "notes.md"), "First paragraph.\n\nAn authorized excerpt.");
    const resource = (await store.snapshot()).forest.resources[0];
    const scope: ResearchScope = { maximumSourceContext: "paragraph", resourceIds: [resource.resourceId], requestWebSearch: false };
    const reads: string[] = [];
    const read = store.readResource.bind(store);
    store.readResource = async id => { reads.push(id); return read(id); };
    const jobs = new ForestJobs(store, new MockProvider(0));
    const receipt = await jobs.ask(null, "Use the excerpt", undefined, scope);
    await wait(() => jobs.pendingPrompts.length === 1);
    expect(reads).toEqual([]);
    jobs.decide(jobs.pendingPrompts[0].id, { kind: "tree" });
    await wait(() => jobs.activeCount === 0);
    expect(reads).toEqual([resource.resourceId]);
    const chat = await store.readChat(receipt.chatId);
    expect(chat.turns[0].attempt.evidence?.sources[0]).toMatchObject({ kind: "local", lines: [3,3] });
    await jobs.ask(null, "Same tree", chat.id, scope);
    await wait(() => jobs.activeCount === 0);
    expect(reads).toHaveLength(2);
    await jobs.ask(null, "Different tree", undefined, scope);
    await wait(() => jobs.pendingPrompts.length === 1);
    jobs.decide(jobs.pendingPrompts[0].id, { kind: "deny" });
    await wait(() => jobs.activeCount === 0);
    await store.updateResearchSettings(null, { exclusions: { directories: [parseForestRelativePath("notes.md")], resourceIds: [] } });
    await jobs.ask(null, "Excluded", chat.id, scope);
    await wait(() => jobs.activeCount === 0);
    expect(reads).toHaveLength(2);
    await store.updateResearchSettings(null, { exclusions: { directories: [], resourceIds: [] } });
    await store.updateResearchSettings(chat.treeId, {}, true);
    await jobs.ask(null, "Grant revoked", chat.id, scope);
    await wait(() => jobs.pendingPrompts.length === 1);
    jobs.decide(jobs.pendingPrompts[0].id, { kind: "deny" });
    await wait(() => jobs.activeCount === 0);
    expect(reads).toHaveLength(2);
  });
});

test("web transport receives only the approved query, repeated searches prompt again, and automatic overrides run directly", async () => {
  await withStore(async store => {
    const queries: string[] = [];
    const jobs = new ForestJobs(store, new MockProvider(0), async query => {
      queries.push(query);
      return [{ title: "Test result", url: "https://en.wikipedia.org/?curid=123", excerpt: "An example result." }];
    });
    const scope: ResearchScope = { maximumSourceContext: "passage", resourceIds: [], requestWebSearch: true };
    const receipt = await jobs.ask(null, "Private original wording", undefined, scope);
    await wait(() => jobs.pendingPrompts.length === 1);
    expect(queries).toEqual([]);
    jobs.decide(jobs.pendingPrompts[0].id, { kind: "web", query: "public edited query" });
    await wait(() => jobs.activeCount === 0);
    expect(queries).toEqual(["public edited query"]);
    const chat = await store.readChat(receipt.chatId);
    expect(chat.turns[0].attempt.evidence?.searches).toEqual([{ query: "public edited query", status: "completed" }]);
    expect(chat.turns[0].attempt.evidence?.citations[0].evidenceIds).toEqual(["web-1"]);
    await jobs.ask(null, "public edited query", chat.id, scope);
    await wait(() => jobs.pendingPrompts.length === 1);
    jobs.decide(jobs.pendingPrompts[0].id, { kind: "deny" });
    await wait(() => jobs.activeCount === 0);
    expect(queries).toHaveLength(1);
    await store.updateResearchSettings(chat.treeId, { webSearch: "automatic" });
    await jobs.ask(null, "/suggest-search public research", chat.id);
    await wait(() => jobs.activeCount === 0);
    expect(queries).toEqual(["public edited query", "public research"]);
  });
});

test("the reading guide preserves line boundaries for evidence and raw offsets for citations", async () => {
  await withStore(async (store, root) => {
    await copyFile(fileURLToPath(new URL("../../assets/Returning to a source.pdf", import.meta.url)), join(root,"guide.pdf"));
    const file = (await store.snapshot()).forest.resources[0];
    const result = emptyResearch();
    await retrieve(store, result, file, undefined, "resource", "", new AbortController().signal);
    const source = result.history.sources[0];
    if (source.kind !== "local" || source.anchor.kind !== "pdf-text") throw Error("Missing passage");
    expect(source.excerpt).toMatch(/METHODS\s+Returning/);
    expect(source.excerpt).toMatch(/before\s+rain/);
    expect(result.payload[0]).toMatchObject({kind:"text",text:source.excerpt});
    expect(source.anchor.text.quote).toContain("beforerain");
    expect(source.anchor.text.to - source.anchor.text.from).toEqual(source.anchor.text.quote.length);
  });
});

test("PDF retrieval records exact page spans and distinguishes image-only pages", async () => {
  await withStore(async (store, root) => {
    await copyFile(fileURLToPath(new URL("../../fixtures/windows/forest/papers/mixed-scan.pdf", import.meta.url)), join(root,"paper.pdf"));
    const file = (await store.snapshot()).forest.resources[0];
    const result = emptyResearch();
    await retrieve(store, result, file, undefined, "resource", "paper", new AbortController().signal);
    expect(result.history.sources.length).toBeGreaterThan(0);
    expect(result.history.sources[0]).toMatchObject({ kind: "local", anchor: { kind: "pdf-text", pageIndex: 0, revision: file.revision } });
    expect(result.history.skipped.some(line => line.includes("no text layer"))).toBe(true);
    expect(validatedCitations("abc", [
      { claim: { from: 0, to: 3 }, evidenceIds: ["missing"] },
      { claim: { from: 0, to: 4 }, evidenceIds: ["source-1"] },
    ], result.history)).toEqual([]);
  });
});
