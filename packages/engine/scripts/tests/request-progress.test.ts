import { expect, jest, test } from "bun:test";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { modelSettings } from "../../src/host/services/provider";
import { ForestStore } from "../../src/store/forest-store";
import { ConversationJobs } from "../../src/jobs/conversation-attempts";

const storage = {
  isEncryptionAvailable: () => true,
  encryptString: (value: string) => Buffer.from(value),
  decryptString: (value: Buffer) => value.toString(),
};
const question = { messages: [{ role: "user" as const, text: "Question" }], evidence: [] };
const creditGuidance = "The Provider reported insufficient credits or quota. Check billing and usage limits in your Provider account, then retry.";

async function withProfile(run: (profile: string) => Promise<void>) {
  const profile = await mkdtemp(join(tmpdir(), "drawbridge-request-progress-"));
  try { await run(profile); } finally { await rm(profile, { recursive: true, force: true }); }
}

test("explicit credit failures retain actionable guidance when a Conversation is reopened and do not echo raw errors", async () => {
  await withProfile(async profile => {
    const secret = "synthetic-progress-secret";
    const host = modelSettings(profile, undefined, storage, async () => Response.json({ error: {
      code: "insufficient_quota", message: "Account credits exhausted " + secret,
    } }, { status: 429 }));
    await host.configure("gpt-4.1-mini", secret);
    const root = join(profile, "Forest");
    await mkdir(root);
    const jobs = new ConversationJobs(await ForestStore.open(root), host.provider);
    const receipt = await jobs.sendQuestion({ target: { kind: "standalone" }, question: "Question" });
    await jobs.settled();
    const saved = (await (await ForestStore.open(root)).readChat(receipt.chatId)).turns[0].attempt;
    expect(saved).toMatchObject({ status: "failed", statusMessage: creditGuidance });
    expect(JSON.stringify(saved)).not.toContain(secret);
    expect((await host.history.list())[0]?.status).toBe("failed");
  });
});

test("unavailable Models offer selection guidance without leaking account information", async () => {
  await withProfile(async profile => {
    const host = modelSettings(profile, undefined, storage, async () => Response.json({ error: {
      code: "model_not_found", message: "private account details",
    } }, { status: 404 }));
    await host.configure("gpt-4.1-mini", "synthetic-key");
    expect(await host.provider.answer(question, new AbortController().signal)).toMatchObject({
      status: "failed", statusMessage: "The selected Model is unavailable for this account. Choose an available Model in Settings or check Model access in your Provider account, then retry.",
    });
  });
});

test("Provider permission errors explain account access without echoing their raw message", async () => {
  await withProfile(async profile => {
    const host = modelSettings(profile, undefined, storage, async () => Response.json({ error: {
      code: "permission_denied", message: "private account details",
    } }, { status: 403 }));
    await host.configure("gpt-4.1-mini", "synthetic-key");
    expect(await host.provider.answer(question, new AbortController().signal)).toMatchObject({
      status: "failed", statusMessage: "The Provider denied permission. Check your account status and API key permissions, or choose a Model your account can access, then retry.",
    });
  });
});

test("DeepSeek completes a reply that keeps streaming past the request timeout", async () => {
  await withProfile(async profile => {
    jest.useFakeTimers();
    try {
      const host = modelSettings(profile, undefined, storage, async () => {
        const frames = [
          'data: ' + JSON.stringify({ choices: [{ delta: { content: '{"answerMarkdown":"First' } }] }),
          ': keepalive',
          'data: ' + JSON.stringify({ choices: [{ delta: { content: ' second","localCitations":[],"toolCalls":[]}' }, finish_reason: "stop" }] }),
          'data: [DONE]',
        ];
        return new Response(new ReadableStream({
          pull(controller) {
            jest.advanceTimersByTime(35_000);
            controller.enqueue(new TextEncoder().encode(frames.shift() + "\n\n"));
            if (!frames.length) controller.close();
          },
        }, { highWaterMark: 0 }), { headers: { "Content-Type": "text/event-stream" } });
      });
      await host.configure("deepseek-flash", "synthetic-key");
      const partials: string[] = [];
      const result = await host.provider.answer(question, new AbortController().signal, undefined, undefined,
        async text => { partials.push(text); });
      expect(partials[0]).toBe("First");
      expect(result).toMatchObject({ status: "completed", answer: { text: "First second" } });
      expect(await host.history.list()).toMatchObject([{ status: "completed" }]);
    } finally { jest.useRealTimers(); }
  });
});

test("DeepSeek times out a stalled stream and records the partial response", async () => {
  await withProfile(async profile => {
    jest.useFakeTimers();
    try {
      let canceled = false;
      const host = modelSettings(profile, undefined, storage, async () => new Response(new ReadableStream({
        start(controller) {
          controller.enqueue(new TextEncoder().encode('data: {"choices":[{"delta":{"content":"partial"}}]}\n\n'));
        },
        pull() { jest.advanceTimersByTime(60_001); },
        cancel() { canceled = true; },
      }, { highWaterMark: 0 }), { headers: { "Content-Type": "text/event-stream" } }));
      await host.configure("deepseek-flash", "synthetic-key");
      expect(await host.provider.answer(question, new AbortController().signal)).toEqual({ status: "failed", code: "timeout" });
      expect(canceled).toBe(true);
      const [call] = await host.history.list();
      expect(await host.history.read(call.id)).toMatchObject({ status: "failed", response: { partial: true } });
    } finally { jest.useRealTimers(); }
  });
});

test("a Provider request that stalls before headers times out instead of remaining active", async () => {
  await withProfile(async profile => {
    jest.useFakeTimers();
    try {
      const host = modelSettings(profile, undefined, storage, async (_url, { signal }) => {
        const pending = new Promise<Response>((_resolve, reject) => signal?.addEventListener("abort", () => reject(signal.reason), { once: true }));
        jest.advanceTimersByTime(60_001);
        return pending;
      });
      await host.configure("gpt-4.1-mini", "synthetic-key");
      expect(await host.provider.answer(question, new AbortController().signal)).toEqual({ status: "failed", code: "timeout" });
      expect((await host.history.list())[0]?.status).toBe("failed");
    } finally { jest.useRealTimers(); }
  });
});
