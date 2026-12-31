import { expect, test } from "bun:test";
import { ModelCallHistory } from "../../src/host/services/provider-traffic/history";
import { answerDeepSeekMessages } from "../../src/providers/deepseek/protocol/messages";
import { deepSeekFiles } from "../../src/providers/deepseek/protocol/files";
import type { ChatRequestSnapshot } from "../../src/shared/forest-contracts";
import type { ChatProviderRequest } from "../../src/shared/provider-contracts";

const id = "file-api-research";
const request = { evidence: [], messages: [{ role: "user" as const, text: "Explain this file", modelFiles: [{ provider: "deepseek" as const, id, filename: "notes.md" }] }] };
const sourceUrl = "https://example.com/paper";
const expansion = '\n<drawbridge>\n{"localCitations":[],"toolCalls":[{"name":"request_anchor_context","range":{"from":2,"to":3}}]}\n</drawbridge>';
const answerMetadata = '\n<drawbridge>\n{"localCitations":[],"toolCalls":[]}\n</drawbridge>';
const flash = { model: "deepseek-flash" as const, key: "secret-credential", structured: false, hosted: true };
const signal = () => new AbortController().signal;

function stream(events: unknown[]) {
  const data = events.map(event => "data: " + JSON.stringify(event) + "\r\n\r\n").join("");
  return new Response(data, { headers: { "Content-Type": "text/event-stream" } });
}

function block(index: number, content: Record<string, unknown>) { return { type: "content_block_start", index, content_block: content }; }
function delta(index: number, content: Record<string, unknown>) { return { type: "content_block_delta", index, delta: content }; }
const end = [{ type: "message_delta", delta: { stop_reason: "end_turn" } }, { type: "message_stop" }];

test("uses the Messages file beta header and restores the streamed answer and usage", async () => {
  const data = [
    { type: "message_start", message: { usage: { input_tokens: 13, cache_read_input_tokens: 3 } } },
    { type: "content_block_start", content_block: { type: "text", text: "" } },
    { type: "content_block_delta", delta: { type: "text_delta", text: "A " } },
    { type: "content_block_delta", delta: { type: "text_delta", text: "linked document." } },
    { type: "message_delta", delta: { stop_reason: "end_turn" }, usage: { output_tokens: 4 } },
    { type: "message_stop" },
  ].map(event => "data: " + JSON.stringify(event) + "\r\n\r\n").join("");
  const inspected: ChatRequestSnapshot[] = [];
  const scan: ChatProviderRequest = { ...request, instructions: "Use the attached sources. fixture-credential", evidence: [
    { kind: "image", id: "scan", mimeType: "image/png", page: 2, focus: false, bytes: Uint8Array.from([1, 2, 3]) },
  ] };
  const answer = await answerDeepSeekMessages(scan, new AbortController().signal, {
    model: "deepseek-flash", key: "fixture-credential", structured: false,
    async inspect(snapshot) { inspected.push(snapshot); },
    async transport(url, init) {
      expect(url).toBe("https://api.deepseek.com/anthropic/v1/messages");
      expect(new Headers(init.headers).get("anthropic-beta")).toBe("files-api-2025-04-14");
      expect(new Headers(init.headers).get("x-api-key")).toBe("fixture-credential");
      expect(JSON.parse(String(init.body))).toMatchObject({
        stream: true, system: "Use the attached sources. fixture-credential", messages: [{ role: "user", content: [
          { type: "text", text: "PDF page 2 (context only, cannot be cited)" },
          { type: "image", source: { type: "base64", media_type: "image/png", data: "AQID" } },
          { type: "document", source: { type: "file", file_id: id } }, { type: "text", text: "Explain this file" },
        ] }],
      });
      return new Response(data, { headers: { "Content-Type": "text/event-stream" } });
    },
  });
  expect(answer).toMatchObject({ status: "completed", answer: { text: "A linked document." } });
  expect(inspected[0].body).toMatchObject({
    system: "Use the attached sources. [redacted]",
    messages: [{ role: "user", content: [
      { type: "text", text: "PDF page 2 (context only, cannot be cited)" },
      { type: "image", source: { type: "base64", media_type: "image/png", data: "[image omitted]" } },
      { type: "document", source: { type: "file", file_id: id } }, { type: "text", text: "Explain this file" },
    ] }],
  });
  expect(JSON.stringify(inspected)).not.toMatch(/AQID|fixture-credential/);
  expect(JSON.parse(inspected.at(-1)?.response ?? "")).toMatchObject({ usage: { input_tokens: 13, cache_read_input_tokens: 3, output_tokens: 4 } });
});

