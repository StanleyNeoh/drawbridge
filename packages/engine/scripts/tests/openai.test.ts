import { expect, test } from "bun:test";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { modelSettings } from "../../src/host/services/provider";
import type { ProviderFailure, ChatRequestSnapshot } from "../../src/shared/forest-contracts";

const key = "fixture-openai-secret";
const storage = {
  isEncryptionAvailable: () => true,
  encryptString: (value: string) => Buffer.from("encrypted:" + value.split("").reverse().join("")),
  decryptString: (value: Buffer) => value.toString().slice(10).split("").reverse().join(""),
};
const content = JSON.stringify({ answerMarkdown: "The selected idea compounds.", localCitations: [], toolCalls: [] });
const completed = () => Response.json({ id: "chatcmpl-fixture", choices: [{ finish_reason: "stop", message: { content } }] });

async function fixture(run: (profile: string) => Promise<void>) {
  const profile = await mkdtemp(join(tmpdir(), "drawbridge-openai-"));
  try { await run(profile); } finally { await rm(profile, { recursive: true, force: true }); }
}

test("OpenAI can be selected, reopened and used through the shared Provider host with redacted traffic", async () => {
  await fixture(async profile => {
    const snapshots: ChatRequestSnapshot[] = [];
    const host = modelSettings(profile, undefined, storage, async (url, init) => {
      expect(url).toBe("https://api.openai.com/v1/chat/completions");
      expect(new Headers(init.headers).get("Authorization")).toBe("Bearer " + key);
      const body = JSON.parse(String(init.body));
      expect(body).toMatchObject({ model: "gpt-4.1-mini", stream: true, store: false,
        response_format: { type: "json_schema", json_schema: { strict: true, schema: {
          type: "object", additionalProperties: false, required: ["answerMarkdown", "localCitations", "toolCalls"],
        } } }, stream_options: { include_usage: true } });
      expect(body.messages.at(-1)).toEqual({ role: "user", content: "Explain the idea." });
      return completed();
    });
    await host.configure("gpt-4.1-mini", key);
    expect(host.filesAccount()).toMatchObject({ provider: "openai", available: true, capabilities: ["conversation"] });
    const reply = await host.provider.answer({ messages: [{ role: "user", text: "Explain the idea." }], evidence: [] },
      new AbortController().signal, async snapshot => { snapshots.push(snapshot); });
    expect(reply).toMatchObject({ status: "completed", answer: { text: "The selected idea compounds." } });
    expect(snapshots).toHaveLength(2);
    expect(snapshots.every(snapshot => snapshot.provider === "openai" && snapshot.body.model === "gpt-4.1-mini")).toBe(true);
    const [call] = await host.history.list();
    expect(call).toMatchObject({ provider: "openai", model: "gpt-4.1-mini", status: "completed" });
    expect(JSON.stringify(await host.history.read(call!.id))).not.toContain(key);
    expect(await readFile(join(profile, "provider.json"), "utf8")).not.toContain(key);
    expect(modelSettings(profile, undefined, storage).status()).toEqual({ model: "gpt-4.1-mini", configuredProviders: ["openai"] });
  });
});

test("OpenAI constrains tool calls to the current Conversation and requires every field of each variant", async () => {
  await fixture(async profile => {
    const formats: any[] = [];
    const host = modelSettings(profile, undefined, storage, async (_, init) => {
      formats.push(JSON.parse(String(init.body)).response_format);
      return completed();
    });
    await host.configure("gpt-4.1", key);
    for (const tools of [[], ["create_markdown_file"], ["edit_inline", "create_markdown_file"]]) {
      await host.provider.answer({ messages: [{ role: "user", text: "Help" }], evidence: [],
        research: { kind: "markdown", source: { kind: "markdown", mode: "whole-file" }, tools },
      }, new AbortController().signal);
      const format = formats.at(-1);
      expect(format.type).toBe("json_schema");
      const schema = format.json_schema.schema;
      const calls = schema.properties.toolCalls;
      if (!tools.length) expect(calls).toMatchObject({ maxItems: 0, items: { type: "string" } });
      else expect(calls.items.anyOf.map((call: any) => call.properties.name.enum[0]).sort()).toEqual([...tools].sort());
      function check(node: any) {
        for (const keyword of Object.keys(node)) {
          expect(["type", "enum", "properties", "required", "additionalProperties", "anyOf", "items",
            "minItems", "maxItems", "minimum", "exclusiveMinimum", "maximum", "pattern", "minLength"]).toContain(keyword);
        }
        if (node.type === "object") {
          expect(node.additionalProperties).toBe(false);
          expect(node.required).toEqual(Object.keys(node.properties));
          Object.values(node.properties).forEach(check);
        }
        if (node.items) check(node.items);
        node.anyOf?.forEach(check);
      }
      check(schema);
    }
  });
});

