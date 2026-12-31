import { expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { WebResearchJobs } from "../../src/jobs/web-research";
import { WebResearchRecords } from "../../src/store/web-research-records";
import { modelSettings } from "../../src/host/services/provider";
import { ModelCallHistory } from "../../src/host/services/provider-traffic/history";
import { MockModel } from "../../src/providers/mock/protocol/model";

const page = "https://example.com/paper";
const hit = { url: page, title: "Paper", snippet: "A published result", summary: "A longer result", site_name: "Example" };
const key = "research-fixture-key";
const storage = { isEncryptionAvailable: () => true, encryptString: () => Buffer.from("encrypted"), decryptString: () => key };

test("canceling all web research waits for active work to settle", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "drawbridge-web-job-"));
  const started = Promise.withResolvers<AbortSignal>();
  const release = Promise.withResolvers<void>();
  const records = new WebResearchRecords(root);
  const research = new WebResearchJobs(records, {
    async search(_revision, _value, signal) {
      started.resolve(signal);
      await release.promise;
      return [hit];
    },
    async fetch() { throw new Error("Unexpected fetch"); },
  }, () => 0);
  const result = research.run(0, randomUUID(), { kind: "search", query: "paper" })
    .then(() => undefined, (error: unknown) => error);
  try {
    const signal = await started.promise;
    let drained = false;
    const cancellation = research.cancelAll().then(() => { drained = true; });
    expect(signal.aborted).toBe(true);
    await new Promise(resolve => setImmediate(resolve));
    expect(drained).toBe(false);
    expect(research.activeCount).toBe(1);
    release.resolve();
    await cancellation;
    expect(await result).toEqual(expect.objectContaining({ message: "Web research canceled." }));
    expect(research.activeCount).toBe(0);
    expect(await records.list()).toEqual([]);
  } finally {
    release.resolve();
    await result;
    await rm(root, { recursive: true, force: true });
  }
});

test("canceling web research during record lookup stops dispatch and releases the request ID", async () => {
  const started = Promise.withResolvers<void>();
  const lookup = Promise.withResolvers<boolean>();
  let dispatched = 0;
  const research = new WebResearchJobs({
    has() { started.resolve(); return lookup.promise; },
    async read() { throw new Error("Unexpected record read"); },
    async save() {},
  }, {
    async search() { dispatched++; return [hit]; },
    async fetch() { throw new Error("Unexpected fetch"); },
  }, () => 0);
  const id = randomUUID();
  const request = { kind: "search", query: "paper" };
  const result = research.run(0, id, request).catch(error => error);
  try {
    await started.promise;
    const drained = research.cancelAll();
    lookup.resolve(false);
    await drained;
    expect(await result).toBeInstanceOf(Error);
    expect(dispatched).toBe(0);
    expect(research.activeCount).toBe(0);
    await expect(research.run(0, id, request)).resolves.toMatchObject({ id });
    expect(dispatched).toBe(1);
  } finally {
    lookup.resolve(false);
    await result;
  }
});