test("normalizes Anthropic-compatible file listings and deletion results", async () => {
  const metadata = { id, type: "file", filename: "notes.md", size_bytes: 64, mime_type: "text/markdown", created_at: "2026-12-04T00:00:00Z" };
  const api = deepSeekFiles(async (url, init) => {
    expect(url).toContain("https://api.deepseek.com/anthropic/v1/files");
    expect(new Headers(init.headers).get("anthropic-beta")).toBe("files-api-2025-04-14");
    if (init.method === "DELETE") return Response.json({ id, type: "file_deleted" });
    if (url.endsWith(id)) return Response.json(metadata);
    expect(url).toContain("after_id=file-api-first");
    expect(url).not.toContain("order");
    return Response.json({ data: [metadata], has_more: false });
  }, () => ({ key: "fixture", signal: new AbortController().signal }), () => true);
  const row = { id, filename: "notes.md", bytes: 64, mediaType: "text/markdown", expiryUnknown: true };
  expect((await api.list(0, { after: "file-api-first", order: "desc" })).files[0]).toMatchObject(row);
  expect(await api.read(0, id)).toMatchObject(row);
  await api.remove(0, id);
});

test("joins streamed hosted tool activity to its provider citations by block index", async () => {
  const question: ChatProviderRequest = { messages: [{ role: "user", text: "Find the source." }], evidence: [] };
  const claim = "🌿 Claim from source.";
  const answer = await answerDeepSeekMessages(question, signal(), { ...flash, async transport(url, init) {
    expect(url).toBe("https://api.deepseek.com/anthropic/v1/messages");
    expect(JSON.parse(String(init.body))).toMatchObject({
      thinking: { type: "enabled" },
      tools: [
        { type: "deepseek_web_search", name: "deepseek_web_search" },
        { type: "deepseek_read_url", name: "deepseek_read_url" },
      ],
    });
    return stream([
      block(0, { type: "server_tool_use", id: "search", name: "deepseek_web_search", input: { action: "search", queries: ["exact query"] } }),
      block(1, { type: "server_tool_use", id: "read", name: "deepseek_read_url", input: { action: "read_link", url: sourceUrl } }),
      block(2, { type: "web_fetch_tool_result", tool_use_id: "read", signature: "signed-document",
        content: { type: "web_fetch_result", url: sourceUrl, content: { type: "document", title: "Cached title" } } }),
      block(3, { type: "web_search_tool_result", tool_use_id: "search", content: [{ type: "web_search_result", url: sourceUrl, title: "Result title" }] }),
      block(4, { type: "server_tool_use", id: "error", name: "deepseek_read_url", input: { action: "read_link", url: "https://example.com/denied" } }),
      block(5, { type: "web_fetch_tool_result", tool_use_id: "error", content: { type: "web_fetch_tool_result_error", error_code: "url_not_allowed" } }),
      block(6, { type: "text", text: "Intro. " }),
      block(7, { type: "text", text: "🌿 " }),
      delta(7, { type: "text_delta", text: "Claim from source." }),
      delta(7, { type: "citations_delta", citation: { type: "web_search_result_location", url: sourceUrl, title: "Cited source", cited_text: claim } }),
      delta(7, { type: "citations_delta", citation: { type: "web_search_result_location", url: "https://example.com/mismatch", cited_text: "Unrelated text." } }),
      block(8, { type: "text", text: answerMetadata }),
      ...end,
    ]);
  } });
  expect(answer).toMatchObject({ status: "completed", answer: {
    text: "Intro. " + claim, citations: [{ claim: { from: 7, to: 7 + claim.length }, evidenceIds: ["web-1"] }],
    web: {
      sources: [{ kind: "web", id: "web-1", url: sourceUrl, title: "Cited source" }],
      searches: [{ query: "exact query", status: "completed" }],
      activity: [
        { kind: "search", status: "completed", queries: ["exact query"], hits: [{ url: sourceUrl, title: "Result title" }] },
        { kind: "open", status: "completed", page: { url: sourceUrl, title: "Cached title" } },
        { kind: "open", status: "failed", page: { url: "https://example.com/denied" } },
      ],
    },
  } });
});

