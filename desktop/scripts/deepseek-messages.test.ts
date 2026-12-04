import { expect, test } from "bun:test";
import { answerDeepSeekMessages } from "../src/providers/deepseek-messages";
import { deepSeekFiles } from "../src/providers/deepseek-files";
import type { ChatProviderRequest } from "../src/shared/provider-contracts";
import { modelSettings } from "../src/host/model";
import { MockProvider } from "../src/providers/mock-provider";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

const id = "file-api-research";
const request = { evidence: [], messages: [{ role: "user" as const, text: "Explain this file", modelFile: { id, filename: "notes.md" } }] };
const sourceUrl = "https://example.com/paper";
const expansion = '\n<drawbridge>\n{"localCitations":[],"toolCalls":[{"name":"expand_source_context","sourceId":"source-1","range":{"unit":"line","from":2,"to":3}}]}\n</drawbridge>';
const answerMetadata = '\n<drawbridge>\n{"localCitations":[],"toolCalls":[]}\n</drawbridge>';
const flash = { model: "deepseek-flash", key: "secret-credential", structured: false, hosted: true };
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
    { type: "message_start", message: { usage: {} } },
    { type: "content_block_start", content_block: { type: "text", text: "" } },
    { type: "content_block_delta", delta: { type: "text_delta", text: "A " } },
    { type: "content_block_delta", delta: { type: "text_delta", text: "linked document." } },
    { type: "message_delta", delta: { stop_reason: "end_turn" }, usage: { output_tokens: 4 } },
    { type: "message_stop" },
  ].map(event => "data: " + JSON.stringify(event) + "\r\n\r\n").join("");
  const inspected: Array<string | undefined> = [];
  const scan: ChatProviderRequest = { ...request, evidence: [
    { kind: "image", id: "scan", mimeType: "image/png", page: 2, focus: false, bytes: Uint8Array.from([1, 2, 3]) },
  ] };
  const answer = await answerDeepSeekMessages(scan, new AbortController().signal, {
    model: "deepseek-flash", key: "fixture", structured: false,
    async inspect(snapshot) { inspected.push(snapshot.response); },
    async transport(url, init) {
      expect(url).toBe("https://api.deepseek.com/anthropic/v1/messages");
      expect(new Headers(init.headers).get("anthropic-beta")).toBe("files-api-2025-04-14");
      expect(new Headers(init.headers).get("x-api-key")).toBe("fixture");
      expect(JSON.parse(String(init.body))).toMatchObject({
        stream: true, messages: [{ role: "user", content: [
          { type: "text", text: "PDF page 2 (scan)" },
          { type: "image", source: { type: "base64", media_type: "image/png", data: "AQID" } },
          { type: "document", source: { type: "file", file_id: id } }, { type: "text", text: "Explain this file" },
        ] }],
      });
      return new Response(data, { headers: { "Content-Type": "text/event-stream" } });
    },
  });
  expect(answer).toMatchObject({ status: "completed", answer: { text: "A linked document." } });
  expect(JSON.parse(inspected.at(-1) ?? "")).toMatchObject({ usage: { output_tokens: 4 } });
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
    evidence: [{ kind: "text", id: "source-1", text: "First line." }] };
  const tool = { type: "server_tool_use", id: "read", name: "deepseek_read_url", input: { action: "read_link", url: sourceUrl } };
  const result = { type: "web_fetch_tool_result", tool_use_id: "read", kind: "read_link", signature: "page-signature",
    content: { type: "web_fetch_result", url: sourceUrl, content: { type: "document", title: "Page", source: { type: "text", data: "" } } } };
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
  const options = { ...flash, async transport(_url: string, init: RequestInit) {
    body = JSON.parse(String(init.body));
    return stream([block(0, { type: "text", text: "Answer." + answerMetadata }), ...end]);
  } };
  expect(await answerDeepSeekMessages(followUp, signal(), options)).toMatchObject({ status: "completed", answer: { text: "Answer." } });
  expect(body.messages).toMatchObject([
    { role: "user" },
    { role: "assistant", content: [
      { type: "thinking", thinking: "Preparing.", signature: "thinking-signature" }, tool, result,
      { type: "text", text: expansion.trimStart() },
    ] },
    { role: "user", content: [{ type: "text", text: expect.stringContaining("updated supplied source context") }] },
  ]);
  await answerDeepSeekMessages(followUp, signal(), { ...options, model: "deepseek-v4-pro" });
  expect(body.tools).toBeUndefined();
  expect(body.messages).toMatchObject([{ role: "user" }]);
});

test("offers Messages hosted tools for Flash only and drops refused streamed content from the snapshot", async () => {
  const scratch = await mkdtemp(path.join(tmpdir(), "drawbridge-messages-hosted-"));
  try {
    const storage = { isEncryptionAvailable: () => true, encryptString: () => Buffer.from("cipher"), decryptString: () => "fixture-secret" };
    const host = modelSettings(scratch, new MockProvider(), storage, async () => stream([
      block(0, { type: "text", text: "Provisional content" }),
      { type: "message_delta", delta: { stop_reason: "refusal" }, usage: { output_tokens: 4 } },
      { type: "message_stop" },
    ]));
    host.configure("deepseek-v4-pro", "fixture-secret", false, "messages");
    expect(host.provider.answerHosted).toBeUndefined();
    host.configure("deepseek-flash", "", false, "messages");
    const refused = await host.provider.answerHosted!({ messages: [{ role: "user", text: "Review." }], evidence: [] }, signal());
    expect(refused).toEqual({ status: "failed", code: "content-filter" });
    const last = host.history.list()[0];
    expect(last.endpoint).toBe("anthropic/v1/messages");
    const response = host.history.read(last.id)?.snapshot?.response;
    expect(JSON.parse(response!)).toMatchObject({ text: "", content: [], stop_reason: "refusal", usage: { output_tokens: 4 } });
    expect(response).not.toContain("Provisional content");
  } finally { await rm(scratch, { recursive: true, force: true }); }
});
