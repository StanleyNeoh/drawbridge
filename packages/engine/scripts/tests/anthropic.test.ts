import { expect, test } from "bun:test";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { modelSettings } from "../../src/host/services/provider";
import type { ChatRequestSnapshot, ProviderFailure } from "../../src/shared/forest-contracts";

const key = "fixture-anthropic-secret";
const storage = {
  isEncryptionAvailable: () => true,
  encryptString: (value: string) => Buffer.from("encrypted:" + value.split("").reverse().join("")),
  decryptString: (value: Buffer) => value.toString().slice(10).split("").reverse().join(""),
};
const content = JSON.stringify({ answerMarkdown: "The selected idea compounds.", localCitations: [], toolCalls: [] });
const completed = () => Response.json({ id: "msg_fixture", type: "message", role: "assistant", model: "claude-sonnet-5-5",
  content: [{ type: "text", text: content }], stop_reason: "end_turn", usage: { input_tokens: 20, output_tokens: 10 } });
async function fixture(run: (profile: string) => Promise<void>) {
  const profile = await mkdtemp(join(tmpdir(), "drawbridge-anthropic-"));
  try { await run(profile); } finally { await rm(profile, { recursive: true, force: true }); }
}

test("Anthropic selection survives reopening with encrypted local credentials and redacted Messages traffic", async () => {
  await fixture(async profile => {
    const snapshots: ChatRequestSnapshot[] = [];
    const host = modelSettings(profile, undefined, storage, async (url, init) => {
      expect(url).toBe("https://api.anthropic.com/v1/messages");
      expect(new Headers(init.headers).get("x-api-key")).toBe(key);
      expect(new Headers(init.headers).get("anthropic-version")).toBe("2026-10-21");
      const body = JSON.parse(String(init.body));
      expect(body).toMatchObject({ model: "claude-sonnet-5-5", stream: true, max_tokens: 8192 });
      expect(body.system).toContain("Drawbridge");
      expect(body.messages).toEqual([{ role: "user", content: "Explain the idea." }]);
      return completed();
    });
    await host.configure("claude-sonnet-5-5", key);
    expect(host.filesAccount()).toMatchObject({ provider: "anthropic", available: true, capabilities: ["conversation"] });
    expect(await host.provider.answer({ messages: [{ role: "user", text: "Explain the idea." }], evidence: [] },
      new AbortController().signal, async snapshot => { snapshots.push(snapshot); }))
      .toMatchObject({ status: "completed", answer: { text: "The selected idea compounds." } });
    expect(snapshots).toHaveLength(2);
    expect(snapshots.every(snapshot => snapshot.provider === "anthropic" && snapshot.body.model === "claude-sonnet-5-5")).toBe(true);
    const [call] = await host.history.list();
    expect(call).toMatchObject({ provider: "anthropic", model: "claude-sonnet-5-5", status: "completed" });
    expect(JSON.stringify(await host.history.read(call.id))).not.toContain(key);
    expect(await readFile(join(profile, "provider.json"), "utf8")).not.toContain(key);
    expect(modelSettings(profile, undefined, storage).status()).toEqual({ model: "claude-sonnet-5-5", configuredProviders: ["anthropic"] });
  });
});

