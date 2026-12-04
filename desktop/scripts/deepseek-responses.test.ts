import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { modelSettings } from "../src/host/model";
import { MockProvider } from "../src/providers/mock-provider";
import { answerDeepSeek } from "../src/providers/deepseek";
import type { ChatProviderRequest, HostedContinuation } from "../src/shared/provider-contracts";
import type { ChatRequestSnapshot } from "../src/shared/forest-contracts";

const storage = {
  isEncryptionAvailable: () => true,
  encryptString: () => Buffer.from("encrypted-profile-fixture"),
  decryptString: () => "fixture-responses-key",
};
const dataUrl = "data:image/png;base64,AQID";
const request: ChatProviderRequest = {
  includeTitle: true,
  evidence: [
    { kind: "image", id: "region", mimeType: "image/png", bytes: Uint8Array.from([1, 2, 3]) },
    { kind: "image", id: "scan", mimeType: "image/png", page: 2, focus: false, bytes: Uint8Array.from([1, 2, 3]) },
  ],
  messages: [
    { role: "user", text: "Use the uploaded figure.", modelFile: { id: "file-api-image", filename: "diagram.png" } },
    { role: "assistant", text: "I can compare those sources." },
    { role: "user", text: "Use the source document.", modelFile: { id: "file-api-document", filename: "notes.pdf" } },
  ],
};

function response(text: string, fields: Record<string, unknown> = {}) {
  const terminal = {
    type: "response.completed",
    response: {
      status: "completed",
      output: [{ type: "message", role: "assistant", content: [{ type: "output_text", text }] }],
      ...fields,
    },
  };
  return new Response("data: " + JSON.stringify(terminal) + "\n\n", { headers: { "Content-Type": "text/event-stream" } });
}

test("explicit Flash Responses persists and sends correct text, image and uploaded file blocks", async () => {
  const profile = await mkdtemp(path.join(tmpdir(), "drawbridge-explicit-responses-"));
  try {
    const snapshots: ChatRequestSnapshot[] = [];
    let pathCalls: string[] = [];
    const transport = async (url: string, init: RequestInit) => {
      const endpoint = new URL(url);
      expect(endpoint.origin).toBe("https://api.deepseek.com");
      expect(init.redirect).toBe("error");
      expect(new Headers(init.headers).get("authorization")).toBe("Bearer fixture-responses-key");
      pathCalls.push(endpoint.pathname);
      if (endpoint.pathname.startsWith("/files/")) {
        const id = endpoint.pathname.split("/").at(-1);
        const image = id === "file-api-image";
        return Response.json({
          id, object: "file", filename: image ? "diagram.png" : "notes.pdf", bytes: 30,
          created_at: 1_796_313_600, purpose: image ? "user_data" : "text_recognition",
        });
      }
      if (endpoint.pathname === "/chat/completions")
        return Response.json({ choices: [{ finish_reason: "stop", message: {
          content: '{"answerMarkdown":"Default answer.","toolCalls":[],"localCitations":[]}',
        } }] });
      expect(endpoint.pathname).toBe("/responses");
      const body = JSON.parse(String(init.body));
      expect(body).toMatchObject({ stream: true, title: { enabled: true }, text: { format: { type: "json_object" } }, input: [
        { role: "user", content: [{ type: "input_text", text: "<focus>Selected image (region)</focus>" }, { type: "input_image", image_url: dataUrl }] },
        { role: "user", content: [{ type: "input_text", text: "PDF page 2 (scan)" }, { type: "input_image", image_url: dataUrl }] },
        { role: "user", content: [{ type: "input_image", file_id: "file-api-image" }, { type: "input_text", text: "Use the uploaded figure." }] },
        { role: "assistant", content: "I can compare those sources." },
        { role: "user", content: [{ type: "input_file", file_id: "file-api-document" }, { type: "input_text", text: "Use the source document." }] },
      ] });
      expect(body.messages).toBeUndefined();
      expect(body.stream_options).toBeUndefined();
      expect(body.tools).toBeUndefined();
      return response('{"answerMarkdown":"Combined answer.","toolCalls":[],"localCitations":[]}', {
        title: "Responses title",
        usage: { input_tokens: 15, input_tokens_details: { cached_tokens: 5 }, output_tokens: 4 },
        fixtureEcho: dataUrl,
      });
    };
    const model = modelSettings(profile, new MockProvider(), storage, transport);
    expect(() => model.configure("deepseek-flash", "fixture-responses-key", false, "invalid")).toThrow("Invalid model");
    model.configure("deepseek-flash", "fixture-responses-key", false, "responses", true);
    const reopened = modelSettings(profile, new MockProvider(), storage, transport);
    expect(reopened.status()).toMatchObject({ protocol: "responses", clientContext: true });
    const signal = new AbortController().signal;
    expect(await reopened.provider.answer(request, signal, async snapshot => { snapshots.push(snapshot); })).toMatchObject({
      status: "completed", answer: { text: "Combined answer.", title: "Responses title" },
    });
    expect(pathCalls).toEqual(["/files/file-api-image", "/files/file-api-document", "/responses"]);
    expect(snapshots.map(snapshot => snapshot.endpoint)).toEqual(["responses", "responses"]);
    expect(JSON.stringify(snapshots)).not.toMatch(/data:image|fixture-responses-key|latest_reminder/);
    expect(JSON.parse(snapshots.at(-1)?.response ?? "")).toMatchObject({
      fixtureEcho: "[image omitted]", usage: { input_tokens_details: { cached_tokens: 5 } },
    });
    reopened.configure("deepseek-flash", "", false, "openai");
    expect(reopened.status().protocol).toBeUndefined();
    pathCalls = [];
    expect(await reopened.provider.answer({ messages: [{ role: "user", text: "Default." }], evidence: [] }, signal))
      .toMatchObject({ status: "completed", answer: { text: "Default answer." } });
    expect(pathCalls).toEqual(["/chat/completions"]);
  } finally { await rm(profile, { recursive: true, force: true }); }
});