test("passes signed Messages results through an eligible context expansion round", async () => {
  const question: ChatProviderRequest = { messages: [{ role: "user", text: "Summarize the passage." }],
    research: { kind: "pdf", source: { kind: "pdf", mode: "all-pages" }, tools: ["request_anchor_context", "create_markdown_file"] },
    evidence: [{ kind: "text", id: "source-1", text: "First line." }] };
  const tool = { type: "server_tool_use", id: "read", name: "deepseek_read_url", input: { action: "read_link", url: sourceUrl } };
  const result = { type: "web_fetch_tool_result", tool_use_id: "read", kind: "read_link", signature: "page-signature",
    content: { type: "web_fetch_result", url: sourceUrl, content: { type: "document", title: "Page",
      source: { type: "text", data: "The fetched document text." } } } };
  const first = await answerDeepSeekMessages(question, signal(), { ...flash, async transport() {
    return stream([
      block(0, { type: "thinking", thinking: "" }),
      delta(0, { type: "thinking_delta", thinking: "Preparing." }),
      delta(0, { type: "signature_delta", signature: "thinking-signature" }),
      block(1, tool), block(2, result), block(3, { type: "text", text: expansion.trimStart() }), ...end,
    ]);
  } });
  if (first.status !== "completed" || !first.answer.hostedContinuation) throw new Error("Expected a hosted continuation");
  expect(first.answer.hostedContinuation).toMatchObject({ endpoint: "anthropic/v1/messages", model: "deepseek-flash" });
  const followUp = { ...question, hostedHistory: [
    { endpoint: "responses" as const, items: [{ role: "assistant", content: "Other compatible protocol" }] },
    first.answer.hostedContinuation,
  ] };
  let body: Record<string, unknown> = {};
  const snapshots: ChatRequestSnapshot[] = [];
  const options = { ...flash,
    async inspect(snapshot: ChatRequestSnapshot) { snapshots.push(snapshot); },
    async transport(_url: string, init: RequestInit) {
      body = JSON.parse(String(init.body));
      return stream([block(0, { type: "text", text: "Answer." + answerMetadata }),
        block(1, { type: "image", source: { type: "base64", media_type: "image/png", data: "AQID" } }), ...end]);
    },
  };
  expect(await answerDeepSeekMessages(followUp, signal(), options)).toMatchObject({ status: "completed", answer: { text: "Answer." } });
  expect(body.messages).toMatchObject([
    { role: "user" },
    { role: "assistant", content: [
      { type: "thinking", thinking: "Preparing.", signature: "thinking-signature" }, tool, result,
      { type: "text", text: expansion.trimStart() },
    ] },
    { role: "user", content: [{ type: "text", text: expect.stringContaining("updated supplied source context") }] },
  ]);
  expect(snapshots[0].body.messages).toMatchObject([
    { role: "user" },
    { role: "assistant", content: [{ type: "thinking" }, tool, result, { type: "text" }] },
    { role: "user" },
  ]);
  expect(JSON.parse(snapshots[1].response ?? "")).toMatchObject({ content: [
    { type: "text", text: "Answer." + answerMetadata },
    { type: "image", source: { type: "base64", media_type: "image/png", data: "[image omitted]" } },
  ] });
  await answerDeepSeekMessages(followUp, signal(), { ...options, model: "deepseek-v4-pro" });
  expect(body.tools).toBeUndefined();
  expect(body.messages).toMatchObject([{ role: "user" }]);
});

test("the Messages adapter drops refused streamed content from the Conversation snapshot", async () => {
  let response: string | undefined;
  const refused = await answerDeepSeekMessages({ messages: [{ role: "user", text: "Review." }], evidence: [] }, signal(), {
    ...flash, inspect: async snapshot => { response = snapshot.response; },
    transport: async () => stream([
      block(0, { type: "text", text: "Provisional content" }),
      { type: "message_delta", delta: { stop_reason: "refusal" }, usage: { output_tokens: 4 } },
      { type: "message_stop" },
    ]),
  });
  expect(refused).toEqual({ status: "failed", code: "content-filter" });
  expect(JSON.parse(response!)).toMatchObject({ text: "", content: [], stop_reason: "refusal", usage: { output_tokens: 4 } });
  expect(response).not.toContain("Provisional content");
});

