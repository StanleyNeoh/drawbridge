import { test, expect } from "bun:test";
import { mkdtemp, writeFile, rm, copyFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { ForestJobs } from "../conversation/forest-jobs";
import { MockProvider } from "../../providers/mock-provider";
import { ForestStore } from "../../store/forest-store";
import { emptyResearch, retrieve } from "./source-context";
import { validatedCitations } from "./citations";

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

test("only the source file is read even when a legacy request names another file", async () => {
  await withStore(async (store, root) => {
    await writeFile(join(root, "source.md"), "Source material.");
    await writeFile(join(root, "other.md"), "Unrelated material.");
    const files = (await store.snapshot()).forest.resources;
    const source = files.find(file => file.relativePath === "source.md")!;
    const other = files.find(file => file.relativePath === "other.md")!;
    const reads: string[] = [];
    const read = store.readResource.bind(store);
    store.readResource = async id => { reads.push(id); return read(id); };
    const jobs = new ForestJobs(store, new MockProvider(0));
    const receipt = await jobs.ask(source.resourceId, "Summarize.", undefined, {
      maximumSourceContext: "paragraph", resourceIds: [other.resourceId], requestWebSearch: false,
    });
    await wait(() => jobs.activeCount === 0);
    expect(reads).toEqual([source.resourceId]);
    expect(jobs.pendingPrompts).toEqual([]);
    await store.updateResearchSettings(null, { exclusions: { resourceIds: [source.resourceId], directories: [] } });
    await jobs.ask(null, "Continue.", receipt.chatId);
    await wait(() => jobs.activeCount === 0);
    expect(reads).toEqual([source.resourceId]);
  });
});

test("the model can request a public query without forest search preferences", async () => {
  await withStore(async store => {
    const queries: string[] = [];
    const jobs = new ForestJobs(store, new MockProvider(0), async query => {
      queries.push(query);
      return [{ title: "Test result", url: "https://en.wikipedia.org/?curid=123", excerpt: "An example result." }];
    });
    const receipt = await jobs.ask(null, "/suggest-search public research");
    await wait(() => jobs.activeCount === 0);
    expect(jobs.pendingPrompts).toEqual([]);
    expect(queries).toEqual(["public research"]);
    const chat = await store.readChat(receipt.chatId);
    expect(chat.turns[0].attempt.evidence?.searches).toEqual([{ query: "public research", status: "completed" }]);
    expect(chat.turns[0].attempt.evidence?.citations[0].evidenceIds).toEqual(["web-1"]);
  });
});

test("the reading guide preserves line boundaries for evidence and raw offsets for citations", async () => {
  await withStore(async (store, root) => {
    await copyFile(fileURLToPath(new URL("../../../assets/Returning to a source.pdf", import.meta.url)), join(root,"guide.pdf"));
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
    await copyFile(fileURLToPath(new URL("../../../fixtures/windows/forest/papers/mixed-scan.pdf", import.meta.url)), join(root,"paper.pdf"));
    const file = (await store.snapshot()).forest.resources[0];
    const firstPage = emptyResearch();
    await retrieve(store, firstPage, file, undefined, "resource", "paper", new AbortController().signal, { before: 0, after: 0 });
    const first = firstPage.history.sources[0];
    if (first.kind !== "local" || first.anchor.kind !== "pdf-text") throw Error("Missing PDF page");
    const quote = first.anchor.text.quote.slice(0, 12);
    const result = emptyResearch();
    await retrieve(store, result, file, { ...first.anchor, text: { from: 0, to: quote.length, quote, prefix: "", suffix: "" } },
      "resource", "paper", new AbortController().signal, { before: 0, after: 1 });
    expect(firstPage.history.skipped).toEqual([]);
    expect(result.payload[0]).toMatchObject({ text: expect.stringMatching(/^Page 1: <focus>[^<]+<\/focus>/) });
    expect(result.history.sources.length).toBeGreaterThan(0);
    expect(result.history.sources[0]).toMatchObject({ kind: "local", anchor: { kind: "pdf-text", pageIndex: 0, revision: file.revision } });
    expect(result.history.skipped.some(line => line.includes("no text layer"))).toBe(true);
    expect(validatedCitations("abc", [
      { claim: { from: 0, to: 3 }, evidenceIds: ["missing"] },
      { claim: { from: 0, to: 4 }, evidenceIds: ["source-1"] },
    ], result.history)).toEqual([]);
  });
});