test("hosted Flash Responses preserves terminal citations and only replays compatible signed results", async () => {
  const article = "https://example.com/source";
  const page = { type: "web_search_call", status: "completed", kind: "read_link", signature: "signed-page",
    action: { type: "open_page", url: article }, page: { url: article, title: "Source page" } };
  const expansion = '<drawbridge>\n{"localCitations":[],"toolCalls":[{"name":"expand_source_context","sourceId":"root","range":{"unit":"line","from":5,"to":7}}]}\n</drawbridge>';
  const outputText = 'Source claim.\n<drawbridge>\n{"localCitations":[],"toolCalls":[]}\n</drawbridge>';
  const old: HostedContinuation[] = [
    { endpoint: "chat/completions", model: "deepseek-flash", items: [{ incompatible: "chat" }] },
    { endpoint: "responses", model: "deepseek-v4-pro", items: [{ incompatible: "pro" }] },
  ];
  const openRequest: ChatProviderRequest = { messages: [{ role: "user", text: "What does the source say?" }], evidence: [], includeTitle: true };
  let round = 0;
  const options: Parameters<typeof answerDeepSeek>[2] = {
    model: "deepseek-flash", readKey: storage.decryptString, structured: false, hosted: true, responses: true, clientContext: true,
    transport: async (url, init) => {
      expect(url).toBe("https://api.deepseek.com/responses");
      const body = JSON.parse(String(init.body));
      expect(body).toMatchObject({
        stream: true, text: { format: { type: "text" } }, title: { enabled: true },
        tools: [{ type: "deepseek_web_search" }, { type: "deepseek_read_url" }],
      });
      expect(JSON.stringify(body.input)).not.toMatch(/incompatible|latest_reminder/);
      if (round > 0) expect(body.input).toContainEqual(page);
      return response("", { title: "Hosted Responses", output: [page, {
        type: "message", role: "assistant", content: [{
          type: "output_text", text: round++ === 0 ? expansion : outputText,
          annotations: [{ type: "url_citation", title: "Source page", url: article, start_index: 0, end_index: 12 }],
        }],
      }] });
    },
  };
  const signal = new AbortController().signal;
  const first = await answerDeepSeek({ ...openRequest, hostedHistory: old }, signal, options);
  if (first.status !== "completed" || !first.answer.hostedContinuation) throw new Error("Missing Responses continuation");
  expect(first.answer.hostedContinuation).toMatchObject({ endpoint: "responses", model: "deepseek-flash" });
  expect(await answerDeepSeek({ ...openRequest, hostedHistory: [...old, first.answer.hostedContinuation] }, signal, options))
    .toMatchObject({ status: "completed", answer: {
      title: "Hosted Responses", text: "Source claim.", citations: [{ evidenceIds: ["web-1"] }],
      web: { sources: [{ url: article }], activity: [{ kind: "open", status: "completed", page: { url: article } }] },
    } });
});

test("switching protocols aborts in-flight explicit Responses", async () => {
  const profile = await mkdtemp(path.join(tmpdir(), "drawbridge-responses-protocol-switch-"));
  try {
    let send: (value: Response) => void = () => {};
    let active: AbortSignal | null | undefined;
    const model = modelSettings(profile, new MockProvider(), storage, async (_url, options) => {
      active = options.signal;
      return new Promise(resolve => { send = resolve; });
    });
    model.configure("deepseek-flash", "fixture-responses-key", false, "responses");
    const answer = model.provider.answer({ messages: [{ role: "user", text: "Start" }], evidence: [] }, new AbortController().signal);
    model.configure("deepseek-flash", "", false, "messages");
    expect(active?.aborted).toBe(true);
    send(response('{"answerMarkdown":"Stale answer.","toolCalls":[],"localCitations":[]}'));
    expect(await answer).toEqual({ status: "canceled" });
  } finally { await rm(profile, { recursive: true, force: true }); }
});