test("Anthropic sends focused Markdown and nested Conversation context and preserves Provider metadata in a copied Forest", async () => {
  await fixture(async profile => {
    const { ForestStore } = await import("../../src/store/forest-store");
    const { ConversationJobs } = await import("../../src/jobs/conversation-attempts");
    const { mkdir, cp, readdir } = await import("node:fs/promises");
    const root = join(profile, "Forest");
    await mkdir(root);
    const sent: Array<{ messages: Array<{ role: string; content: string }> }> = [];
    const host = modelSettings(profile, undefined, storage, async (_url, init) => {
      sent.push(JSON.parse(String(init.body)));
      return completed();
    });
    await host.configure("claude-sonnet-5-5", key);
    const store = await ForestStore.open(root);
    const source = await store.createMarkdown("Source.md", "Before\n\nSelected text.\n\nAfter\n");
    const jobs = new ConversationJobs(store, host.provider, undefined, root);
    const plain = await jobs.sendQuestion({ target: { kind: "standalone" }, question: "Ordinary question" });
    await jobs.settled();
    const anchor = { version: 1, kind: "markdown-text", source: { ...source, kind: "markdown" }, revision: source.revision,
      text: { from: 22, to: 22, quote: "", prefix: "", suffix: "" } } as const;
    const anchored = await jobs.sendQuestion({ target: { kind: "source", anchor }, question: "Explain the selected text." });
    await jobs.settled();
    expect(JSON.parse(sent[1].messages.at(-2)!.content)).toMatchObject({
      parentMarkdown: { relativePath: "Source.md", sourceId: "source-1" },
      sourceContext: [{ text: "Before\n\nSelected text.\n\nAfter\n", focus: { from: 22, to: 22, unit: "utf16" } }],
    });
    const parent = (await store.readChat(anchored.chatId)).turns[0].attempt;
    if (parent.status !== "completed") throw new Error("Expected completed parent");
    const branch = await jobs.sendQuestion({ target: { kind: "branch", anchor: { version: 1, kind: "chat-text", chatId: anchored.chatId,
      messageId: parent.answer.id, revision: parent.answer.revision,
      text: { from: 4, to: 12, quote: "selected", prefix: "The ", suffix: " idea compounds." } } }, question: "Expand this term." });
    await jobs.settled();
    expect(JSON.parse(sent[2].messages.at(-2)!.content)).toMatchObject({
      text: "The selected idea compounds.", focus: { from: 4, to: 12, unit: "utf16" },
    });
    const child = (await store.readChat(branch.chatId)).turns[0].attempt;
    if (child.status !== "completed") throw new Error("Expected completed child");
    const nested = await jobs.sendQuestion({ target: { kind: "branch", anchor: { version: 1, kind: "chat-text", chatId: branch.chatId,
      messageId: child.answer.id, revision: child.answer.revision,
      text: { from: 13, to: 17, quote: "idea", prefix: "The selected ", suffix: " compounds." } } }, question: "Nested question." });
    await jobs.settled();
    expect(JSON.parse(sent[3].messages.at(-2)!.content)).toMatchObject({
      text: "The selected idea compounds.", focus: { from: 13, to: 17, unit: "utf16" },
    });
    const copy = join(profile, "Copied Forest");
    await cp(root, copy, { recursive: true });
    const reopened = await ForestStore.open(copy);
    for (const receipt of [plain, anchored, branch, nested]) {
      const saved = (await reopened.readChat(receipt.chatId)).turns[0].attempt;
      expect(saved.status).toBe("completed");
      expect(saved.requests?.[0]).toMatchObject({ provider: "anthropic", body: { model: "claude-sonnet-5-5" } });
    }
    expect((await readdir(copy)).includes("provider.json")).toBe(false);
    expect(JSON.stringify(await host.history.list(root))).not.toContain(key);
  });
});

test("Anthropic cancellation retains streamed answer text and retry creates a new persisted Attempt", async () => {
  await fixture(async profile => {
    const { ForestStore } = await import("../../src/store/forest-store");
    const { ConversationJobs } = await import("../../src/jobs/conversation-attempts");
    const { mkdir } = await import("node:fs/promises");
    const root = join(profile, "Forest");
    await mkdir(root);
    const received = Promise.withResolvers<void>();
    let requests = 0;
    const host = modelSettings(profile, undefined, storage, async () => {
      if (++requests > 1) return completed();
      return new Response(new ReadableStream<Uint8Array>({
        start(controller) {
          const partial = '{"answerMarkdown":"A useful **partial** response';
          controller.enqueue(new TextEncoder().encode("data: " + JSON.stringify({ type: "message_start", message: { id: "msg_partial", type: "message" } }) + "\n\ndata: " + JSON.stringify({ type: "content_block_start", index: 0, content_block: { type: "text", text: "" } }) + "\n\ndata: " + JSON.stringify({ type: "content_block_delta", index: 0, delta: { type: "text_delta", text: partial } }) + "\n\n"));
        },
      }), { headers: { "Content-Type": "text/event-stream" } });
    });
    await host.configure("claude-sonnet-5-5", key);
    const store = await ForestStore.open(root);
    const jobs = new ConversationJobs(store, { ...host.provider,
      answer(request, signal, inspect, traffic, partial) {
        return host.provider.answer(request, signal, inspect, traffic, async text => {
          await partial?.(text);
          received.resolve();
        });
      },
    }, undefined, root);
    const first = await jobs.sendQuestion({ target: { kind: "standalone" }, question: "Keep this response." });
    await received.promise;
    await jobs.cancel(first.attemptId);
    await jobs.settled();
    const reopened = await ForestStore.open(root);
    const canceled = (await reopened.readChat(first.chatId)).turns[0].attempt;
    expect(canceled).toMatchObject({ status: "canceled", partialText: "A useful **partial** response" });
    const retryJobs = new ConversationJobs(reopened, host.provider, undefined, root);
    const retry = await retryJobs.retry(first.chatId, first.questionId, first.attemptId);
    await retryJobs.settled();
    const final = (await (await ForestStore.open(root)).readChat(first.chatId)).turns[0];
    expect(final.previousAttempts).toEqual([canceled]);
    expect(final.attempt).toMatchObject({ id: retry.attemptId, status: "completed", answer: { text: "The selected idea compounds." } });
    const traffic = await host.history.list(root);
    expect(traffic.map(call => call.status).sort()).toEqual(["canceled", "completed"]);
    expect(traffic.every(call => call.provider === "anthropic" && call.model === "claude-sonnet-5-5")).toBe(true);
  });
});