test("explicit search and fetch are fixed-origin, portable, and keep result provenance", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "drawbridge-web-research-"));
  try {
    await mkdir(path.join(root, ".meta"));
    const requests: { url: string; body: unknown }[] = [];
    const host = modelSettings(root, new MockModel(), storage, async (url, init) => {
      expect(init.method).toBe("POST");
      expect(init.redirect).toBe("error");
      expect(new Headers(init.headers).get("authorization")).toBe("Bearer " + key);
      requests.push({ url, body: JSON.parse(String(init.body)) });
      return url.endsWith("/search") ? Response.json({ results: [hit] }) : Response.json({ title: "Paper", content: "# Evidence\n" });
    });
    await host.configure("deepseek-flash", key);
    const { revision } = host.filesAccount();
    const provider = host.webResearch(root);
    const records = new WebResearchRecords(root);
    const research = new WebResearchJobs(records, provider, () => revision);
    const searchId = randomUUID();
    const fetchId = randomUUID();
    expect(await records.list()).toEqual([]);
    const found = await research.run(revision, searchId, { kind: "search", query: "  research site:example.com  ", count: 5 });
    expect(found).toMatchObject({
      id: searchId, kind: "search", query: "research site:example.com",
      hits: [{ url: page, title: "Paper", snippet: hit.snippet, summary: hit.summary, site: "Example" }],
    });
    await expect(research.run(revision, searchId, { kind: "search", query: "Same request ID" })).rejects.toThrow("already completed");
    await expect(research.run(revision, randomUUID(), { kind: "fetch", url: "https://example.com/other", searchId }))
      .rejects.toThrow("not in the selected search");
    const fetched = await research.run(revision, fetchId, { kind: "fetch", url: page, searchId });
    expect(fetched).toMatchObject({ kind: "fetch", url: page, markdown: "# Evidence\n", search: { id: searchId, query: "research site:example.com" } });
    expect(requests).toEqual([
      { url: "https://api.deepseek.com/v1/tools/search", body: { query: "research site:example.com", count: 5, need_content: false } },
      { url: "https://api.deepseek.com/v1/tools/fetch", body: { url: page } },
    ]);
    expect(await readFile(path.join(root, ".meta/web-research", fetchId + ".json"), "utf8")).not.toContain("Bearer");
    const traffic = new ModelCallHistory(undefined, root);
    const summaries = await traffic.list(root);
    expect(summaries).toHaveLength(2);
    expect(summaries).toMatchObject([
      { endpoint: "v1/tools/fetch", feature: "Web research", status: "completed", scope: "forest" },
      { endpoint: "v1/tools/search", feature: "Web research", status: "completed", scope: "forest" },
    ]);
    expect(await traffic.read(summaries[0].id, root)).toMatchObject({
      request: { body: { kind: "json", data: { url: page } } },
      response: { body: { kind: "json", data: { title: "Paper", content: "# Evidence\n" } } },
    });
    await traffic.clear(root);
    expect(await traffic.list(root)).toEqual([]);
    const reopened = new WebResearchRecords(root);
    expect(await reopened.read(fetchId)).toEqual(fetched);
    expect(await reopened.source(searchId, page)).toBe(page);
    expect(await reopened.source(fetchId, page)).toBe(page);
    await expect(reopened.source(fetchId, "file:///not-in-record")).rejects.toThrow("URL is unavailable");
    expect((await reopened.list()).map(item => item.id).sort()).toEqual([searchId, fetchId].sort());
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("invalid inputs, provider errors, cancellations, and credential changes publish no research record", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "drawbridge-web-research-cancel-"));
  const other = await mkdtemp(path.join(tmpdir(), "drawbridge-web-research-other-"));
  try {
    await mkdir(path.join(root, ".meta"));
    let incoming: (answer: Response) => void = () => {};
    let notify: () => void = () => {};
    let requests = 0;
    let lastSignal: AbortSignal | null | undefined;
    const host = modelSettings(root, new MockModel(), storage, async (_url, init) => {
      requests += 1;
      lastSignal = init.signal;
      return new Promise(resolve => { incoming = resolve; notify(); });
    });
    await host.configure("deepseek-flash", key);
    const revision = () => host.filesAccount().revision;
    const records = new WebResearchRecords(root);
    const research = new WebResearchJobs(records, host.webResearch(root), revision);
    await expect(research.run(revision(), randomUUID(), { kind: "fetch", url: "https://test:secret@example.com" })).rejects.toThrow("valid query or HTTP");
    await expect(research.run(revision(), randomUUID(), { kind: "search", query: "x".repeat(129) })).rejects.toThrow("valid query");
    expect(requests).toBe(0);
    const failures = [
      { label: "rate limit", reason: "file request", response: () => new Response("hidden raw error", {
        status: 429, headers: { "Content-Type": "text/plain" },
      }) },
      { label: "cancel", reason: "canceled", response: () => Response.json({ results: [hit] }) },
      { label: "rotation", reason: "credential changed", response: () => Response.json({ results: [hit] }) },
    ];
    for (const failure of failures) {
      const started = new Promise<void>(resolve => { notify = resolve; });
      const id = randomUUID();
      const result = Promise.allSettled([research.run(revision(), id, { kind: "search", query: "test" })]);
      await started;
      if (failure.label === "cancel") research.cancel(id);
      if (failure.label === "rotation") host.clearKey("deepseek");
      if (failure.label !== "rate limit") expect(lastSignal?.aborted).toBe(true);
      incoming(failure.response());
      const resultMessage = failure.label === "rate limit" ? "web request limit" : failure.reason;
      expect(await result).toEqual([
        { status: "rejected", reason: expect.objectContaining({ message: expect.stringContaining(resultMessage) }) },
      ]);
      expect(await records.list()).toEqual([]);
    }
    expect(research.activeCount).toBe(0);
    const calls = await host.history.list(root);
    expect(calls).toMatchObject([
      { status: "canceled" }, { status: "canceled" }, { status: "failed" },
    ]);
    expect(await host.history.read(calls[2].id, root)).toMatchObject({
      response: { status: 429, body: { kind: "text", text: "hidden raw error" } },
    });
    expect(await host.history.list(other)).toEqual([]);
    expect(await host.history.list()).toEqual([]);
  } finally {
    await rm(root, { recursive: true, force: true });
    await rm(other, { recursive: true, force: true });
  }
});
