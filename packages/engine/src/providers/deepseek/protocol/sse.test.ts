import { expect, test } from "bun:test";
import { answerDeepSeek } from "./requests";
import type { ProviderTransport } from "../../traffic";
import { answerDeepSeekMessages } from "./messages";
import { latestReminder } from "./chat-exchange";
import { openAIStream } from "../../chat/openai-stream";
import type { ChatProviderRequest } from "../../../shared/provider-contracts";

function fragmented(data: string) {
  const bytes = new TextEncoder().encode(data);
  return new Response(new ReadableStream({
    start(controller) {
      for (let offset = 0; offset < bytes.length; offset += 3) controller.enqueue(bytes.subarray(offset, offset + 3));
      controller.close();
    },
  }), { headers: { "Content-Type": "text/event-stream" } });
}

function frames(events: Array<Record<string, unknown> | "[DONE]">) {
  return fragmented(": keepalive\r\n\r\n" + events.map(event =>
    "data: " + (event === "[DONE]" ? event : JSON.stringify(event)) + "\r\n\r\n").join(""));
}

const signal = () => new AbortController().signal;

test("a text-only model receives the readable PDF pages and reports omitted page images", async () => {
  const result = await answerDeepSeek({
    messages: [{ role: "user", text: "Summarize this PDF." }],
    evidence: [
      { id: "text-page", kind: "text", text: "Readable PDF text.", location: { kind: "pdf", page: 1 } },
      { id: "scan", kind: "image", mimeType: "image/png", bytes: Uint8Array.of(1, 2, 3), page: 2, focus: false },
    ],
  }, signal(), {
    model: "deepseek-v4-pro", readKey: () => "fixture", structured: true,
    async transport(_url, init) {
      const { messages } = JSON.parse(String(init.body));
      expect(JSON.parse(messages[1].content)).toEqual({
        sourceContext: [{ sourceId: "text-page", kind: "pdf", text: "Readable PDF text.", location: { kind: "pdf", page: 1 } }],
        unavailable: ["PDF page 2 (this model cannot read images)"],
      });
      expect(messages[2]).toEqual({ role: "user", content: "Summarize this PDF." });
      const content = JSON.stringify({ answerMarkdown: "Summary of the text page.", localCitations: [], toolCalls: [] });
      return Response.json({ choices: [{ finish_reason: "stop", message: { content } }] });
    },
  });
  expect(result).toMatchObject({ status: "completed", answer: { text: "Summary of the text page." } });
});

test("assembles a fragmented Chat Completions stream with UTF-8, a native title and final usage", async () => {
  const stream = frames([
    { id: "chatcmpl-fixture", choices: [{ delta: { content: "Résumé " } }] },
    { choices: [{ delta: { content: "🌿" } }] },
    { choices: [{ delta: { title: "Title" }, finish_reason: "stop" }] },
    { choices: [], usage: { prompt_tokens: 2, completion_tokens: 5 } },
    "[DONE]",
  ]);
  expect(JSON.parse(await openAIStream(stream, "chat/completions", signal()))).toEqual({
    id: "chatcmpl-fixture",
    choices: [{ message: { content: "Résumé 🌿", title: "Title" }, finish_reason: "stop" }],
    usage: { prompt_tokens: 2, completion_tokens: 5 },
  });
});

test("a streamed refusal preserves status and usage while withholding preceding response text", async () => {
  const stream = frames([
    { choices: [{ delta: { content: "Provisional text." } }] },
    { choices: [{ delta: {}, finish_reason: "content_filter" }] },
    { choices: [], usage: { total_tokens: 12 } },
    "[DONE]",
  ]);
  expect(JSON.parse(await openAIStream(stream, "chat/completions", signal()))).toEqual({
    choices: [{ finish_reason: "content_filter", message: { content: "" } }],
    usage: { total_tokens: 12 },
  });
});