test("OpenAI streams answer text only and reports a streamed refusal as content-filter", async () => {
  await fixture(async profile => {
    const chunks = [
      { id: "chatcmpl-stream", choices: [{ delta: { refusal: "Cannot help." }, finish_reason: null }] },
      { choices: [{ delta: {}, finish_reason: "stop" }] },
    ];
    const host = modelSettings(profile, undefined, storage, async () => new Response(
      chunks.map(chunk => "data: " + JSON.stringify(chunk) + "\n\n").join("") + "data: [DONE]\n\n",
      { headers: { "Content-Type": "text/event-stream" } }));
    await host.configure("gpt-4.1", key);
    expect(await host.provider.answer({ messages: [{ role: "user", text: "Question" }], evidence: [] }, new AbortController().signal))
      .toEqual({ status: "failed", code: "content-filter" });
  });
});

test("OpenAI sends focused Markdown and nested Conversation context and preserves Provider metadata in a copied Forest", async () => {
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
    await host.configure("gpt-4.1-mini", key);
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
      expect(saved.requests?.[0]).toMatchObject({ provider: "openai", body: { model: "gpt-4.1-mini" } });
    }
    expect((await readdir(copy)).includes("provider.json")).toBe(false);
    expect(JSON.stringify(await host.history.list(root))).not.toContain(key);
  });
});

test("OpenAI cancellation retains streamed answer text and retry creates a new persisted Attempt", async () => {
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
          controller.enqueue(new TextEncoder().encode("data: " + JSON.stringify({ id: "chatcmpl-partial", choices: [{ delta: { content: partial } }] }) + "\n\n"));
        },
      }), { headers: { "Content-Type": "text/event-stream" } });
    });
    await host.configure("gpt-4.1-mini", key);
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
    expect(traffic.every(call => call.provider === "openai" && call.model === "gpt-4.1-mini")).toBe(true);
  });
});

test("OpenAI failures are actionable, redact echoed keys and never complete truncated or invalid output", async () => {
  await fixture(async profile => {
    const outcomes: Array<{ response: () => Response; code: ProviderFailure }> = [
      { response: () => Response.json({ error: { message: "Bad " + key } }, { status: 401 }), code: "invalid-key" },
      { response: () => Response.json({ error: { message: key } }, { status: 403 }), code: "invalid-key" },
      { response: () => Response.json({ error: { message: key } }, { status: 429 }), code: "rate-limit" },
      { response: () => new Response(key, { status: 500 }), code: "unavailable" },
      { response: () => Response.json({ choices: [{ finish_reason: "content_filter", message: { content: "" } }] }), code: "content-filter" },
      { response: () => Response.json({ choices: [{ finish_reason: "length", message: { content } }] }), code: "unavailable" },
      { response: () => Response.json({ choices: [{ finish_reason: "stop", message: { content: "invalid JSON" } }] }), code: "unavailable" },
      { response: () => new Response('data: {"choices":[{"delta":{"content":"hello"}}]}\n\n', { headers: { "Content-Type": "text/event-stream" } }), code: "unavailable" },
      { response: () => { throw new Error("Transport echoed " + key); }, code: "unavailable" },
    ];
    for (const outcome of outcomes) {
      const host = modelSettings(profile, undefined, storage, async () => outcome.response());
      await host.configure("gpt-4.1", key);
      expect(await host.provider.answer({ messages: [{ role: "user", text: "Question" }], evidence: [] }, new AbortController().signal))
        .toEqual({ status: "failed", code: outcome.code });
      const [call] = await host.history.list();
      expect(call.status).toBe("failed");
      expect(JSON.stringify(await host.history.read(call.id))).not.toContain(key);
    }
  });
});

