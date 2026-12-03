import { test, expect } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { modelSettings } from "../src/host/model";
import type { ChatProviderRequest } from "../src/shared/provider-contracts";
import { MockProvider } from "../src/providers/mock-provider";
import { parseDocumentRevision, type ChatRequestSnapshot } from "../src/shared/forest-contracts";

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
    expect(url).toBe("https://api.deepseek.com/chat/completions");
    expect(init.redirect).toBe("error");
    expect((init.headers as Record<string,string>).Authorization).toBe("Bearer synthetic-test-key");
    expect(String(init.body)).not.toContain("synthetic-test-key");
    wireBody = JSON.parse(String(init.body));
    return Response.json({ choices: [{ finish_reason: finish, message: { content: writingReply ?? JSON.stringify(output) } }] }, { status: code });
  };
  try {
    const settings = modelSettings(dir, new MockProvider(), storage, transport);
    expect(() => settings.configure("deepseek-flash", "")).toThrow();
    settings.configure("deepseek-flash", "synthetic-test-key");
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
    expect(snapshots[0]).toEqual({provider:"deepseek",prompt:"What shape?",body:wireBody});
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
      JSON.stringify({ ...output, localCitations: [{ answerQuote: "round", evidence: [{ sourceId: "public-1", quote: null }] }] }),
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
    const edit = await settings.provider.propose({
      document: { text: "A round disk.", revision },
      selection: { quote: "round" },
      messages: [{ role: "user", text: "Use the geometric term." }],
    }, signal);
    expect(edit).toMatchObject({ status: "completed", answer: {
      baseRevision: revision, edits: [{ before: "round", replacement: "circular", from: 2, to: 7 }],
    } });
    expect(wireBody.messages).toMatchObject([
      { role: "system" }, { role: "user", content: "Source excerpts\ndocument\nA round disk." },
      { role: "user", content: "Use the geometric term." },
      { role: "user", content: expect.stringContaining("Selected passage: round") },
    ]);
    writingReply = "circular.";
    expect(await settings.complete("The disk is ")).toBe("circular.");
    expect(wireBody.messages).toMatchObject([
      { role: "system" },
      { role: "user", content: expect.stringContaining("Return only the continuation.\nThe disk is ") },
    ]);
    for (const [status, failure] of [[401, "invalid-key"], [429, "rate-limit"], [503, "unavailable"]] as const) {
      code = status;
      expect(await settings.provider.answer(request, signal)).toEqual({ status: "failed", code: failure });
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("both configured models use their supported hosted web endpoint and native annotations", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "drawbridge-hosted-"));
  const storage = { isEncryptionAvailable: () => true, encryptString: () => Buffer.from("encrypted"), decryptString: () => "test" };
  const article = "https://example.com/article";
  const annotation = { type: "url_citation", url: article, start_index: 2, end_index: 6 };
  const settings = modelSettings(dir, new MockProvider(), storage, async (url, init) => {
    const body = JSON.parse(String(init.body));
    if (body.model === "deepseek-flash") {
      expect(url).toBe("https://api.deepseek.com/chat/completions");
      expect(body.response_format).toEqual({ type: "text" });
      expect(body.tools).toEqual([{ type: "deepseek_web_search" }, { type: "deepseek_read_url" }]);
      return Response.json({ choices: [{ finish_reason: "stop", message: {
        content: "🌿 Test", annotations: [{ type: "url_citation", url_citation: annotation }],
      } }] });
    }
    expect(url).toBe("https://api.deepseek.com/responses");
    expect(body.tools).toEqual([{ type: "web_search" }]);
    expect(body.text.format).toEqual({ type: "text" });
    return Response.json({ status: "completed", output: [
      { type: "web_search_call", status: "completed", action: { type: "search", query: "example" } },
      { type: "message", role: "assistant", content: [{ type: "output_text", text: "🌿 Test", annotations: [annotation] }] },
    ] });
  });
  try {
    expect(settings.provider.answerHosted).toBeUndefined();
    for (const model of ["deepseek-flash", "deepseek-v4-pro"]) {
      settings.configure(model, "test");
      const reply = await settings.provider.answerHosted!({ messages: [{ role: "user", text: "Find an article." }], evidence: [] }, new AbortController().signal);
      expect(reply).toMatchObject({ status: "completed", answer: { text: "🌿 Test", citations: [{ claim: { from: 3, to: 7 }, evidenceIds: ["web-1"] }],
        web: { sources: [{ kind: "web", url: article }] } } });
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
