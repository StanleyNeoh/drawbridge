import { test, expect } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { modelSettings } from "../src/host/model";
import type { ChatProviderRequest } from "../src/shared/provider-contracts";
import { MockProvider } from "../src/providers/mock-provider";
import { parseDocumentRevision, type ChatRequestSnapshot } from "../src/shared/forest-contracts";

test("live transport restricts destinations, separates credentials, and validates cited claims", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "drawbridge-provider-"));
  let code = 200;
  let wireBody: Record<string, unknown> = {};
  let writingReply: string | undefined;
  const storage = { isEncryptionAvailable: () => true, encryptString: () => Buffer.from("encrypted"),
    decryptString: () => "synthetic-test-key" };
  const transport = async (url: string, init: RequestInit) => {
    expect(url).toBe("https://api.deepseek.com/chat/completions");
    expect(init.redirect).toBe("error");
    expect((init.headers as Record<string,string>).Authorization).toBe("Bearer synthetic-test-key");
    expect(String(init.body)).not.toContain("synthetic-test-key");
    wireBody = JSON.parse(String(init.body));
    const output = { text: "The disk is round.", claims: [
      { quote: "round", evidenceIds: ["public-1", "unknown"] }, { quote: "absent", evidenceIds: ["public-1"] },
    ] };
    return Response.json({ choices: [{ message: { content: writingReply ?? JSON.stringify(output) } }] }, { status: code });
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
    expect(snapshots[0]).toEqual({provider:"deepseek",prompt:"What shape?",body:wireBody});
    await settings.provider.answer({ ...request, evidence:[{ id:"crop",kind:"image",mimeType:"image/png",bytes:new Uint8Array([1,2,3]) }] }, signal, inspect);
    expect(JSON.stringify(wireBody)).toContain("data:image/png;base64,AQID");
    expect(JSON.parse(snapshots[1].response!).choices[0].message.content).toContain("The disk is round.");
    expect(JSON.stringify(snapshots[2])).toContain("[image omitted]");
    expect(JSON.stringify(snapshots)).not.toMatch(/data:image|synthetic-test-key|Authorization/i);
    if (reply.status !== "completed") throw new Error("Expected a completed provider reply");
    expect(reply.answer.citations).toEqual([{ claim: { from: 12, to: 17 }, evidenceIds: ["public-1"] }]);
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