test("hosted Flash keeps its final streaming citations, activity and continuation signature", async () => {
  const url = "https://example.com/paper";
  const serverCalls = [{ index: 0, reasoning_content: "", calls: [{ index: 0, id: "link", type: "deepseek_read_url",
    kind: "read_link", status: "completed", action: { type: "read_link", url }, page: { url, title: "Paper" }, signature: "seal" }] }];
  const request = { messages: [{ role: "user" as const, text: "Summarize the paper" }], evidence: [] };
  const result = await answerDeepSeek(request, signal(), { model: "deepseek-flash", readKey: () => "fixture-credential",
    structured: false, hosted: true, transport: async (endpoint, options) => {
      expect(endpoint).toEndWith("/chat/completions");
      expect(JSON.parse(String(options.body))).toMatchObject({ stream: true, stream_options: { include_usage: true } });
      return frames([
        { choices: [{ server_tool_event: { type: "call_started", step: 0, call: serverCalls[0].calls[0] } }] },
        { choices: [{ delta: { content: "\u{1f33f} The paper confirms it." } }] },
        { choices: [{ delta: { content: '\n<drawbridge>\n{"localCitations":[],"toolCalls":[]}\n</drawbridge>' } }] },
        { choices: [{ finish_reason: "stop", delta: { server_tool_calls: serverCalls,
          annotations: [{ type: "url_citation", url_citation: { url, title: "Paper", start_index: 2, end_index: 23 } }] } }] },
        { choices: [], usage: { total_tokens: 17 } }, "[DONE]",
      ]);
    } });
  expect(result).toMatchObject({ status: "completed", answer: {
    text: "\u{1f33f} The paper confirms it.", citations: [{ claim: { from: 3, to: 24 }, evidenceIds: ["web-1"] }],
    web: { sources: [{ id: "web-1", url, title: "Paper" }], activity: [{ kind: "open", status: "completed", page: { url } }] },
  } });
  const completion = JSON.parse(await openAIStream(frames([
    { choices: [{ delta: { content: "Answer" } }] },
    { choices: [{ finish_reason: "stop", delta: { server_tool_calls: serverCalls } }] }, "[DONE]",
  ]), "chat/completions", signal()));
  expect(completion.choices[0].message.server_tool_calls).toEqual(serverCalls);
});

test("reads the terminal Responses payload and rejects a truncated stream for either protocol", async () => {
  const response = { status: "completed", title: "Complete", output: [{ type: "message" }], usage: { total_tokens: 17 } };
  const delta = { type: "response.output_text.delta", delta: "Preliminary 🌿" };
  expect(JSON.parse(await openAIStream(frames([delta, { type: "response.completed", response }]), "responses", signal()))).toEqual(response);
  const incomplete = { status: "incomplete", incomplete_details: { reason: "content_filter" }, output: [] };
  expect(JSON.parse(await openAIStream(
    frames([delta, { type: "response.incomplete", response: incomplete }]), "responses", signal(),
  ))).toEqual(incomplete);
  await expect(openAIStream(frames([delta]), "responses", signal())).rejects.toThrow("before its final stream frame");
  await expect(openAIStream(frames([{ choices: [{ finish_reason: "stop" }] }]), "chat/completions", signal()))
    .rejects.toThrow("before its final stream frame");
});

test("reads CR and mixed line endings but requires a complete terminal SSE event", async () => {
  const delta = 'data: {"choices":[{"delta":{"content":"Résumé 🌿"},\rdata: "finish_reason":"stop"}]}\r\n\r';
  const open = (body: string) => openAIStream(fragmented(body), "chat/completions", signal());
  expect(JSON.parse(await open(delta + "data: [DONE]\r\r")).choices[0].message.content).toBe("Résumé 🌿");
  await expect(open(delta + "data: [DONE]\r")).rejects.toThrow("before its final stream frame");
});

const question: ChatProviderRequest = { messages: [{ role: "user", text: "Explain this result." }], evidence: [] };
const codecOptions = { model: "deepseek-flash", structured: false };
const codecs = [
  { name: "Chat Completions", run: (signal: AbortSignal, transport: ProviderTransport) =>
    answerDeepSeek(question, signal, { ...codecOptions, transport, readKey: () => "fixture" }) },
  { name: "Responses", run: (signal: AbortSignal, transport: ProviderTransport) =>
    answerDeepSeek(question, signal, { ...codecOptions, transport, responses: true, readKey: () => "fixture" }) },
  { name: "Messages", run: (signal: AbortSignal, transport: ProviderTransport) =>
    answerDeepSeekMessages(question, signal, { ...codecOptions, transport, key: "fixture" }) },
];