test("redacts echoed Messages images in the Conversation snapshot for HTTP failures", async () => {
  const image = { type: "image", source: { type: "base64", media_type: "image/png", data: "AQID" } };
  const error = { message: "Image rejected for " + flash.key, content: [image, { type: "text", text: "Original prompt." }] };
  const responses = [JSON.stringify({ error }), '{"error":' + JSON.stringify(error), "Provider rejected " + flash.key,
    'Provider rejected: {"type":"image","source":{"type":"base64","media_type":"image/png","data":"AQ. Contact support.'];
  const snapshots: ChatRequestSnapshot[] = [];
  for (const raw of responses) {
    const answer = await answerDeepSeekMessages({ messages: [{ role: "user", text: "Original prompt." }], evidence: [
      { kind: "image", id: "scan", mimeType: "image/png", bytes: Uint8Array.from([1, 2, 3]) },
    ] }, signal(), {
      ...flash,
      async inspect(snapshot) { snapshots.push(snapshot); },
      async transport(_url, init) {
        expect(JSON.parse(String(init.body)).messages[0].content).toContainEqual(image);
        return new Response(raw, { status: 400 });
      },
    });
    expect(answer).toEqual({ status: "failed", code: "unavailable" });
  }
  expect(JSON.parse(snapshots[1].response!)).toEqual({ error: { message: "Image rejected for [redacted]",
    content: [{ ...image, source: { ...image.source, data: "[image omitted]" } }, { type: "text", text: "Original prompt." }] } });
  expect(snapshots[3].response).toBe("[unreadable response omitted]");
  expect(snapshots[5].response).toBe("Provider rejected [redacted]");
  expect(snapshots[7].response).toBe("[unreadable response omitted]");
});

function sourceFirstImageEcho(block: string, ending: string) {
  return `{"source":${JSON.stringify(JSON.parse(block).source)}${ending}`;
}

test.each([
  ["quoted", (block: string) => block],
  ["twice-serialized", (block: string) => JSON.stringify(block)],
  ["escaped opening delimiter", (block: string) => JSON.stringify(block).replace("{", String.raw`\u007b`)],
  ["truncated twice-serialized", (block: string) => JSON.stringify(block).slice(0, -3)],
  ["truncated", (block: string) => block.slice(0, -1)],
  ["unclosed data", (block: string) => block.slice(0, -3)],
  ["truncated in the Image type", (block: string) => sourceFirstImageEcho(block, ',"type":"ima')],
] as const)("explicit binary capture keeps %s Image bytes in Provider Traffic while omitting them from the Conversation diagnostic", async (_kind, quote) => {
  const history = new ModelCallHistory();
  history.binaryCapture(undefined, true);
  const snapshots: ChatRequestSnapshot[] = [];
  const image = { type: "image", source: { type: "base64", media_type: "image/png", data: "/wABAg==" } };
  const question: ChatProviderRequest = { messages: [{ role: "user", text: "Inspect this." }], evidence: [
    { kind: "image", id: "scan", mimeType: "image/png", bytes: Uint8Array.from([255, 0, 1, 2]) },
  ] };
  const diagnostic = `Invalid image: ${quote(JSON.stringify(image).replace("/wABAg==", "\\/wABAg=="))}. Try a different format.`;
  const reply = await history.request(async (_url, init) => {
    const sentImage = JSON.parse(String(init.body)).messages[0].content.find((block: { type: string }) => block.type === "image");
    expect(sentImage).toEqual(image);
    return Response.json({ error: { message: diagnostic, data: image.source.data } }, { status: 400 });
  }, { feature: "Conversation reply" }, async snapshot => { snapshots.push(snapshot); }, capture =>
    answerDeepSeekMessages(question, signal(), { ...flash, ...capture }));

  expect(reply).toEqual({ status: "failed", code: "unavailable" });
  const record = await history.read(snapshots[0].callId!);
  expect(record?.request?.body).toMatchObject({ kind: "json", data: { messages: [
    { content: expect.arrayContaining([image]) },
  ] } });
  expect(record?.response).toMatchObject({ status: 400, body: { kind: "json", data: { error: {
    message: diagnostic, data: image.source.data,
  } } } });
  expect(JSON.parse(snapshots[1].response!)).toEqual({ error: {
    message: `Invalid image: ${quote('{"type":"image","source":{"type":"base64","media_type":"image/png","data":"[image omitted]"}}')}. Try a different format.`,
    data: image.source.data,
  } });
});

