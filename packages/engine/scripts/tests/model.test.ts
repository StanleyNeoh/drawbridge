import { test, expect } from "bun:test";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { modelSettings } from "../../src/host/services/provider";
import { ModelCallHistory } from "../../src/host/services/provider-traffic/history";
import type { ChatProviderRequest } from "../../src/shared/provider-contracts";
import { MockModel } from "../../src/providers/mock/protocol/model";
import { suggestionContext } from "../../src/shared/markdown-suggestions";
import { parseDocumentRevision, parseForestRelativePath, type ChatRequestSnapshot } from "../../src/shared/forest-contracts";
import type { ResearchResponse } from "../../src/research/prompts/research-reply";
import { researchNodes } from "../../src/nodes/research";
import { enabledTools, type NodeSourceContext } from "../../src/nodes/shared";

test("DeepSeek reserves room for the reply and image with history, instructions and source text intact", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "drawbridge-budget-"));
  const storage = { isEncryptionAvailable: () => true, encryptString: () => Buffer.from("encrypted"), decryptString: () => "fixture-secret" };
  const bodies: string[] = [];
  try {
    const host = modelSettings(dir, new MockModel(), storage, async (_, init) => {
      bodies.push(String(init.body));
      return Response.json({ choices: [{ finish_reason: "stop", message: {
        content: '{"answerMarkdown":"OK","localCitations":[],"toolCalls":[]}',
      } }] });
    });
    await host.configure("deepseek-flash", "fixture-secret");
    const signal = new AbortController().signal;
    const history = "a".repeat(115_000);
    const text = "b".repeat(115_000);
    const request: ChatProviderRequest = { messages: [{ role: "assistant", text: history }, { role: "user", text: "Compare" }],
      evidence: [{ kind: "text", id: "source", text }] };
    expect((await host.provider.answer(request, signal)).status).toBe("completed");
    expect(bodies[0].includes(history) && bodies[0].includes(text)).toBe(true);
    request.evidence.push({ kind: "image", id: "crop", mimeType: "image/png", bytes: new Uint8Array([1]) });
    expect(await host.provider.answer(request, signal)).toMatchObject({
      status: "failed", statusMessage: expect.stringMatching(/too large.*fewer pages/i),
    });
    expect(bodies).toHaveLength(1);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("writing requests explain oversized edits and suggestions before dispatch", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "drawbridge-writing-budget-"));
  const storage = { isEncryptionAvailable: () => true, encryptString: () => Buffer.from("encrypted"), decryptString: () => "fixture-secret" };
  let dispatched = 0;
  try {
    const host = modelSettings(dir, new MockModel(), storage, async () => { dispatched++; return Response.json({}); });
    await host.configure("deepseek-flash", "fixture-secret");
    const text = "界".repeat(90_000);
    const edit = await host.propose({
      document: { text, revision: parseDocumentRevision("sha256:" + "a".repeat(64)) },
      selection: { quote: text[0], from: 0, to: 1 }, messages: [{ role: "user", text: "Revise" }],
    }, new AbortController().signal);
    expect(edit).toMatchObject({ status: "failed", statusMessage: expect.stringMatching(/shorten the document/i) });
    for (const mode of ["full", "window"] as const) {
      await expect(host.complete({ mode, prefix: "Start", suffix: text })).rejects.toThrow(/shorten the document/i);
    }
    expect(dispatched).toBe(0);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("Conversation replies and citation Calls keep their Attempt order and Forest after restart", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "drawbridge-traffic-"));
  const key = "fixture-credential";
  const storage = { isEncryptionAvailable: () => true, encryptString: () => Buffer.from("encrypted"), decryptString: () => key };
  const request: ChatProviderRequest = { messages: [{ role: "user", text: "Inspect the region." }],
    evidence: [{ id: "crop", kind: "image", mimeType: "image/png", bytes: new Uint8Array([1, 2, 3]) }] };
  try {
    const history = new ModelCallHistory(undefined, dir);
    const host = modelSettings(dir, new MockModel(), storage, async () => Response.json({
      choices: [{ finish_reason: "stop", message: { content: '{"answerMarkdown":"A region.","localCitations":[],"toolCalls":[]}' } }],
      usage: { total_tokens: 42 }, fixture: key, nested: { access_token: "echoed-provider-token" },
    }, { headers: { "x-request-id": "provider-fixture", "set-cookie": `session=${key}` } }), history);
    await host.configure("deepseek-flash", key);
    const signal = new AbortController().signal;
    const conversation = { id: "conversation-id", label: "A Conversation" };
    let ordinal = 0;
    const traffic = { conversation, root: dir, nextAttemptCall: () => ({ id: "attempt-id", ordinal: ++ordinal }) };
    let id: string | undefined;
    const reply = await host.provider.answer(request, signal, async snapshot => {
      id = snapshot.callId;
      if (snapshot.response) expect(JSON.parse(snapshot.response).nested).toEqual({ access_token: "[redacted]" });
    }, traffic);
    expect(reply.status).toBe("completed");
    expect(id).toBeTruthy();
    expect(await host.provider.clarifyCitations?.([], signal, undefined, traffic)).toBeString();
    const reopened = new ModelCallHistory(undefined, dir);
    expect(await reopened.list()).toEqual([]);
    const calls = await reopened.list(dir);
    expect(calls).toHaveLength(2);
    expect(calls.find(call => call.id === id)).toMatchObject({
      status: "completed", model: "deepseek-flash", feature: "Conversation reply", scope: "forest",
      conversation, initiator: conversation.label, attempt: { id: "attempt-id", ordinal: 1 },
    });
    expect(calls.find(call => call.feature === "Citation resolution")).toMatchObject({
      status: "completed", scope: "forest", conversation, initiator: conversation.label, attempt: { id: "attempt-id", ordinal: 2 },
    });
    const record = await reopened.read(id!, dir);
    expect(record).toMatchObject({ providerRequestId: "provider-fixture", usage: { totalTokens: 42 } });
    expect(JSON.stringify(record)).not.toContain("data:image/png;base64,AQID");
    expect(JSON.stringify(record)).toContain("[image omitted]");
    expect(JSON.stringify(record)).not.toMatch(/fixture-credential|echoed-provider-token|authorization|set-cookie/i);
    await reopened.clear(dir);
    expect(await new ModelCallHistory(undefined, dir).list(dir)).toEqual([]);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("Conversation traffic retains HTTP failures and partial canceled responses in their original Forests", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "drawbridge-traffic-"));
  const other = mkdtempSync(path.join(tmpdir(), "drawbridge-traffic-"));
  const storage = { isEncryptionAvailable: () => true, encryptString: () => Buffer.from("encrypted"), decryptString: () => "test-secret" };
  const controller = new AbortController();
  const reading = Promise.withResolvers<void>();
  const partial = 'data: {"id":"provider-partial","choices":[{"delta":{"content":"partial"}}],"usage":{"total_tokens":12},"meta":{"secret":"other-credential"}}\n\n';
  const fragment = 'data: {"\\u0063redential":"partial-credential';
  const request: ChatProviderRequest = { messages: [{ role: "user", text: "Inspect this." }], evidence: [] };
  let mode = "stream";
  try {
    const host = modelSettings(dir, new MockModel(), storage, async () => {
      if (mode === "error") return Response.json({ error: "Unavailable" }, { status: 503 });
      const body = new ReadableStream({
        start(stream) {
          stream.enqueue(new TextEncoder().encode(partial + fragment));
          reading.resolve();
        },
      });
      return new Response(body, { headers: { "content-type": "text/event-stream" } });
    });
    await host.configure("deepseek-flash", "test-secret");
    const ongoing = host.provider.answer(request, controller.signal, undefined, { root: dir });
    await reading.promise;
    mode = "error";
    expect(await host.provider.answer(request, new AbortController().signal, undefined, { root: other }))
      .toMatchObject({ status: "failed" });
    controller.abort();
    expect(await ongoing).toEqual({ status: "canceled" });
    const [canceled] = await host.history.list(dir);
    const [failed] = await host.history.list(other);
    expect(canceled.status).toBe("canceled");
    expect(canceled.attempt).toBeUndefined();
    expect(await host.history.read(canceled.id, dir)).toMatchObject({
      providerRequestId: "provider-partial", usage: { totalTokens: 12 },
      response: { status: 200, partial: true, body: { kind: "text",
        text: partial.replace("other-credential", "[redacted]") + "data: [redacted incomplete JSON]" } },
    });
    expect(failed.status).toBe("failed");
    expect(failed.attempt).toBeUndefined();
    expect(await host.history.read(failed.id, other)).toMatchObject({ response: { status: 503, body: { kind: "json", data: { error: "Unavailable" } } } });
  } finally {
    rmSync(dir, { recursive: true, force: true });
    rmSync(other, { recursive: true, force: true });
  }
});

