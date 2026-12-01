const test = require("node:test");
const assert = require("node:assert/strict");
const { setTimeout: delay } = require("node:timers/promises");
const { deepseekAnswer } = require("../src/deepseek.cjs");

const apiKey = "mock-key-kept-in-host";
const question = "What does the passage mean?";
const answer = 'data: {"choices":[{"delta":{"content":"Hello 世界"}}]}\r\n\r\n';
const stop = 'data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\r\n\r\n';
const done = "data: [DONE]\r\n\r\n";

async function collect(input, options) {
  const chunks = [];
  for await (const chunk of deepseekAnswer(input, { apiKey, ...options })) chunks.push(chunk);
  return chunks;
}

test("DeepSeek sends selected text and bounded chat history, and streams only answer text", async () => {
  const history = Array.from({ length: 8 }, (_, i) => [
    { role: "user", content: "Question " + i, path: "local-only" },
    { role: "assistant", content: "Answer " + i, reasoning_content: "local-only" }
  ]).flat();
  const source = { quote: "Quoted evidence", relativePath: "private.pdf", prefix: "local-only", revision: "local-only" };
  const content = ": keepalive\r\n\r\n" + 'data: {"choices":\r\ndata: [{"delta":{"reasoning_content":"hidden"}}]}\r\n\r\n' + answer + stop + done;
  const chunks = await collect({ question, history, source }, { fetchImpl: async (url, options) => {
    assert.equal(url, "https://api.deepseek.com/chat/completions");
    assert.equal(options.method, "POST");
    assert.equal(options.redirect, "error");
    assert.equal(options.headers.Authorization, "Bearer " + apiKey);
    assert.doesNotMatch(options.body, /local-only|private\.pdf|mock-key/);
    const payload = JSON.parse(options.body);
    assert.equal(payload.model, "deepseek-flash");
    assert.equal(payload.stream, true);
    assert.equal(payload.thinking.type, "disabled");
    assert.deepEqual(payload.messages.slice(1, -1), history.slice(-12).map(({ role, content }) => ({ role, content })));
    assert.deepEqual(JSON.parse(payload.messages.at(-1).content), { selectedPassage: source.quote, question });
    return new Response(new ReadableStream({ start(controller) {
      for (const byte of Buffer.from(content)) controller.enqueue(Uint8Array.of(byte));
      controller.close();
    } }));
  } });
  assert.deepEqual(chunks, ["Hello 世界"]);
});

test("DeepSeek omits oversized history and sends a plain unanchored question", async () => {
  const history = [{ role: "user", content: "earlier" }, { role: "assistant", content: "x".repeat(24000) }];
  assert.deepEqual(await collect({ question, history }, { fetchImpl: async (url, options) => {
    const { messages } = JSON.parse(options.body);
    assert.deepEqual(messages.slice(1), [{ role: "user", content: question }]);
    return new Response((answer + stop + done).replaceAll("\r\n", "\n"));
  } }), ["Hello 世界"]);
});

test("DeepSeek checks the key, request size and cancellation before transmission", async () => {
  let requests = 0;
  const fetchImpl = () => { requests++; throw new Error("unexpected request"); };
  await assert.rejects(collect({ question }, { apiKey: " ", fetchImpl }), /Set your DeepSeek API key/);
  await assert.rejects(collect({ question: "q".repeat(16001) }, { fetchImpl }), /Shorten the question/);
  await assert.rejects(collect({ question, source: { quote: "p".repeat(16001) } }, { fetchImpl }), /Select a passage/);
  await assert.rejects(collect({ question }, { fetchImpl, signal: AbortSignal.abort() }), { name: "AbortError" });
  assert.equal(requests, 0);
});

test("DeepSeek errors give actionable feedback without exposing the response body or transport error", async () => {
  for (const [status, expected] of [[401, /API key/], [402, /balance/], [429, /rate limit/], [503, /503/]]) {
    await assert.rejects(collect({ question }, { fetchImpl: async () => new Response(apiKey, { status }) }), error => {
      assert.match(error.message, expected);
      assert.ok(!error.message.includes(apiKey));
      return true;
    });
  }
  await assert.rejects(collect({ question }, { fetchImpl: () => { throw new Error(apiKey); } }), /connection to DeepSeek failed/);
});

test("DeepSeek rejects malformed, truncated, filtered and empty streams", async () => {
  for (const [stream, expected] of [
    [answer + stop, /incomplete/],
    [answer + done, /incomplete/],
    [stop + done, /empty/],
    ["data: invalid\n\n", /invalid response/],
    ['data: {"error":{"message":"' + apiKey + '"}}\n\n', /could not finish/],
    [answer + stop.replace('"stop"', '"length"') + done, /output limit/],
    [answer + stop.replace('"stop"', '"content_filter"') + done, /content filter/]
  ]) {
    await assert.rejects(collect({ question }, { fetchImpl: async () => new Response(stream) }), expected);
  }
});

test("DeepSeek forwards cancellation and limits request duration", async () => {
  const controller = new AbortController();
  const pending = collect({ question }, { signal: controller.signal, fetchImpl: async (url, { signal }) => {
    controller.abort();
    signal.throwIfAborted();
  } });
  await assert.rejects(pending, { name: "AbortError" });
  await assert.rejects(collect({ question }, {
    timeoutMs: 5, fetchImpl: (url, { signal }) => delay(2000, undefined, { signal })
  }), /timed out/);
});