test.each([
  ["a complete Image echo", (block: string) => `{"blocks":[${block}],"data":"AQID"}`, true],
  ["an Image echo following quoted prose", (block: string) => `"Unsupported." ${block}`, true],
  ["a truncated Image echo", (block: string) => `{"type":"document","source":{"type":"base64","data":"AQID"}}. ${block.slice(0, -1)}`, true],
  ["a truncated twice-serialized Image echo", (block: string) => `{"data":"AQID"}. ${JSON.stringify(block).slice(0, -3)}`, true],
  ["a reordered and truncated Image echo", (block: string) => {
    const { type, source } = JSON.parse(block);
    return JSON.stringify({ source: { data: source.data, media_type: source.media_type, type: source.type }, type }).slice(0, -1);
  }, true],
  ["a cut before the Image type", (block: string) => sourceFirstImageEcho(block, ""), true],
  ["a cut after the type key", (block: string) => sourceFirstImageEcho(block, ',"type"'), true],
  ["a cut before the type value", (block: string) => sourceFirstImageEcho(block, ',"type":'), true],
  ["a cut in the Image type", (block: string) => sourceFirstImageEcho(block, ',"type":"ima'), true],
  ["a complete document type", (block: string) => sourceFirstImageEcho(block, ',"type":"document"'), false],
  ["a complete non-string type", (block: string) => sourceFirstImageEcho(block, ',"type":null'), false],
] as const)("preserves plain-text Messages diagnostic prose with %s", async (_kind, format, redact) => {
  const images = { type: "image", source: { type: "base64", media_type: "image/png", data: "AQID" } };
  let response: string | undefined;
  const reply = await answerDeepSeekMessages({ messages: [{ role: "user", text: "Inspect this." }], evidence: [
    { kind: "image", id: "scan", mimeType: "image/png", bytes: Uint8Array.from([1, 2, 3]) },
  ] }, signal(), {
    ...flash, inspect: async snapshot => { response = snapshot.response; },
    transport: async () => new Response(`Image rejected: ${format(JSON.stringify(images))}. Contact support.`, { status: 400 }),
  });
  expect(reply).toEqual({ status: "failed", code: "unavailable" });
  const expected = redact ? '{"type":"image","source":{"type":"base64","media_type":"image/png","data":"[image omitted]"}}' : JSON.stringify(images);
  expect(response).toBe(`Image rejected: ${format(expected)}. Contact support.`);
});

test("redacts quoted Images from hosted Messages history only when sent in that request", async () => {
  const content = [{ type: "image", source: { type: "base64", media_type: "image/png", data: "AQID" } }];
  const question: ChatProviderRequest = { messages: [{ role: "user", text: "Inspect this." }], evidence: [], hostedHistory: [
    { endpoint: "anthropic/v1/messages", model: flash.model, items: [{ role: "assistant", content }] },
  ] };
  const snapshots: ChatRequestSnapshot[] = [];
  const options = { ...flash, async inspect(snapshot: ChatRequestSnapshot) { snapshots.push(snapshot); },
    async transport(_url: string, init: RequestInit) {
      const assistant = JSON.parse(String(init.body)).messages.find((message: { role: string }) => message.role === "assistant");
      return Response.json({ error: { message: `Provider status: {"data":"AQID"}. Invalid image: ${JSON.stringify(assistant?.content[0] ?? content[0])}` } }, { status: 400 });
    },
  };
  await answerDeepSeekMessages(question, signal(), options);
  await answerDeepSeekMessages({ ...question, hostedHistory: [] }, signal(), options);
  expect(JSON.parse(snapshots[1].response!).error.message).toBe('Provider status: {"data":"AQID"}. Invalid image: {"type":"image","source":{"type":"base64","media_type":"image/png","data":"[image omitted]"}}');
  expect(JSON.parse(snapshots[3].response!).error.message).toBe(`Provider status: {"data":"AQID"}. Invalid image: ${JSON.stringify(content[0])}`);
});