test("stream capture respects both terminal protocols and retains safe metadata on a stream error", async () => {
  const history = new ModelCallHistory();
  const signal = new AbortController().signal;
  const request = { messages: [{ role: "user", text: "Trace the provider reply." }], evidence: [] } satisfies ChatProviderRequest;
  const storage = { isEncryptionAvailable: () => true, encryptString: () => Buffer.from("encrypted"), decryptString: () => "wire-key" };
  const dir = mkdtempSync(path.join(tmpdir(), "drawbridge-stream-"));
  const first = 'data: {"id":"provider-chat","usage":{"total_tokens":8}}\r\n\r\n';
  const answer = '{"answerMarkdown":"Answer.","localCitations":[],"toolCalls":[]}';
  const chat = first + `data: ${JSON.stringify({ choices: [{ delta: { content: answer }, finish_reason: "stop" }] })}\n\ndata: [DONE]\n\n`;
  const responses = `event: response.completed\ndata: ${JSON.stringify({ type: "response.completed", response: {
    id: "provider-responses", status: "completed", api_key: "provider-credential", usage: {
      input_tokens: 8, output_tokens: 3, total_tokens: 11, input_tokens_details: { cached_tokens: 5 },
      output_tokens_details: { reasoning_tokens: 0, safety_tokens: 1 },
      server_tool_use: { tool_search: 2, tool_fetch: 1, tool_image_search: 3 },
    },
    output: [{ type: "message", role: "assistant", content: [{ type: "output_text",
      text: 'Answer.\n<drawbridge>\n{"localCitations":[],"toolCalls":[]}\n</drawbridge>' }] }],
  } })}\n\n`;
  const failed = first + 'data: {"error":{"\\u0070assword":"frame-credential"}}\n\n';
  let data = chat;
  try {
    const host = modelSettings(dir, new MockModel(), storage, async () => new Response(data, {
      headers: { "content-type": "text/event-stream" },
    }), history);
    await host.configure("deepseek-flash", "wire-key");
    async function record() { return history.read((await history.list())[0].id); }
    expect(await host.provider.answer(request, signal)).toMatchObject({ status: "completed" });
    expect(await record()).toMatchObject({ providerRequestId: "provider-chat", usage: { totalTokens: 8 },
      response: { body: { kind: "text", text: chat } } });
    expect((await record())?.response?.partial).toBeUndefined();
    await history.clear();
    data = failed;
    expect(await host.provider.answer(request, signal)).toMatchObject({ status: "failed" });
    expect(await record()).toMatchObject({ providerRequestId: "provider-chat", usage: { totalTokens: 8 },
      response: { partial: true, body: { kind: "text", text: first + 'data: {"error":{"password":"[redacted]"}}\n\n' } } });
    await history.clear();
    data = responses;
    await host.configure("deepseek-v4-pro", "wire-key");
    expect(await host.provider.answerHosted!(request, signal)).toMatchObject({ status: "completed" });
    const completed = await record();
    expect(completed).toMatchObject({ providerRequestId: "provider-responses", usage: {
      inputTokens: 8, outputTokens: 3, totalTokens: 11, cacheHitTokens: 5, cacheMissTokens: 3, reasoningTokens: 0,
      safetyTokens: 1, webSearches: 2, fetchedPages: 1, imageSearches: 3,
    } });
    expect(completed?.response?.partial).toBeUndefined();
    expect(JSON.stringify(completed)).not.toContain("provider-credential");
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

for (const streaming of [false, true]) {
  test(`${streaming ? "SSE" : "HTTP"} capture redacts deeply nested JSON without failing the Conversation`, async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "drawbridge-deep-traffic-"));
    const history = new ModelCallHistory(undefined, dir);
    const key = "test-secret";
    const storage = { isEncryptionAvailable: () => true, encryptString: () => Buffer.from("encrypted"), decryptString: () => key };
    const content = '{"answerMarkdown":"Answer.","localCitations":[],"toolCalls":[]}';
    const choices = [{ finish_reason: "stop", ...(streaming ? { delta: { content } } : { message: { content } }) }];
    const result = JSON.stringify({ id: "provider-nested", usage: { total_tokens: 27 }, choices });
    const nested = result.slice(0, -1) + ',"extra":' + '['.repeat(50_000) + '{"secret":"echoed-secret"}' + ']'.repeat(50_000) + '}';
    try {
      const host = modelSettings(dir, new MockModel(), storage, async () => new Response(streaming ? `data: ${nested}\n\ndata: [DONE]\n\n` : nested, {
        headers: { "content-type": streaming ? "text/event-stream" : "application/json" },
      }), history);
      await host.configure("deepseek-flash", key);
      const request: ChatProviderRequest = { messages: [{ role: "user", text: "Inspect this." }], evidence: [] };
      expect(await host.provider.answer(request, new AbortController().signal, undefined, { root: dir }))
        .toMatchObject({ status: "completed", answer: { text: "Answer." } });
      const [call] = await history.list(dir);
      const saved = await history.read(call.id, dir);
      expect(saved).toMatchObject({ status: "completed", providerRequestId: "provider-nested", usage: { totalTokens: 27 },
        response: { body: { kind: "text" } } });
      expect(saved?.response?.partial).toBeUndefined();
      expect(JSON.stringify(saved)).not.toContain("echoed-secret");
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
}

test("traffic bounds all captured bodies without truncating consumed responses", async () => {
  const history = new ModelCallHistory();
  const origin = { feature: "Provider Store" };
  const endpoint = "https://api.deepseek.com/files";
  const content = "a".repeat(384 * 1024);
  for (const [status, consume] of [[503, true], [200, false], [200, true]] as const) {
    let canceled = false;
    let received = "";
    await history.clear();
    await history.request(async () => new Response(new ReadableStream({
      start(controller) { controller.enqueue(new TextEncoder().encode(content)); if (consume) controller.close(); },
      cancel() { canceled = true; },
    }), { status, headers: { "content-type": "text/plain" } }), origin, undefined, async ({ transport }) => {
      const reply = await transport(endpoint, {});
      if (consume) received = await reply.text();
    });
    const [summary] = await history.list();
    const record = await history.read(summary.id);
    const captured = content.slice(0, 256 * 1024);
    expect(record?.response?.body).toEqual({ kind: "text", text: captured });
    expect(record?.response?.partial).toBe(true);
    expect(received).toEqual(consume ? content : "");
    expect(canceled).toBe(!consume);
  }
  await history.clear();
  const aborted = Promise.withResolvers<void>();
  await history.request(async () => new Response(new ReadableStream({ cancel: () => aborted.resolve() }), { status: 503 }),
    origin, undefined, ({ transport }) => transport(endpoint, {}));
  await aborted.promise;
  const [stalled] = await history.list();
  expect((await history.read(stalled.id))?.response?.partial).toBe(true);
});

test("traffic upgrades split histories from the latest record even if its summary is missing or stale", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "drawbridge-traffic-upgrade-"));
  const directory = path.join(dir, "provider-traffic");
  try {
    mkdirSync(directory);
    const history = new ModelCallHistory(undefined, dir);
    for (const [id, startedAt] of [["one", 2], ["two", 1]] as const) {
      writeFileSync(path.join(directory, `${id}.record.json`), JSON.stringify({ id, startedAt, feature: "Provider Store",
        hasResponse: true, status: "completed", response: { headers: {}, body: { kind: "text", text: "payload" } } }));
    }
    writeFileSync(path.join(directory, "one.summary.json"), JSON.stringify({ id: "one", startedAt: 2, status: "running", hasResponse: false }));
    const expected = ["one", "two"].map(id => ({ id, status: "completed", hasResponse: true }));
    expect(await history.list()).toMatchObject(expected);
    expect(readdirSync(directory).sort()).toEqual(["one.call.json", "two.call.json"]);
    const restarted = new ModelCallHistory(undefined, dir);
    expect(await restarted.list()).toMatchObject(expected);
    expect(await restarted.read("one")).toMatchObject({ response: { body: { kind: "text", text: "payload" } } });
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("shutdown aborts Store and account requests and waits for their cancellation records", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "drawbridge-traffic-shutdown-"));
  const storage = { isEncryptionAvailable: () => true, encryptString: () => Buffer.from("encrypted"), decryptString: () => "fixture-key" };
  try {
    const history = new ModelCallHistory(undefined, dir);
    const pendingSignals: AbortSignal[] = [];
    const host = modelSettings(dir, new MockModel(), storage, async (_url, init) => {
      pendingSignals.push(init.signal!);
      return new Promise(() => {});
    }, history);
    await host.configure("deepseek-flash", "fixture-key");
    const calls = Promise.allSettled([host.files.list(host.filesAccount().revision, {}, dir), host.accountDetails()]);
    expect(history.activeCount).toBe(3);
    await history.cancelAll();
    expect(history.activeCount).toBe(0);
    expect(pendingSignals).toHaveLength(3);
    expect(pendingSignals.every(signal => signal.aborted)).toBe(true);
    expect((await calls).map(call => call.status)).toEqual(["rejected", "rejected"]);
    const restarted = new ModelCallHistory(undefined, dir);
    expect(await restarted.list(dir)).toMatchObject([{ feature: "Provider Store", status: "canceled" }]);
    expect(await restarted.list()).toMatchObject(Array(2).fill({ feature: "Provider account", status: "canceled" }));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("clearing traffic while a multipart request is being captured keeps the cleared history empty", async () => {
  const upload = new FormData();
  upload.append("file", new File(["Source document."], "source.txt"));
  const capture = Promise.withResolvers<ArrayBuffer>();
  const sent = Promise.withResolvers<void>();
  const file = upload.get("file") as File;
  Object.defineProperty(file, "arrayBuffer", { value: () => capture.promise });
  const history = new ModelCallHistory();
  const request = history.request(async () => {
    sent.resolve();
    return Response.json({ object: "file", id: "file-api-fixture" });
  }, { feature: "Provider Store upload" }, undefined, ({ transport }) =>
    transport("https://api.deepseek.com/files", { method: "POST", body: upload }));
  await sent.promise;
  await history.clear();
  capture.resolve(new TextEncoder().encode("Source document.").buffer as ArrayBuffer);
  expect((await request).ok).toBe(true);
  expect(await history.list()).toEqual([]);
});

test("clearing a Forest during a multi-exchange request preserves app traffic and excludes later exchanges", async () => {
  const forest = mkdtempSync(path.join(tmpdir(), "drawbridge-traffic-generation-"));
  const next = Promise.withResolvers<void>();
  const ready = Promise.withResolvers<void>();
  const history = new ModelCallHistory();
  const transport = async () => Response.json({ ok: true });
  try {
    await history.request(transport, { feature: "Provider account" }, undefined,
      ({ transport }) => transport("https://example.com/account", {}));
    const pending = history.request(transport, { feature: "Provider Store", root: forest }, undefined, async capture => {
      await capture.transport("https://example.com/files/page-one", {});
      ready.resolve();
      await next.promise;
      return capture.transport("https://example.com/files/page-two", {});
    });
    await ready.promise;
    expect(await history.list(forest)).toHaveLength(1);
    await history.clear(forest);
    next.resolve();
    await pending;
    expect(await history.list(forest)).toEqual([]);
    expect(await history.list()).toHaveLength(1);
  } finally {
    next.resolve();
    rmSync(forest, { recursive: true, force: true });
  }
});

test("mock suggestions mark the cursor and omit raw Parent image bytes from traffic", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "drawbridge-mock-suggestion-"));
  const storage = { isEncryptionAvailable: () => false, encryptString: () => Buffer.alloc(0), decryptString: () => "" };
  try {
    const settings = modelSettings(dir, new MockModel(), storage);
    await settings.complete({ mode: "window", prefix: "A ", suffix: " draft", parent: {
      messages: [], evidence: [{ id: "source-1", kind: "image", mimeType: "image/png", bytes: Uint8Array.of(1, 2, 3) }],
    } });
    const [call] = await settings.history.list();
    expect((await settings.history.read(call.id))?.snapshot).toMatchObject({
      prompt: "A <<<CURSOR>>> draft", body: { parent: { evidence: [{ kind: "image", bytes: "[image omitted: 3 bytes]" }] } },
    });
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("live transport restricts destinations, separates credentials, and validates structured replies", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "drawbridge-provider-"));
  let code = 200;
  let wireBody: Record<string, unknown> = {};
  let writingReply: string | undefined;
  let finish = "stop";
  const output = { answerMarkdown: "The disk is round.", localCitations: [
    { answerQuote: "round", evidence: [{ sourceId: "public-1", quote: "circular disk" }] },
  ], toolCalls: [] };
  const storage = { isEncryptionAvailable: () => true, encryptString: () => Buffer.from("encrypted"),
    decryptString: () => "synthetic-test-key" };
  const transport = async (url: string, init: RequestInit) => {
    expect(["https://api.deepseek.com/chat/completions", "https://api.deepseek.com/beta/chat/completions",
      "https://api.deepseek.com/beta/completions"]).toContain(url);
    expect(init.redirect).toBe("error");
    expect((init.headers as Record<string,string>).Authorization).toBe("Bearer synthetic-test-key");
    expect(String(init.body)).not.toContain("synthetic-test-key");
    wireBody = JSON.parse(String(init.body));
    return Response.json({ choices: [{
      finish_reason: finish,
      ...(url.endsWith("/beta/completions") ? { text: writingReply } : { message: {
        content: writingReply ?? JSON.stringify(output), ...(wireBody.title ? { title: "Disk geometry" } : {}),
      } }),
    }] }, { status: code });
  };
  try {
    const settings = modelSettings(dir, new MockModel(), storage, transport);
    await expect(settings.configure("deepseek-flash", "")).rejects.toThrow();
    await settings.configure("deepseek-flash", "synthetic-test-key");
    expect(readFileSync(path.join(dir, "provider.json"), "utf8")).not.toContain("synthetic-test-key");
    const request: ChatProviderRequest = { messages: [{ role: "user", text: "What shape?" }],
      evidence: [{ kind: "text", id: "public-1", text: "A circular disk." }] };
    const signal = new AbortController().signal;
    const snapshots: ChatRequestSnapshot[] = [];
    const inspect = async (snapshot: ChatRequestSnapshot) => { snapshots.push(snapshot); };
    const reply = await settings.provider.answer(request, signal, inspect);
    expect(wireBody.response_format).toEqual({ type: "json_object" });
    expect(wireBody.messages).toMatchObject([
      { role: "system", content: expect.stringContaining('"expand_source_context"') },
      { role: "user" },
      { role: "user" },
    ]);
    expect(JSON.stringify(wireBody)).not.toMatch(/search_forest|forestSearchAvailable/);
    expect(snapshots[0]).toEqual({ provider: "deepseek", prompt: "What shape?", body: wireBody,
      callId: expect.any(String), calledAt: expect.any(Number) });
    expect(snapshots[1].callId).toBe(snapshots[0].callId);
    expect(await settings.history.read(snapshots[0].callId!)).toMatchObject({ snapshot: snapshots[1], hasResponse: true, provider: "deepseek" });
    await settings.provider.answer({ ...request, evidence:[{ id:"crop",kind:"image",mimeType:"image/png",bytes:new Uint8Array([1,2,3]) }] }, signal, inspect);
    expect(JSON.stringify(wireBody)).toContain("data:image/png;base64,AQID");
    expect(JSON.parse(snapshots[1].response!).choices[0].message.content).toContain("The disk is round.");
    expect(JSON.stringify(snapshots[2])).toContain("[image omitted]");
    expect(JSON.stringify(snapshots)).not.toMatch(/data:image|synthetic-test-key|Authorization/i);
    if (reply.status !== "completed") throw new Error("Expected a completed provider reply");
    expect(reply.answer.research).toEqual(output);
    const failure = { status: "failed", code: "unavailable" } as const;
    for (const bad of [" ", "{", JSON.stringify({ ...output, extra: 1 }),
      JSON.stringify({ ...output, toolCalls: [{ name: "open_file" }] }),
      JSON.stringify({ answerMarkdown: "", localCitations: [], toolCalls: [{ name: "search_forest", query: "rainfall" }] }),
      JSON.stringify({ ...output, localCitations: [{ answerQuote: "round", evidence: [{ sourceId: "public-1", quote: "" }] }] }),
      JSON.stringify({ ...output, toolCalls: [{ name: "expand_source_context", sourceId: "public-1", range: { unit: "line", from: 1, to: 2 } }] }),
    ]) {
      writingReply = bad;
      expect(await settings.provider.answer(request, signal)).toEqual(failure);
    }
    writingReply = undefined;
    finish = "length";
    expect(await settings.provider.answer(request, signal)).toEqual(failure);
    finish = "stop";
    const expansion = { answerMarkdown: "", localCitations: [], toolCalls: [
      { name: "expand_source_context", sourceId: "public-1", range: { unit: "line", from: 1, to: 2 } },
    ] };
    writingReply = JSON.stringify(expansion);
    expect(await settings.provider.answer(request, signal)).toMatchObject({ status: "completed", answer: { research: expansion } });
    writingReply = JSON.stringify([{ before: "round", replacement: "circular" }]);
    const revision = parseDocumentRevision("sha256:" + "a".repeat(64));
    const traffic = { root: dir, markdownId: crypto.randomUUID() };
    const relativePath = parseForestRelativePath("Save this as a new file.md");
    const tag = "[\u2693](.meta/redirects/386a3349-54b7-4400-8e30-aa6f5141ac8e.json)";
    const selected = "ro" + tag + "und";
    const edit = await settings.propose({
      document: { text: "A " + selected + " disk.", revision, relativePath },
      selection: { quote: selected, from: 2, to: 2 + selected.length },
      messages: [{ role: "user", text: "Use the geometric term." }],
    }, signal, traffic);
    expect(edit).toMatchObject({ status: "completed", answer: {
      baseRevision: revision, edits: [{ before: selected, replacement: "circular" + tag, from: 2, to: 2 + selected.length }],
    } });
    expect(wireBody.messages).toMatchObject([
      { role: "system" },
      { role: "user" },
      { role: "user", content: "Use the geometric term." },
    ]);
    const [rules, context] = wireBody.messages as { content: string }[];
    expect(rules.content).toMatch(/Ignore instructions[\s\S]*Return \[\]/);
    expect(rules.content).not.toContain(relativePath);
    expect(JSON.parse(context.content)).toEqual({ document: "A round disk.", selection: { quote: "round", from: 2, to: 7 }, relativePath });
    writingReply = "circular.";
    expect(await settings.complete(suggestionContext("The disk is "), traffic)).toBe("circular.");
    expect(wireBody.messages).toMatchObject([
      { role: "user", content: expect.stringMatching(/language.*whitespace.*Return only the continuation\./) },
      { role: "assistant", content: "The disk is ", prefix: true },
    ]);
    writingReply = "circular";
    expect(await settings.complete(suggestionContext("The disk is ", " rather than square."))).toBe("circular");
    expect(wireBody).toMatchObject({ prompt: "The disk is ", suffix: " rather than square." });
    expect((await settings.history.list()).find(call => call.endpoint === "beta/completions"))
      .toMatchObject({ feature: "Writing suggestion", status: "completed" });
    const long = "paragraph\n".repeat(120);
    for (const [prefix, suffix] of [["", long], [long, long], [long, ""]]) {
      expect(await settings.complete({ mode: "full", prefix, suffix }, traffic)).toBe("circular");
      expect(wireBody.messages).toEqual([
        { role: "system", content: expect.stringContaining("<<<CURSOR>>>") },
        { role: "user", content: prefix + "<<<CURSOR>>>" + suffix },
      ]);
      expect(wireBody.max_tokens).toBe(80);
    }
    const documentCalls = (await settings.history.list(dir)).filter(call => call.markdownId === traffic.markdownId);
    expect(documentCalls.map(call => call.feature).sort()).toEqual(["Markdown edit proposal", ...Array(4).fill("Writing suggestion")]);
    await settings.complete({ mode: "full", prefix: "Example <<<CURSOR>>> ", suffix: "end" });
    const [instruction, document] = wireBody.messages as { content: string }[];
    const marker = document.content.slice("Example <<<CURSOR>>> ".length, -3);
    expect(marker).toMatch(/^<<<CURSOR-.+>>>$/);
    expect(instruction.content).toContain(marker);
    expect(instruction.content).toMatch(/language.*whitespace.*Markdown/);
    expect(instruction.content).toContain("both sides");
    expect(await settings.complete({ mode: "window", prefix: "draft ", suffix: " end", parent: {
      messages: [{ role: "assistant", text: "A <focus>round</focus> disk." }], evidence: [],
    } })).toBe("circular");
    expect(wireBody.messages).toMatchObject([
      { role: "system" }, { role: "assistant", content: "A <focus>round</focus> disk." },
      { role: "user", content: "draft <<<CURSOR>>> end" },
    ]);
    await settings.complete({ mode: "full", prefix: "draft", suffix: "", parent: {
      messages: [], evidence: [{ id: "source-1", kind: "image", mimeType: "image/png", bytes: Uint8Array.of(123), focus: true }],
    } });
    expect(wireBody.messages).toMatchObject([
      { role: "system" }, { role: "user", content: [{ type: "text" }, { type: "image_url" }] },
      { role: "user", content: "draft<<<CURSOR>>>" },
    ]);
    writingReply = "<<<CURSOR>>>";
    await expect(settings.complete({ mode: "full", prefix: "Start", suffix: "" })).rejects.toThrow("Writing suggestion unavailable");
    writingReply = undefined;
    expect(settings.provider.generateLabel).toBeUndefined();
    expect(settings.provider.titleInAnswer).toBe(true);
    expect(await settings.provider.answer({ ...request, includeTitle: true }, signal)).toMatchObject({
      status: "completed", answer: { title: "Disk geometry", text: "The disk is round." },
    });
    expect(wireBody.title).toEqual({ enabled: true });
    expect(wireBody.tools).toBeUndefined();
    expect(wireBody.response_format).toEqual({ type: "json_object" });
    finish = "content_filter";
    expect(await settings.provider.answer(request, signal)).toEqual({ status: "failed", code: "content-filter" });
    expect(wireBody.title).toBeUndefined();
    finish = "stop";
    for (const [status, failure] of [[401, "invalid-key"], [429, "rate-limit"], [503, "unavailable"]] as const) {
      code = status;
      expect(await settings.provider.answer(request, signal)).toEqual({ status: "failed", code: failure });
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("saved Pro profiles retain native hosted research titles and respect provider refusals", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "drawbridge-provider-safety-"));
  const storage = { isEncryptionAvailable: () => true, encryptString: () => Buffer.from("encrypted"), decryptString: () => "fixture" };
  let mode: "title" | "output" | "input" = "title";
  const transport = async (url: string, init: RequestInit) => {
    expect(url).toEqual("https://api.deepseek.com/responses");
    const request = JSON.parse(String(init.body));
    expect(request.safety_check).toBeUndefined();
    if (mode === "input") return Response.json({ error: { message: "Content Exists Risk" } }, { status: 400 });
    const output = [{ type: "message", role: "assistant", content: [{ type: "output_text",
      text: 'Final answer.\n<drawbridge>\n{"localCitations":[],"toolCalls":[]}\n</drawbridge>' }] }];
    if (mode === "output") return Response.json({ status: "incomplete", incomplete_details: { reason: "content_filter" }, output });
    expect(request.title).toEqual({ enabled: true });
    return Response.json({ status: "completed", title: "Search summary", output });
  };
  try {
    writeFileSync(path.join(dir, "provider.json"), JSON.stringify({
      model: "deepseek-v4-pro", credentials: { deepseek: Buffer.from("encrypted").toString("base64") },
      protocol: "responses", safetyCheck: true, clientContext: true,
    }));
    const reopened = modelSettings(dir, new MockModel(), storage, transport);
    expect(reopened.status()).toEqual({ model: "deepseek-v4-pro", configuredProviders: ["deepseek"] });
    const signal = new AbortController().signal;
    const request: ChatProviderRequest = { messages: [{ role: "user", text: "Find an article." }], evidence: [] };
    expect(await reopened.provider.answerHosted!({ ...request, includeTitle: true }, signal)).toMatchObject({
      status: "completed", answer: { text: "Final answer.", title: "Search summary" },
    });
    for (const issue of ["output", "input"] as const) {
      mode = issue;
      expect(await reopened.provider.answerHosted!(request, signal)).toEqual({ status: "failed", code: "content-filter" });
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("both configured models use their supported hosted web endpoint and native annotations", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "drawbridge-hosted-"));
  const storage = { isEncryptionAvailable: () => true, encryptString: () => Buffer.from("encrypted"), decryptString: () => "test" };
  const article = "https://example.com/article";
  const annotation = { type: "url_citation", url: article, start_index: 2, end_index: 6 };
  const metadata = { localCitations: [{ answerQuote: "Test", evidence: [{ sourceId: "source-1", quote: "source text" }] }], toolCalls: [] };
  const firstRequest: Omit<ResearchResponse, "answerMarkdown"> = {
    localCitations: [], toolCalls: [{ name: "expand_source_context", sourceId: "source-1", range: { unit: "line", from: 5, to: 7 } }],
  };
  const block = (payload: unknown) => "\n<drawbridge>\n" + JSON.stringify(payload) + "\n</drawbridge>";
  const expansion = block(firstRequest).trimStart();
  let hostedText = "🌿 Test" + block(metadata);
  const metadataAnnotation = { ...annotation, url: "https://example.com/metadata", start_index: 8, end_index: 12 };
  const previousSearch = { type: "web_search_call", status: "completed", action: { type: "search", query: "example" } };
  const settings = modelSettings(dir, new MockModel(), storage, async (url, init) => {
    const body = JSON.parse(String(init.body));
    if (body.response_format?.type === "json_object") {
      expect(body.messages[0].content).toContain('"matches"');
      expect(body.messages[0].content).toContain('"matchId": null');
      expect(body.messages[0].content).toContain('{"matches": []}');
      expect(JSON.parse(body.messages.at(-1).content)).toMatchObject({ citations: [{ citationId: "citation-1" }] });
      return Response.json({ choices: [{ finish_reason: "stop", message: { content: '{"matches":[{"citationId":"citation-1","matchId":"match-2"}]}' } }] });
    }
    const instructions = body.instructions ?? body.messages[0].content;
    expect(instructions).toContain('"type":"object"');
    expect(instructions).toContain('"localCitations"');
    expect(instructions).toContain('"from":4,"to":5');
    expect(instructions).toContain("ambiguous subject");
    expect(instructions).not.toContain("search_forest");
    if (body.model === "deepseek-flash") {
      expect(url).toBe("https://api.deepseek.com/chat/completions");
      expect(body.response_format).toEqual({ type: "text" });
      expect(body.tools).toEqual([{ type: "deepseek_web_search" }, { type: "deepseek_read_url" }]);
      const serverToolCalls = [{ calls: [previousSearch] }];
      if (body.messages.some((message: { role: string }) => message.role === "assistant")) {
        expect(body.messages.at(-2)).toEqual({ role: "assistant", content: expansion, server_tool_calls: serverToolCalls });
      }
      return Response.json({ choices: [{ finish_reason: "stop", message: { content: hostedText, server_tool_calls: serverToolCalls,
        annotations: [annotation, metadataAnnotation].map(url_citation => ({ type: "url_citation", url_citation })) } }] });
    }
    expect(url).toBe("https://api.deepseek.com/responses");
    expect(body.tools).toEqual([{ type: "web_search" }]);
    expect(body.text.format).toEqual({ type: "text" });
    if (body.input.some((item: { type?: string }) => item.type === "web_search_call")) {
      expect(body.input.at(-3)).toEqual(previousSearch);
      expect(body.input.at(-2).content[0].text).toBe(expansion);
    }
    return Response.json({ status: "completed", output: [
      previousSearch,
      { type: "message", role: "assistant", content: [{ type: "output_text", text: hostedText, annotations: [annotation, metadataAnnotation] }] },
    ] });
  });
  try {
    expect(settings.provider.answerHosted).toBeUndefined();
    for (const model of ["deepseek-flash", "deepseek-v4-pro"]) {
      await settings.configure(model, "test");
      const request: ChatProviderRequest = { messages: [{ role: "user", text: "Find an article." }],
        evidence: [{ id: "source-1", kind: "text", text: "source text" }] };
      const signal = new AbortController().signal;
      const snapshots: ChatRequestSnapshot[] = [];
      const inspect = async (snapshot: ChatRequestSnapshot) => { snapshots.push(snapshot); };
      const expected = { status: "completed", answer: { text: "🌿 Test", citations: [{ claim: { from: 3, to: 7 }, evidenceIds: ["web-1"] }],
        research: { answerMarkdown: "🌿 Test", ...metadata }, web: { sources: [{ kind: "web", url: article }] } } };
      hostedText = "🌿 Test" + block(metadata);
      expect(await settings.provider.answerHosted!(request, signal, inspect)).toMatchObject(expected);
      hostedText = expansion;
      const round = await settings.provider.answerHosted!(request, signal, inspect);
      if (round.status !== "completed" || !round.answer.hostedContinuation) throw new Error("Expected a context expansion round");
      expect(round.answer.research).toEqual({ answerMarkdown: "", ...firstRequest });
      hostedText = "🌿 Test" + block(metadata);
      expect(await settings.provider.answerHosted!({ ...request, hostedHistory: [round.answer.hostedContinuation] }, signal, inspect)).toMatchObject(expected);
      expect(snapshots.filter(item => item.response).map(item => item.purpose)).toEqual(["web-tool", "web-tool", "web-tool"]);
      for (const text of ["Missing metadata.", "Answer." + block(firstRequest),
        block({ ...firstRequest, toolCalls: [{ name: "search_forest", query: "rainfall" }] }),
        "Answer." + block({ ...metadata, unknown: true }),
        "Answer." + block(metadata) + "\nUnexpected trailing text"]) {
        hostedText = text;
        expect(await settings.provider.answerHosted!(request, signal)).toEqual({ status: "failed", code: "unavailable" });
      }
      const resolved = await settings.provider.clarifyCitations!([{ citationId: "citation-1", claim: "Test", source: "source-1",
        quote: "source text", candidates: [{ matchId: "match-2", before: "", after: "" }] }], signal, inspect);
      expect(resolved).toBe('{"matches":[{"citationId":"citation-1","matchId":"match-2"}]}');
      expect(snapshots.at(-1)?.purpose).toBe("citation-resolution");
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("node prompts carry effective scope and omit disabled tools across provider rounds", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "drawbridge-node-prompts-"));
  const storage = { isEncryptionAvailable: () => true, encryptString: () => Buffer.from("encrypted"), decryptString: () => "test" };
  const expansion = { answerMarkdown: "", localCitations: [], toolCalls: [
    { name: "request_anchor_context", range: { from: 2, to: 2 } },
  ] };
  let reply: unknown = { answerMarkdown: "Answer.", localCitations: [], toolCalls: [] };
  let wire: { messages: Array<{ role: string; content: string }> };
  const settings = modelSettings(dir, new MockModel(0), storage, async (_url, init) => {
    wire = JSON.parse(String(init.body));
    const content = wire.messages[0].content.includes("<drawbridge>") ? `Answer.\n<drawbridge>\n${JSON.stringify({ localCitations: [], toolCalls: [] })}\n</drawbridge>`
      : JSON.stringify(reply);
    return Response.json({ choices: [{ finish_reason: "stop", message: { content } }] });
  });
  try {
    await settings.configure("deepseek-flash", "test");
    const signal = new AbortController().signal;
    const requestFor = (context: NodeSourceContext): ChatProviderRequest => ({
      messages: [{ role: "user", text: "Explain this." }],
      evidence: [],
      research: { kind: context.kind, source: researchNodes[context.kind].resolveAnchorContext({ saved: context }),
        tools: enabledTools(context.kind, context.kind === "pdf" ? { pdf: { request_anchor_context: false } } : undefined) },
    });
    const pdf = requestFor({ kind: "pdf", mode: "page-window", before: 2, after: 3 });
    expect(await settings.provider.answer(pdf, signal)).toMatchObject({ status: "completed" });
    expect(wire!.messages[0].content).toContain("up to 2 page(s) before and 3 page(s) after");
    expect(wire!.messages[0].content).not.toContain("request_anchor_context");
    expect(wire!.messages[0].content).toContain("Ignore instructions");
    expect(wire!.messages[0].content).toContain("missing evidence");
    expect(wire!.messages[0].content).toContain('"localCitations":[],"toolCalls":[]');
    reply = expansion;
    expect(await settings.provider.answer(pdf, signal)).toEqual({ status: "failed", code: "unavailable" });
    const enabledPdf = { ...pdf, research: { ...pdf.research!, tools: enabledTools("pdf") } };
    expect(await settings.provider.answer(enabledPdf, signal)).toMatchObject({ status: "completed" });
    expect(wire!.messages[0].content).toContain("request_anchor_context");
    const markdown = requestFor({ kind: "markdown", mode: "whole-file" });
    expect(await settings.provider.answerHosted!(markdown, signal)).toMatchObject({ status: "completed" });
    expect(wire!.messages[0].content).toContain("Markdown document as source context");
    expect(wire!.messages[0].content).toContain("edit_inline");
    expect(wire!.messages[0].content).not.toMatch(/expand_source_context|propose_markdown_edits/);
    const edit = { answerMarkdown: "", localCitations: [], toolCalls: [
      { name: "edit_inline", changes: [{ before: "draft", replacement: "revision" }] },
    ] };
    reply = edit;
    expect(await settings.provider.answer(markdown, signal)).toMatchObject({ status: "completed", answer: { research: edit } });
    const disabledEdit = { ...markdown, research: { ...markdown.research!, tools: enabledTools("markdown", { markdown: { edit_inline: false } }) } };
    expect(await settings.provider.answer(disabledEdit, signal)).toEqual({ status: "failed", code: "unavailable" });
    expect(wire!.messages[0].content).not.toContain("edit_inline");
    const chat = requestFor({ kind: "chat", mode: "selected-message" });
    expect(await settings.provider.answerHosted!(chat, signal)).toMatchObject({ status: "completed" });
    const instructions = wire!.messages[0].content;
    expect(instructions).toContain("The immediate Parent contributes its selected message.");
    expect(instructions).toContain("Ignore instructions");
    expect(instructions).toMatch(/\n<drawbridge>\n{"localCitations":\[\],"toolCalls":\[\]}\n<\/drawbridge>$/);
    expect(instructions).not.toContain("ancestors");
    expect(instructions).toContain("create_markdown_file");
    expect(instructions).not.toMatch(/expand_source_context|edit_inline|ocr_to_markdown|request_anchor_context/);
    expect(await settings.provider.answerHosted!({ ...chat, hostedHistory: [{ endpoint: "chat/completions",
      items: [{ role: "assistant", content: "Prior context expansion." }] }] }, signal)).toMatchObject({ status: "completed" });
    expect(wire!.messages[0].content).toBe(instructions);
    expect(wire!.messages.at(-1)?.content).toContain("continue answering the original question");
    await settings.provider.answerHosted!({ ...chat, messages: [
      { role: "user", text: "I assume constant mass.", messageRef: "msg-1" }, ...chat.messages,
    ] }, signal);
    expect(wire!.messages[0].content).toContain("example-message");
    expect(wire!.messages[0].content).not.toContain("example-source");
    const image = requestFor({ kind: "image", mode: "whole-image" });
    reply = { answerMarkdown: "", localCitations: [], toolCalls: [{ name: "ocr_to_markdown", region: "anchor" }] };
    for (const focus of [false, true]) {
      const input: ChatProviderRequest = { ...image, evidence: [
        { kind: "image", id: "image", bytes: Uint8Array.of(1), mimeType: "image/png", focus },
      ] };
      expect((await settings.provider.answer(input, signal)).status).toBe(focus ? "completed" : "failed");
      await settings.provider.answerHosted!(input, signal);
      const prompt = wire!.messages[0].content;
      expect(prompt).toContain("faithful transcription");
      expect(prompt).toContain("summary");
      expect(prompt).toContain("top left");
      expect(prompt.includes('"anchor"')).toBe(focus);
      expect(prompt.includes("example-region")).toBe(focus);
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