test("OpenAI credential removal and switching cancel slow requests without damaging the DeepSeek account", async () => {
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
    await host.configure("gpt-4.1-mini", key);
    const pending = host.provider.answer({ messages: [{ role: "user", text: "Question" }], evidence: [] }, new AbortController().signal);
    await started.promise;
    await host.clearKey("openai");
    expect(await pending).toEqual({ status: "canceled" });
    expect(host.status().configuredProviders).toEqual(["deepseek"]);
    expect(host.filesAccount().available).toBe(false);
    await host.configure("deepseek-flash", "");
    expect(host.filesAccount()).toMatchObject({ provider: "deepseek", available: true });
    slow = false;
    await host.configure("gpt-4.1", key);
    expect((await host.provider.answer({ messages: [{ role: "user", text: "Question" }], evidence: [] }, new AbortController().signal)).status).toBe("completed");
    const locked = modelSettings(profile, undefined, { ...storage, isEncryptionAvailable: () => false });
    await expect(locked.configure("gpt-4.1", "replacement")).rejects.toThrow("encryption unavailable");
  });
});

test("OpenAI rejects image evidence and foreign attachments before contacting the Provider", async () => {
  await fixture(async profile => {
    let dispatched = 0;
    const host = modelSettings(profile, undefined, storage, async () => { dispatched++; return completed(); });
    await host.configure("gpt-4.1-mini", key);
    for (const request of [
      { messages: [{ role: "user" as const, text: "Explain" }], evidence: [{ kind: "image" as const, id: "image-1", mimeType: "image/png" as const, bytes: new Uint8Array([1]) }] },
      { messages: [{ role: "user" as const, text: "Read file", modelFiles: [{ provider: "deepseek" as const, id: "file-1", filename: "source.md" }] }], evidence: [] },
    ]) await expect(host.provider.answer(request, new AbortController().signal)).rejects.toThrow("text context only");
    expect(dispatched).toBe(0);
  });
});

test("OpenAI completes a fragmented UTF-8 stream with durable answer text and token usage", async () => {
  await fixture(async profile => {
    const answer = "Research café — selected idea.";
    const structured = JSON.stringify({ answerMarkdown: answer, localCitations: [], toolCalls: [] });
    const frames = [
      { id: "chatcmpl-complete", choices: [{ delta: { content: structured.slice(0, 30) } }] },
      { id: "chatcmpl-complete", choices: [{ delta: { content: structured.slice(30) }, finish_reason: "stop" }] },
      { choices: [], usage: { prompt_tokens: 40, completion_tokens: 10, total_tokens: 50,
        prompt_tokens_details: { cached_tokens: 12 }, completion_tokens_details: { reasoning_tokens: 3 },
        prompt_cache_hit_tokens: 38, server_tool_use: { tool_search: 2 } } },
    ];
    const bytes = new TextEncoder().encode(frames.map(frame => "data: " + JSON.stringify(frame) + "\r\n\r\n").join("") + "data: [DONE]\r\n\r\n");
    const partials: string[] = [];
    const host = modelSettings(profile, undefined, storage, async () => new Response(new ReadableStream<Uint8Array>({
      start(controller) {
        for (let index = 0; index < bytes.length; index += 7) controller.enqueue(bytes.slice(index, index + 7));
        controller.close();
      },
    }), { headers: { "Content-Type": "text/event-stream", "x-request-id": "openai-header", "request-id": "secondary-header" } }));
    await host.configure("gpt-4.1-mini", key);
    expect(await host.provider.answer({ messages: [{ role: "user", text: "Question" }], evidence: [] },
      new AbortController().signal, undefined, undefined, async text => { partials.push(text); }))
      .toMatchObject({ status: "completed", answer: { text: answer } });
    expect(partials.at(-1)).toBe(answer);
    expect(partials.every(text => !text.includes("answerMarkdown"))).toBe(true);
    const [call] = await host.history.list();
    const saved = await host.history.read(call.id);
    expect(saved).toMatchObject({ providerRequestId: "openai-header", status: "completed" });
    expect(saved?.usage).toEqual({ inputTokens: 40, outputTokens: 10, totalTokens: 50,
      cacheHitTokens: 12, cacheMissTokens: 28, reasoningTokens: 3 });
  });
});
