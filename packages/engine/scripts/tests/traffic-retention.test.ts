import { expect, test } from "bun:test";
import { mkdtemp, readdir, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ModelCallHistory } from "../../src/host/services/provider-traffic/history";
import { TrafficStore } from "../../src/host/services/provider-traffic/traffic-store";
import { ForestFiles } from "../../src/store/files";
import type { ModelCall } from "../../src/shared/model-calls";

test("traffic trims the oldest completed records by count and bytes across restarts", async () => {
  const root = await mkdtemp(join(tmpdir(), "drawbridge-retention-"));
  try {
    const history = (bytes: number) => new TrafficStore(Promise.resolve(new ForestFiles(root)), true, () => {}, { records: 3, bytes });
    const store = history(10_000);
    const record = (id: string): ModelCall => ({ id, startedAt: Date.now(), scope: "forest", provenance: "captured", feature: "Test", hasResponse: false, status: "running" });
    const inFlight = record("active");
    await store.start(inFlight, 0);
    for (const id of ["first", "second", "third", "fourth"]) {
      const call = record(id);
      await store.start(call, 0);
      await store.finish({ ...call, status: "completed", response: { headers: {}, body: { kind: "text", text: "z".repeat(1200) } } });
    }
    expect((await store.list()).map(call => call.id).sort()).toEqual(["active", "fourth", "third"]);
    await store.finish({ ...inFlight, status: "completed", response: { headers: {}, body: { kind: "text", text: "x".repeat(1200) } } });
    const next = history(2100);
    expect(await next.list()).toHaveLength(1);
    const folder = join(root, ".meta", "provider-traffic");
    const sizes = await Promise.all((await readdir(folder)).map(name => stat(join(folder, name))));
    expect(sizes.reduce((n, item) => n + item.size, 0)).toBeLessThanOrEqual(2100);
    await next.clear();
    expect(await history(2100).list()).toEqual([]);
  } finally { await rm(root, { force: true, recursive: true }); }
});

test("binary capture is opt-in, scoped and reset by clear, and never re-reads an oversized file", async () => {
  const history = new ModelCallHistory();
  const upload = new FormData();
  const source = "external private content";
  let reads = 0;
  const fixture = (content: string, name: string) => {
    const file = new File([content], name);
    const arrayBuffer = file.arrayBuffer.bind(file);
    Object.defineProperty(file, "arrayBuffer", { value: () => { reads++; return arrayBuffer(); } });
    return file;
  };
  let file = fixture(source, "source.txt");
  // Some runtimes return a fresh File from each FormData.get call.
  Object.defineProperty(upload, Symbol.iterator, { value: function* () { yield ["file", file]; } });
  const send = async () => {
    await history.request(async () => new Response(Uint8Array.of(1, 2, 3)), { feature: "Upload" }, undefined,
      async ({ transport }) => (await transport("https://example.test/files", { method: "POST", body: upload })).arrayBuffer());
    return history.read((await history.list())[0].id);
  };
  const first = await send();
  expect(reads).toBe(0);
  expect(JSON.stringify(first)).not.toContain("base64");
  expect(first?.response?.body).toMatchObject({ kind: "binary", bytes: 3 });
  await history.clear();
  history.binaryCapture(undefined, true);
  expect(history.binaryCapture("other")).toBe(false);
  expect(JSON.stringify(await send())).toContain(Buffer.from(source).toString("base64"));
  expect(reads).toBe(1);
  await history.clear();
  expect(history.binaryCapture()).toBe(false);
  history.binaryCapture(undefined, true);
  file = fixture("z".repeat(400_000), "large.dat");
  const large = await send();
  expect(large?.request).toMatchObject({ partial: true, body: { parts: [{ value: { bytes: 400_000 } }] } });
  expect(reads).toBe(1);
});

test("diagnostic write failures leave the response stream usable and snapshots remain bounded", async () => {
  const root = await mkdtemp(join(tmpdir(), "drawbridge-unwritable-"));
  try {
    const history = new ModelCallHistory();
    const body = "a".repeat(400_000);
    let captured = "";
    const text = await history.request(async () => new Response(body), { feature: "Test", root: join(root, "missing") },
      async snapshot => { captured = JSON.stringify(snapshot); }, async ({ transport, inspect }) => {
        const reply = await transport("https://example.test/reply", { method: "POST", body });
        await inspect({ provider: "mock", prompt: body, body: { text: body }, response: body }, true);
        return reply.text();
      });
    expect(text.length).toBe(body.length);
    expect(captured.length).toBeLessThan(1024);
    expect(JSON.parse(captured).partial).toBe(true);
  } finally { await rm(root, { force: true, recursive: true }); }
});

test("a successful multi-chunk response reaches the caller in full while diagnostics keep a bounded independent copy", async () => {
  const history = new ModelCallHistory();
  const limit = 256 * 1024;
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(Buffer.alloc(limit / 2, "a"));
      controller.enqueue(Buffer.alloc(limit, "b"));
      controller.enqueue(Buffer.from("last chunk"));
      controller.close();
    },
  });
  const received = await history.request(async () => new Response(stream, { headers: { "content-type": "text/plain" } }),
    { feature: "Test" }, undefined, async ({ transport }) => {
      const response = await transport("https://example.test/stream", {});
      const reader = response.body!.getReader();
      const chunks: string[] = [];
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        chunks.push(Buffer.from(value).toString());
        value.fill(0);
      }
      return chunks.join("");
    });
  expect(received.length).toBe(limit * 1.5 + "last chunk".length);
  expect(received.endsWith("last chunk")).toBe(true);
  const saved = await history.read((await history.list())[0].id);
  expect(saved?.response?.partial).toBe(true);
  const body = saved?.response?.body;
  if (body?.kind !== "text") throw new Error("Expected a text capture");
  expect(body.text).toBe("a".repeat(limit / 2) + "b".repeat(limit / 2));
});