test("Anthropic credential removal and switching cancel slow requests without damaging the DeepSeek account", async () => {
  await fixture(async profile => {
    const started = Promise.withResolvers<void>();
    let slow = true;
    const host = modelSettings(profile, undefined, storage, async (_url, init) => {
      if (!slow) return completed();
      started.resolve();
      await new Promise((_resolve, reject) => init.signal?.addEventListener("abort", () => reject(init.signal?.reason), { once: true }));
      return completed();
    });
    await host.configure("deepseek-flash", "fixture-deepseek");
    await host.configure("claude-sonnet-5-5", key);
    const pending = host.provider.answer({ messages: [{ role: "user", text: "Question" }], evidence: [] }, new AbortController().signal);
    await started.promise;
    await host.clearKey("anthropic");
    expect(await pending).toEqual({ status: "canceled" });
    expect(host.status().configuredProviders).toEqual(["deepseek"]);
    expect(host.filesAccount().available).toBe(false);
    await host.configure("deepseek-flash", "");
    expect(host.filesAccount()).toMatchObject({ provider: "deepseek", available: true });
    slow = false;
    await host.configure("claude-haiku-5-5", key);
    expect((await host.provider.answer({ messages: [{ role: "user", text: "Question" }], evidence: [] }, new AbortController().signal)).status).toBe("completed");
    const locked = modelSettings(profile, undefined, { ...storage, isEncryptionAvailable: () => false });
    await expect(locked.configure("claude-haiku-5-5", "replacement")).rejects.toThrow("encryption unavailable");
  });
});

test("Anthropic rejects image evidence and foreign attachments before contacting the Provider", async () => {
  await fixture(async profile => {
    let dispatched = 0;
    const host = modelSettings(profile, undefined, storage, async () => { dispatched++; return completed(); });
    await host.configure("claude-sonnet-5-5", key);
    for (const request of [
      { messages: [{ role: "user" as const, text: "Explain" }], evidence: [{ kind: "image" as const, id: "image-1", mimeType: "image/png" as const, bytes: new Uint8Array([1]) }] },
      { messages: [{ role: "user" as const, text: "Read file", modelFiles: [{ provider: "deepseek" as const, id: "file-1", filename: "source.md" }] }], evidence: [] },
    ]) await expect(host.provider.answer(request, new AbortController().signal)).rejects.toThrow("text context only");
    expect(dispatched).toBe(0);
  });
});


test("Anthropic fragmented text streams preserve UTF-8, ignore future events, and record cumulative usage", async () => {
  await fixture(async profile => {
    const structured = JSON.stringify({ answerMarkdown: "Research café — selected idea.", localCitations: [], toolCalls: [] });
    const events = [
      { type: "message_start", message: { id: "msg_stream", type: "message", usage: { input_tokens: 40, output_tokens: 1 } } },
      { type: "content_block_start", index: 0, content_block: { type: "thinking", thinking: "", signature: "" } },
      { type: "content_block_delta", index: 0, delta: { type: "thinking_delta", thinking: "Private reasoning" } },
      { type: "content_block_delta", index: 0, delta: { type: "signature_delta", signature: "signed" } },
      { type: "content_block_stop", index: 0 },
      { type: "content_block_start", index: 1, content_block: { type: "text", text: "" } },
      { type: "ping" }, { type: "future_event" },
      { type: "content_block_delta", index: 1, delta: { type: "text_delta", text: structured.slice(0, 30) } },
      { type: "content_block_delta", index: 1, delta: { type: "text_delta", text: structured.slice(30) } },
      { type: "content_block_stop", index: 1 },
      { type: "message_delta", delta: { stop_reason: "end_turn" }, usage: { output_tokens: 10 } },
      { type: "message_stop" },
    ];
    const bytes = new TextEncoder().encode(events.map(event => `event: ${event.type}\r\ndata: ${JSON.stringify(event)}\r\n\r\n`).join(""));
    const host = modelSettings(profile, undefined, storage, async () => new Response(new ReadableStream<Uint8Array>({
      start(controller) {
        for (let index = 0; index < bytes.length; index += 7) controller.enqueue(bytes.slice(index, index + 7));
        controller.close();
      },
    }), { headers: { "Content-Type": "text/event-stream" } }));
    await host.configure("claude-sonnet-5-5", key);
    const partials: string[] = [];
    expect(await host.provider.answer({ messages: [{ role: "user", text: "Question" }], evidence: [] },
      new AbortController().signal, undefined, undefined, async text => { partials.push(text); }))
      .toMatchObject({ status: "completed", answer: { text: "Research café — selected idea." } });
    expect(partials.at(-1)).toBe("Research café — selected idea.");
    expect(partials.every(text => !text.includes("answerMarkdown"))).toBe(true);
    const [call] = await host.history.list();
    expect(await host.history.read(call.id)).toMatchObject({ providerRequestId: "msg_stream", status: "completed",
      usage: { inputTokens: 40, outputTokens: 10 } });
    expect((await host.history.read(call.id))?.response?.partial).not.toBe(true);
  });
});

