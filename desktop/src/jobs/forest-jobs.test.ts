import { test, expect } from "bun:test";
import { cp, mkdtemp, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { ForestStore } from "../store/forest-store";
import type { ChatProviderRequest, ModelProvider, ProviderReply, ChatProviderAnswer } from "../shared/provider-contracts";
import { branchAnswerFixture, markdownEditsFixture } from "../shared/provider-fixtures";
import { ForestJobs } from "./forest-jobs";
import { MockProvider } from "./mock-provider";

async function withForest(run: (store: ForestStore, dir: string) => Promise<void>) {
  const dir = await mkdtemp(join(tmpdir(), "drawbridge-job-"));
  try {
    await cp(fileURLToPath(new URL("../../fixtures/portable-forest/", import.meta.url)), dir, { recursive: true });
    await run(await ForestStore.open(dir), dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

async function idle(jobs: ForestJobs) {
  const until = Date.now() + 3000;
  while (jobs.activeCount > 0 && Date.now() < until) await Bun.sleep(10);
  expect(jobs.activeCount).toBe(0);
}

test("question is durable before dispatch and a canceled provider cannot overwrite its retry", async () => {
  await withForest(async (store, dir) => {
    const first = Promise.withResolvers<ProviderReply<ChatProviderAnswer>>();
    const entered = Promise.withResolvers<void>();
    let calls = 0;
    let savedAtDispatch = "";
    const provider: ModelProvider = {
      propose: new MockProvider().propose,
      async answer() {
        calls++;
        if (calls === 1) {
          const { chats } = await store.snapshot();
          const chat = chats.find(item => item.turns.at(-1)?.question.text === "Is this durable?")!;
          savedAtDispatch = await readFile(join(dir, ".chats", chat.id + ".json"), "utf8");
          entered.resolve();
          return first.promise;
        }
        return { status: "completed", answer: { text: "Fresh answer", citations: [] } };
      },
    };
    const jobs = new ForestJobs(store, provider);
    const receipt = await jobs.ask(null, "Is this durable?");
    await entered.promise;
    expect(JSON.parse(savedAtDispatch).turns[0].attempt).toMatchObject({ id: receipt.attemptId, status: "running" });
    await jobs.cancel(receipt.attemptId);
    expect((await store.readChat(receipt.chatId)).turns[0].attempt.status).toBe("canceled");
    const retry = await jobs.retry(receipt.chatId, receipt.questionId, receipt.attemptId);
    expect(retry.questionId).toBe(receipt.questionId);
    expect(retry.attemptId).not.toBe(receipt.attemptId);
    first.resolve({ status: "completed", answer: { text: "Obsolete answer", citations: [] } });
    await idle(jobs);
    expect((await store.readChat(receipt.chatId)).turns[0].attempt).toMatchObject({ id: retry.attemptId, status: "completed", answer: { text: "Fresh answer" } });
  });
});

test("a nested branch sends only its ancestor transcript and original source passage", async () => {
  await withForest(async store => {
    const nested = await store.readChat("30000000-0000-4000-8000-000000000003");
    if (nested.parent?.kind !== "branch") throw new Error("Invalid fixture");
    const requests: ChatProviderRequest[] = [];
    const mock = new MockProvider(0);
    const jobs = new ForestJobs(store, { propose: mock.propose.bind(mock), answer(request, signal) {
      requests.push(request);
      return mock.answer(request, signal);
    } });
    const receipt = await jobs.ask(nested.parent, nested.turns[0].question.text);
    await idle(jobs);
    expect(requests).toHaveLength(1);
    expect(requests[0].messages).toEqual(branchAnswerFixture.request.messages);
    expect(requests[0].evidence).toEqual([{ id: "source-1", kind: "text", text: "Expected log growth compares compounded wealth" }]);
    const reopened = await store.readChat(receipt.chatId);
    expect(reopened.treeId).toBe(nested.treeId);
    expect(reopened.parent).toEqual(nested.parent);
  });
});

test("failure is durable and abandoned attempts recover as interrupted", async () => {
  await withForest(async store => {
    const jobs = new ForestJobs(store, new MockProvider(0));
    const receipt = await jobs.ask(null, "/fail rate-limit");
    await idle(jobs);
    const chat = await store.readChat(receipt.chatId);
    expect(chat.turns[0].attempt).toMatchObject({ status: "failed", code: "rate-limit" });
    chat.turns[0].attempt = { ...chat.turns[0].attempt, status: "running" };
    await store.saveChat(chat);
    await new ForestJobs(store).recoverInterrupted();
    expect((await store.readChat(receipt.chatId)).turns[0].attempt.status).toBe("interrupted");
  });
});

test("mock reproduces evidence, edit ranges and cancellation", async () => {
  const mock = new MockProvider(0);
  const signal = new AbortController().signal;
  expect(await mock.answer(branchAnswerFixture.request, signal)).toEqual(branchAnswerFixture.reply);
  expect(await mock.propose(markdownEditsFixture.request, signal)).toEqual(markdownEditsFixture.reply);
  expect(await mock.propose(markdownEditsFixture.request, AbortSignal.abort())).toEqual({ status: "canceled" });
});