for (const codec of codecs) {
  test(`${codec.name} cancels a pending transport before response headers`, async () => {
    const controller = new AbortController();
    const request = Promise.withResolvers<Response>();
    const started = Promise.withResolvers<void>();
    const result = codec.run(controller.signal, () => {
      started.resolve();
      return request.promise;
    });
    await started.promise;
    controller.abort();
    expect(await result).toEqual({ status: "canceled" });
    request.resolve(new Response(null, { status: 204 }));
  });

  test(`${codec.name} classifies HTTP failures and refuses incomplete or errored streams`, async () => {
    const unauthenticated = await codec.run(signal(), async () => new Response("Invalid credentials", { status: 401 }));
    expect(unauthenticated).toEqual({ status: "failed", code: "invalid-key" });
    const limited = await codec.run(signal(), async () => new Response("Quota exhausted", { status: 429 }));
    expect(limited).toEqual({ status: "failed", code: "rate-limit" });
    const refused = await codec.run(signal(), async () => Response.json({ error: { message: "Content exists risk." } }, { status: 400 }));
    expect(refused).toEqual({ status: "failed", code: "content-filter" });
    const incomplete = await codec.run(signal(), async () => frames([{ type: "ping" }]));
    expect(incomplete).toEqual({ status: "failed", code: "unavailable" });
    const errored = await codec.run(signal(), async () => frames([{ type: "error", error: "Provider closed early" }]));
    expect(errored).toEqual({ status: "failed", code: "unavailable" });
  });

  test(`${codec.name} cancels a pending read even when the transport leaves the body open`, async () => {
    const controller = new AbortController();
    const reading = Promise.withResolvers<void>();
    const canceled = Promise.withResolvers<unknown>();
    const body = new ReadableStream<Uint8Array>({
      pull() { reading.resolve(); },
      cancel(reason) { canceled.resolve(reason); },
    }, { highWaterMark: 0 });
    const pending = codec.run(controller.signal, async () => new Response(body, {
      headers: { "Content-Type": "text/event-stream" },
    }));
    await reading.promise;
    controller.abort(new Error("Canceled by researcher"));
    expect(await pending).toEqual({ status: "canceled" });
    expect(await canceled.promise).toBe(controller.signal.reason);
    expect(body.locked).toBe(false);
  });
}

test("sends a metadata reminder only when opted in and using Chat Completions", async () => {
  expect(latestReminder(new Date(2026, 11, 4, 12))).toEqual({ role: "latest_reminder", content: "2026-12-04,Friday,,App,English" });
  const request = { messages: [{ role: "user" as const, text: "Earlier context" }, { role: "user" as const, text: "Latest question" }],
    evidence: [] };
  const requests: Record<string, unknown>[] = [];
  const transport: ProviderTransport = async (url, options) => {
    requests.push(JSON.parse(String(options.body)));
    if (url.endsWith("/responses")) {
      return frames([{ type: "response.completed", response: { status: "completed", output: [{ type: "message",
        role: "assistant", content: [{ type: "output_text", text: 'Answer.\n<drawbridge>\n{"localCitations":[],"toolCalls":[]}\n</drawbridge>' }] }] } }]);
    }
    return frames([
      { choices: [{ delta: { content: "Answer." }, finish_reason: "stop" }] }, "[DONE]",
    ]);
  };
  const options = { model: "deepseek-flash", readKey: () => "fixture-credential", structured: false, transport };
  expect(await answerDeepSeek(request, signal(), options)).toMatchObject({ status: "completed" });
  expect(await answerDeepSeek(request, signal(), { ...options, clientContext: true })).toMatchObject({ status: "completed" });
  expect(await answerDeepSeek(request, signal(), { ...options, clientContext: true, model: "deepseek-v4-pro", hosted: true }))
    .toMatchObject({ status: "completed" });
  expect(requests[0].messages).toMatchObject([{ role: "system" }, { role: "user" }, { role: "user" }]);
  expect(requests[1].messages).toMatchObject([
    { role: "system" }, { role: "user", content: "Earlier context" },
    { role: "latest_reminder", content: expect.stringMatching(/^\d{4}-\d{2}-\d{2},\w+,,App,English$/) },
    { role: "user", content: "Latest question" },
  ]);
  expect(requests[2].input).toEqual(request.messages.map(({ role, text }) => ({ role, content: text })));
});