test("Anthropic failures never complete refused, truncated, malformed, or errored responses and redact echoed keys", async () => {
  await fixture(async profile => {
    const outcomes: Array<{ response: () => Response; code: ProviderFailure }> = [
      { response: () => Response.json({ error: { message: key } }, { status: 401 }), code: "invalid-key" },
      { response: () => Response.json({ error: { message: key } }, { status: 403 }), code: "invalid-key" },
      { response: () => Response.json({ error: { message: key } }, { status: 429 }), code: "rate-limit" },
      { response: () => new Response(key, { status: 529 }), code: "unavailable" },
      { response: () => Response.json({ type: "message", stop_reason: "refusal", content: [] }), code: "content-filter" },
      { response: () => Response.json({ type: "message", stop_reason: "max_tokens", content: [{ type: "text", text: content }] }), code: "unavailable" },
      { response: () => Response.json({ type: "message", stop_reason: "end_turn", content: [{ type: "text", text: "invalid JSON" }] }), code: "unavailable" },
      { response: () => new Response('data: {"type":"message_start","message":{"type":"message"}}\n\n', { headers: { "Content-Type": "text/event-stream" } }), code: "unavailable" },
      { response: () => new Response('event: error\ndata: {"type":"error","error":{"type":"overloaded_error","message":"' + key + '"}}\n\n', { headers: { "Content-Type": "text/event-stream" } }), code: "unavailable" },
      { response: () => { throw new Error("Transport echoed " + key); }, code: "unavailable" },
    ];
    for (const outcome of outcomes) {
      const host = modelSettings(profile, undefined, storage, async () => outcome.response());
      await host.configure("claude-sonnet-5-5", key);
      expect(await host.provider.answer({ messages: [{ role: "user", text: "Question" }], evidence: [] }, new AbortController().signal))
        .toEqual({ status: "failed", code: outcome.code });
      const [call] = await host.history.list();
      expect(call.status).toBe("failed");
      expect(JSON.stringify(await host.history.read(call.id))).not.toContain(key);
    }
  });
});

test("Anthropic keeps thinking blocks out of the answer and supports text across multiple blocks", async () => {
  await fixture(async profile => {
    const host = modelSettings(profile, undefined, storage, async () => new Response(JSON.stringify({
      id: "msg_plain", type: "message", stop_reason: "end_turn", usage: { input_tokens: 5, output_tokens: 2 },
      content: [
        { type: "thinking", thinking: "Private model reasoning", signature: "signed" },
        { type: "text", text: content.slice(0, 40) },
        { type: "redacted_thinking", data: "opaque" },
        { type: "text", text: content.slice(40) },
      ],
    }), { headers: { "request-id": "anthropic-header" } }));
    await host.configure("claude-sonnet-5-5", key);
    expect(await host.provider.answer({ messages: [{ role: "user", text: "Question" }], evidence: [] }, new AbortController().signal))
      .toMatchObject({ status: "completed", answer: { text: "The selected idea compounds." } });
    const [call] = await host.history.list();
    expect(await host.history.read(call.id)).toMatchObject({
      providerRequestId: "anthropic-header", status: "completed", usage: { inputTokens: 5, outputTokens: 2 },
    });
  });
});

test("Anthropic traffic saves redacted Messages metadata when a stream ends without message_stop", async () => {
  await fixture(async profile => {
    const stream = 'data: {"type":"message_start","message":{"id":"msg_' + key +
      '","usage":{"input_tokens":5,"cache_creation_input_tokens":2,"cache_read_input_tokens":3}}}\n\n' +
      'data: {"type":"message_delta","usage":{"output_tokens":4},"secret":"fixture-echo"}\n\n' +
      'data: [DONE]\n\n';
    const host = modelSettings(profile, undefined, storage, async () => new Response(stream, {
      headers: { "Content-Type": "text/event-stream" },
    }));
    await host.configure("claude-sonnet-5-5", key);
    const reply = await host.provider.answer({ messages: [{ role: "user", text: "Question" }], evidence: [] }, AbortSignal.timeout(10_000));
    expect(reply.status).toBe("failed");
    const [call] = await host.history.list();
    expect(await host.history.read(call.id)).toMatchObject({
      status: "failed", providerRequestId: "msg_[redacted]", usage: { inputTokens: 10, outputTokens: 4 },
      response: { partial: true, body: { kind: "text", text: stream.replace(key, "[redacted]").replace("fixture-echo", "[redacted]") } },
    });
  });
});
