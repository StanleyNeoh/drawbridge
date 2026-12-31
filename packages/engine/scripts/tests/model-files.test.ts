import { expect, test } from "bun:test";
import { cp, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { modelSettings } from "../../src/host/services/provider";
import { MockModel } from "../../src/providers/mock/protocol/model";
import { ConversationJobs } from "../../src/jobs/conversation-attempts";
import { ForestStore } from "../../src/store/forest-store";

const credentials = new Map([
  ["fixture-first", "opaque-first"],
  ["fixture-second", "opaque-second"],
]);
const storage = {
  isEncryptionAvailable: () => true,
  encryptString: (value: string) => Buffer.from(credentials.get(value)!),
  decryptString: (value: Buffer) => [...credentials].find(([, token]) => token === value.toString())![0],
};

const first = {
  id: "file-api-first", object: "file", filename: "reading notes.md", bytes: 14, created_at: 1_800_000_000, purpose: "user_data",
};
const second = {
  id: "file-api-second", object: "file", filename: "document.pdf", bytes: 16, created_at: 1_800_000_010,
  purpose: "rich_layout_recognition", expires_at: Math.floor(Date.now() / 1000) + 3600,
};
const list = (data: unknown[], lastId?: string, hasMore = false) =>
  Response.json({ object: "list", data, last_id: lastId, has_more: hasMore });

test("ordered Provider files survive a portable Forest copy and use Flash file blocks", async () => {
  const scratch = await mkdtemp(path.join(tmpdir(), "drawbridge-file-attachment-"));
  const profile = path.join(scratch, "profile");
  const forest = path.join(scratch, "forest");
  const copy = path.join(scratch, "copy");
  try {
    await mkdir(profile);
    await mkdir(forest);
    await writeFile(path.join(profile, "provider.json"), JSON.stringify({
      model: "deepseek-flash", credentials: { deepseek: Buffer.from("opaque-first").toString("base64") },
    }));
    const sent: unknown[] = [];
    const settings = modelSettings(profile, new MockModel(), storage, async (url, init) => {
      if (url.endsWith("/files/" + first.id)) {
        return new Headers(init.headers).get("Authorization") === "Bearer fixture-first"
          ? Response.json(first) : Response.json({}, { status: 404 });
      }
      if (url.endsWith("/files/" + second.id)) return Response.json(second);
      expect(url).toBe("https://api.deepseek.com/chat/completions");
      const body = JSON.parse(String(init.body));
      expect(body.safety_check).toBeUndefined();
      expect(body.messages.some((message: { role: string }) => message.role === "latest_reminder")).toBe(false);
      if (body.response_format) {
        expect(body.tools).toBeUndefined();
        sent.push(body.messages.at(-1).content);
      }
      return Response.json({ choices: [{ finish_reason: "stop", message: { content: body.response_format
        ? JSON.stringify({ answerMarkdown: "The file was read.", localCitations: [], toolCalls: [] }) : "File research" } }] });
    });
    expect(settings.status()).toEqual({ model: "deepseek-flash", configuredProviders: ["deepseek"] });
    expect(JSON.parse(await Bun.file(path.join(profile, "provider.json")).text())).toEqual({
      model: "deepseek-flash", credentials: { deepseek: Buffer.from("opaque-first").toString("base64") },
    });
    const store = await ForestStore.open(forest);
    const manifestPath = path.join(forest, ".meta", "forest.json");
    const manifest = await store.readManifest();
    await writeFile(manifestPath, JSON.stringify({ ...manifest, settings: {
      ...manifest.settings, toolPreferences: { chat: { web_search: false } },
    } }));
    const jobs = new ConversationJobs(store, settings.provider);
    const references = [second, first].map(({ id }) => ({ id, provider: "deepseek" as const }));
    const attached = await settings.resolveAttachments(references);
    const receipt = await jobs.sendQuestion({ target: { kind: "standalone" }, question: "Summarise these files.", attachments: attached });
    await jobs.settled();
    expect((await store.readChat(receipt.chatId)).turns[0].attempt.status).toBe("completed");
    expect(sent).toContainEqual([{ type: "file", file_id: second.id }, { type: "file", file_id: first.id },
      { type: "text", text: "Summarise these files." }]);
    await cp(forest, copy, { recursive: true });
    const reopened = await ForestStore.open(copy);
    const copied = await reopened.readChat(receipt.chatId);
    expect(copied.turns[0].question.modelFiles).toEqual(attached);

    const turn = copied.turns[0];
    const { modelFiles: _attachments, ...legacyQuestion } = turn.question;
    await reopened.saveChat({ ...copied, turns: [{ ...turn,
      question: { ...legacyQuestion, modelFile: attached[1] },
      attempt: { id: turn.attempt.id, startedAt: turn.attempt.startedAt, status: "canceled", finishedAt: new Date().toISOString() },
    }] });
    sent.length = 0;
    const legacyJobs = new ConversationJobs(reopened, settings.provider);
    const legacyRetry = await legacyJobs.retry(copied.id, turn.question.id, turn.attempt.id, async files => {
      expect(files).toEqual([attached[1]]);
      await settings.resolveAttachments(files);
    });
    await legacyJobs.settled();
    const retried = (await reopened.readChat(copied.id)).turns[0];
    expect(retried.attempt.id).toBe(legacyRetry.attemptId);
    expect(retried.attempt.status).toBe("completed");
    expect(retried.question.modelFile).toEqual(attached[1]);
    expect(retried.question.modelFiles).toBeUndefined();
    expect(sent).toEqual([[{ type: "file", file_id: first.id }, { type: "text", text: "Summarise these files." }]]);
    await settings.configure("deepseek-flash", "fixture-second");
    await expect(settings.resolveAttachments([references[1]])).rejects.toThrow("unavailable to this DeepSeek account");
    await settings.configure("deepseek-v4-pro", "");
    await expect(settings.resolveAttachments([references[1]])).rejects.toThrow("does not support attachments");
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
});

test("DeepSeek enforces Store image size and request limits from live metadata", async () => {
  const profile = await mkdtemp(path.join(tmpdir(), "drawbridge-attachment-limits-"));
  const references = ["one", "two", "three", "four", "oversized"].map(name => ({
    id: "file-api-" + name, provider: "deepseek" as const,
  }));
  const settings = modelSettings(profile, undefined, storage, async url => {
    const id = new URL(url).pathname.split("/").at(-1)!;
    const bytes = (id === "file-api-oversized" ? 65 : 60) * 1024 * 1024;
    return Response.json({ ...first, id, bytes, filename: id.slice(9) + ".png" });
  });
  try {
    await settings.configure("deepseek-flash", "fixture-first");
    expect(await settings.resolveAttachments(references.slice(0, 3))).toHaveLength(3);
    await expect(settings.resolveAttachments(references.slice(0, 4))).rejects.toThrow("200 MiB total");
    await expect(settings.resolveAttachments(references.slice(-1))).rejects.toThrow("oversized.png · This file exceeds DeepSeek's 64 MiB");
  } finally {
    await rm(profile, { recursive: true, force: true });
  }
});

test("manages account files with cursor pages and a native-selected multipart upload", async () => {
  const profile = await mkdtemp(path.join(tmpdir(), "drawbridge-model-files-"));
  const filename = path.join(profile, second.filename);
  await writeFile(filename, "%PDF-1.7 fixture");
  const requests: string[] = [];
  const settings = modelSettings(profile, new MockModel(), storage, async (url, init) => {
    const endpoint = new URL(url);
    expect(endpoint.origin).toBe("https://api.deepseek.com");
    expect(init.redirect).toBe("error");
    expect(new Headers(init.headers).get("Authorization")).toBe("Bearer fixture-first");
    requests.push(init.method + " " + endpoint.pathname + endpoint.search);
    if (init.method === "POST") {
      const form = init.body as FormData;
      expect(new Headers(init.headers).has("Content-Type")).toBe(false);
      expect([...form.keys()]).toEqual(["purpose", "expires_after[anchor]", "expires_after[seconds]", "file"]);
      expect(form.get("purpose")).toBe("rich_layout_recognition");
      expect(form.get("expires_after[anchor]")).toBe("created_at");
      expect(form.get("expires_after[seconds]")).toBe("3600");
      const uploaded = form.get("file") as File;
      expect(uploaded.name).toBe(second.filename);
      expect(await uploaded.text()).toBe("%PDF-1.7 fixture");
      return Response.json(second);
    }
    if (init.method === "DELETE") {
      return Response.json({ id: second.id, object: "file", deleted: true });
    }
    if (endpoint.pathname === "/files/" + second.id) return Response.json(second, { headers: { "x-request-id": "metadata-request" } });
    if (endpoint.searchParams.has("after")) return list([second], second.id);
    return list([first], first.id, true);
  });
  try {
    expect(settings.filesAccount()).toMatchObject({ available: true, provider: "mock", revision: 0 });
    expect(await settings.files.list(0)).toEqual({ files: [], nextCursor: undefined });
    await settings.configure("deepseek-flash", "fixture-first");
    const { revision } = settings.filesAccount();
    const page = await settings.files.list(revision, { limit: 1, order: "asc" });
    expect(page).toEqual({
      files: [{ id: first.id, filename: first.filename, bytes: 14, createdAt: first.created_at, purpose: "user_data" }],
      nextCursor: first.id,
    });
    const next = await settings.files.list(revision, { after: page.nextCursor, limit: 1, order: "asc" });
    expect(next.files[0]).toMatchObject({ id: second.id, expiresAt: second.expires_at });
    expect(next.nextCursor).toBeUndefined();
    expect(await settings.files.read(revision, second.id)).toEqual(next.files[0]);
    expect(await settings.files.upload(revision, { purpose: "user_data" }, async () => undefined)).toBeNull();
    const uploaded = await settings.files.upload(revision, {
      purpose: "rich_layout_recognition", expiresAfterSeconds: 3600,
    }, async () => filename);
    expect(uploaded).toEqual(next.files[0]);
    await settings.files.remove(revision, second.id);
    expect(requests).toEqual([
      "GET /files?limit=1&order=asc",
      "GET /files?after=file-api-first&limit=1&order=asc",
      "GET /files/file-api-second",
      "POST /files",
      "DELETE /files/file-api-second",
    ]);
    const history = await settings.history.list();
    expect(history.filter(call => call.provider === "mock")).toMatchObject([
      { scope: "app", feature: "Provider Store", status: "completed" },
    ]);
    const calls = history.filter(call => call.provider === "deepseek");
    expect(calls).toHaveLength(5);
    expect(calls.every(call => call.scope === "app" && call.feature === "Provider Store" && call.status === "completed")).toBe(true);
    const records = await Promise.all(calls.map(call => settings.history.read(call.id)));
    expect(records.map(call => call?.request?.method).sort()).toEqual(["DELETE", "GET", "GET", "GET", "POST"]);
    const upload = records.find(call => call?.request?.method === "POST");
    const body = upload?.request?.body;
    expect(body?.kind === "form" && body.parts.find(part => part.name === "file")?.value).toMatchObject({
      kind: "binary", filename: second.filename, bytes: 16,
    });
    expect(JSON.stringify(body)).not.toContain(Buffer.from("%PDF-1.7 fixture").toString("base64"));
    expect(upload?.providerRequestId).toBeUndefined();
    expect(records.find(call => call?.endpoint === "files/file-api-second" && call.request?.method === "GET")?.providerRequestId)
      .toBe("metadata-request");
    expect(JSON.stringify(records)).not.toContain("fixture-first");
  } finally {
    await rm(profile, { recursive: true, force: true });
  }
});

test("a credential change invalidates old cursors, in-flight responses, and open file pickers", async () => {
  const profile = await mkdtemp(path.join(tmpdir(), "drawbridge-model-files-account-"));
  let finish: ((response: Response) => void) | undefined;
  let pendingSignal: AbortSignal | null | undefined;
  let requests = 0;
  const settings = modelSettings(profile, new MockModel(), storage, async (_url, init) => {
    requests += 1;
    pendingSignal = init.signal;
    return new Promise(resolve => { finish = resolve; });
  });
  try {
    await settings.configure("deepseek-flash", "fixture-first");
    const { revision } = settings.filesAccount();
    await settings.configure("deepseek-v4-pro", "");
    expect(settings.filesAccount().revision).toBe(revision);
    const staleList = settings.files.list(revision);
    let pick: ((filename: string) => void) | undefined;
    const staleUpload = settings.files.upload(revision, { purpose: "user_data" },
      () => new Promise(resolve => { pick = resolve; }));
    const failed = Promise.allSettled([staleList, staleUpload]);
    await settings.configure("deepseek-flash", "fixture-second");
    expect(settings.filesAccount().revision).toBe(revision + 1);
    expect(pendingSignal?.aborted).toBe(true);
    finish!(list([first]));
    pick!("should-never-be-opened.md");
    expect(await failed).toEqual([
      { status: "rejected", reason: expect.objectContaining({ message: expect.stringContaining("credential changed") }) },
      { status: "rejected", reason: expect.objectContaining({ message: expect.stringContaining("credential changed") }) },
    ]);
    await expect(settings.files.remove(revision, first.id)).rejects.toThrow("credential changed");
    expect(requests).toBe(1);
    settings.clearKey("deepseek");
    expect(settings.filesAccount()).toMatchObject({ available: false, provider: "deepseek", revision: revision + 2 });
  } finally {
    await rm(profile, { recursive: true, force: true });
  }
});

test("validates IPC inputs and maps provider failures without leaking response bodies", async () => {
  const profile = await mkdtemp(path.join(tmpdir(), "drawbridge-model-files-failures-"));
  let respond = () => new Response("Bearer fixture-first", { status: 401 });
  let requests = 0;
  const settings = modelSettings(profile, new MockModel(), storage, async () => {
    requests += 1;
    return respond();
  });
  try {
    await settings.configure("deepseek-flash", "fixture-first");
    const { revision } = settings.filesAccount();
    await expect(settings.files.read(revision, "file-api-first/../second")).rejects.toThrow("Invalid DeepSeek file ID");
    await expect(settings.files.list(revision, { limit: 0 })).rejects.toThrow("Invalid DeepSeek file listing options");
    await expect(settings.files.upload(revision, { purpose: "user_data", expiresAfterSeconds: 3599 }, async () => {
      throw new Error("Invalid options opened the picker");
    })).rejects.toThrow("expiration");
    expect(requests).toBe(0);
    await expect(settings.files.list(revision)).rejects.toThrow("did not accept the configured API key");
    respond = () => new Response("not found", { status: 404 });
    await expect(settings.files.read(revision, first.id)).rejects.toThrow("deleted, expired, or is unavailable");
    respond = () => new Response("rate limit", { status: 429 });
    await expect(settings.files.list(revision)).rejects.toThrow("file request limit");
    respond = () => list([], "");
    expect(await settings.files.list(revision)).toEqual({ files: [] });
    respond = () => list([first], first.id, true);
    await expect(settings.files.list(revision, { after: first.id })).rejects.toThrow("valid next page cursor");
    respond = () => Response.json({ id: first.id, object: "file", deleted: false });
    await expect(settings.files.remove(revision, first.id)).rejects.toThrow("invalid file response");
  } finally {
    await rm(profile, { recursive: true, force: true });
  }
});
