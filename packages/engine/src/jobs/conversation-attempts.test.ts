import workspaceLocations from "../../configs/workspace-locations.json" with { type: "json" };
import { test, expect } from "bun:test";
import { z } from "zod";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { ForestStore } from "../store/forest-store";
import { ForestFiles } from "../store/files";
import { withAbort } from "../shared/abort";
import type { ModelFileReference } from "../shared/model-files";
import { parseForestRelativePath, parseUuid } from "../shared/forest-contracts";
import { providerToolDefinitions, type ChatProviderRequest, type ModelProvider, type ProviderReply, type ChatProviderAnswer } from "../shared/provider-contracts";
import { branchAnswerFixture, markdownEditsFixture } from "../shared/provider-fixtures";
import { ConversationJobs } from "./conversation-attempts";
import { MockModel } from "../providers/mock/protocol/model";
import { answerDeepSeek } from "../providers/deepseek/protocol/requests";
import { ConversationToolRegistry } from "../research/tools";
import { ValidatedConversationTool, type ConversationToolSource } from "../research/tools/conversation-tool";
import { researchNodes } from "../nodes/research";
import { MarkdownResearchNode } from "../nodes/markdown/research";
import { researchInstructions } from "../research/prompts/research-reply";
import mockChatReplies from "../providers/mock/protocol/chat-replies.json";

const approvePublication = { confirmPublication: async () => true };

async function withForest(run: (store: ForestStore, dir: string) => Promise<void>) {
  const dir = await mkdtemp(join(tmpdir(), "drawbridge-job-"));
  try {
    await cp(fileURLToPath(new URL("../../" + workspaceLocations.fixtures.portable + "/", import.meta.url)), dir, { recursive: true });
    await run(await ForestStore.open(dir), dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

async function idle(jobs: ConversationJobs, timeout = 3000) {
  const until = Date.now() + timeout;
  while (jobs.activeCount > 0 && Date.now() < until) await Bun.sleep(10);
  expect(jobs.activeCount).toBe(0);
}

test("Conversation research retrieves Evidence through the registered Node strategy", async () => {
  await withForest(async store => {
    const source = await store.createMarkdown("Registered Node.md", "Evidence through the registered Markdown strategy.");
    const original = researchNodes.markdown;
    let reads = 0;
    researchNodes.markdown = new class extends MarkdownResearchNode {
      override async retrieve(input: Parameters<MarkdownResearchNode["retrieve"]>[0]) {
        reads++;
        return super.retrieve(input);
      }
    }();
    try {
      const jobs = new ConversationJobs(store, new MockModel(0));
      const receipt = await jobs.sendQuestion({ target: { kind: "document", resourceId: source.resourceId }, question: "Retain the Evidence." });
      await jobs.settled();
      const { attempt } = (await store.readChat(receipt.chatId)).turns[0];
      expect(attempt.status).toBe("completed");
      expect(reads).toBeGreaterThan(0);
      expect(attempt.evidence?.sources[0]).toMatchObject({ kind: "local", anchor: { source: { resourceId: source.resourceId } } });
    } finally { researchNodes.markdown = original; }
  });
}, 20_000);

test("a registered tool uses its schema and eligible Parent evidence through the Conversation Provider and Store", async () => {
  await withForest(async store => {
    const source = await store.createMarkdown("Research input.md", "An available source.");
    const definition = {
      name: "publish_research_card", label: "Publish research card", description: "Save one observation.",
      instructions: "Use publish_research_card with an observation that begins with Remember.",
      kinds: ["markdown"],
      schema: z.strictObject({ name: z.literal("publish_research_card"), observation: z.string().regex(/^Remember /) }),
    } as const;
    let executed = 0;
    class ResearchCard extends ValidatedConversationTool<typeof definition.schema> {
      constructor() { super(definition); }
      override isAvailable(source: ConversationToolSource) { return source.parentMarkdown !== undefined; }
      protected run({ observation }: z.output<typeof definition.schema>) {
        executed++;
        return { kind: "markdown-file" as const, title: "Research card", content: observation };
      }
    }
    const prompts: string[] = [];
    const offered: string[][] = [];
    const jobs = new ConversationJobs(store, {
      answer(request, signal, inspect) {
        offered.push(request.research?.tools ?? []);
        return answerDeepSeek(request, signal, {
          model: "deepseek-flash", structured: true, readKey: () => "tool-fixture-key", inspect,
          async transport(_url, init) {
            prompts.push(JSON.parse(String(init.body)).messages[0].content);
            const observation = prompts.length === 2 ? "Invalid observation" : "Remember this result.";
            const reply = { answerMarkdown: "", localCitations: [], toolCalls: [{ name: definition.name, observation }] };
            return Response.json({ choices: [{ finish_reason: "stop", message: { content: JSON.stringify(reply) } }] });
          },
        });
      },
    }, undefined, undefined, new ConversationToolRegistry([new ResearchCard()]));
    const first = await jobs.sendQuestion({ target: { kind: "document", resourceId: source.resourceId }, question: "Save the observation." }, undefined, approvePublication);
    await jobs.settled();
    const completed = (await store.readChat(first.chatId)).turns[0].attempt;
    if (completed.status !== "completed" || !completed.markdownFile) throw new Error("Expected a published research card");
    const { resource, content } = await store.readResource(completed.markdownFile.resourceId);
    if (resource.kind !== "markdown") throw new Error("Expected a Markdown Document");
    expect(content).toBe("Remember this result.");
    expect(resource.parent).toEqual({ kind: "chat", id: first.chatId });

    const invalid = await jobs.sendQuestion({ target: { kind: "document", resourceId: source.resourceId }, question: "Validate the tool payload." });
    await jobs.settled();
    expect((await store.readChat(invalid.chatId)).turns[0].attempt.status).toBe("failed");

    await store.updateResearchSettings(null, { exclusions: { resourceIds: [source.resourceId], directories: [] } });
    const excluded = await jobs.sendQuestion({ target: { kind: "document", resourceId: source.resourceId }, question: "Do not use the excluded source." });
    await jobs.settled();
    expect((await store.readChat(excluded.chatId)).turns[0].attempt.status).toBe("failed");
    expect(offered).toEqual([[definition.name], [definition.name], []]);
    expect(prompts[0]).toContain(definition.instructions);
    expect(prompts[0]).toContain("^Remember ");
    expect(prompts[2]).not.toContain(definition.name);
    expect(executed).toBe(1);
  });
}, 20_000);

test("canceling all Conversation work waits for a pending submission and saves cancellation before dispatch", async () => {
  await withForest(async (store, dir) => {
    const queued = Promise.withResolvers<void>();
    const releaseQueue = Promise.withResolvers<void>();
    const canceled = Promise.withResolvers<void>();
    const releaseCancellation = Promise.withResolvers<void>();
    const mock = new MockModel(0);
    let providerCalls = 0;
    const jobs = new ConversationJobs(store, {
      async answer(request, signal, inspect, traffic) {
        providerCalls++;
        return mock.answer(request, signal, inspect, traffic);
      },
      async generateLabel() { providerCalls++; return "Generated label"; },
    });
    const write = ForestFiles.prototype.write;
    ForestFiles.prototype.write = async function (name, data, ...options) {
      if (this.root === dir && /^\.meta\/conversation\/[0-9a-f-]+\.json$/.test(name)) {
        const status = JSON.parse(String(data)).turns.at(-1)?.attempt.status;
        if (status === "queued") {
          queued.resolve();
          await releaseQueue.promise;
        }
        if (status === "canceled") {
          canceled.resolve();
          await releaseCancellation.promise;
        }
      }
      return write.call(this, name, data, ...options);
    };
    const submission = jobs.sendQuestion({ target: { kind: "standalone" }, question: "Save this question before dispatch." });
    let cancellation: Promise<void> | undefined;
    let retirement: Promise<void> | undefined;
    try {
      await queued.promise;
      expect(jobs.activeAnswers).toBe(1);
      expect(providerCalls).toBe(0);
      let drained = false;
      let settled = false;
      retirement = jobs.settled().then(() => { settled = true; });
      cancellation = jobs.cancelAll().then(() => { drained = true; });
      await expect(jobs.sendQuestion({ target: { kind: "standalone" }, question: "Another question" })).rejects.toThrow("being canceled");
      releaseQueue.resolve();
      await canceled.promise;
      expect(providerCalls).toBe(0);
      expect(drained).toBe(false);
      expect(settled).toBe(false);
      releaseCancellation.resolve();
      const receipt = await submission;
      await Promise.all([retirement, cancellation]);
      const saved = await store.readChat(receipt.chatId);
      expect(saved.turns[0].attempt).toMatchObject({ id: receipt.attemptId, status: "canceled" });
      expect(saved.labelOrigin).toBeUndefined();
      expect(jobs.activeCount).toBe(0);

      const retry = await jobs.retry(receipt.chatId, receipt.questionId, receipt.attemptId);
      await jobs.settled();
      expect(providerCalls).toBe(1);
      expect((await store.readChat(receipt.chatId)).turns[0].attempt).toMatchObject({ id: retry.attemptId, status: "completed" });
    } finally {
      releaseQueue.resolve();
      releaseCancellation.resolve();
      await Promise.allSettled([submission, cancellation, retirement]);
      ForestFiles.prototype.write = write;
    }
  });
}, 15_000);

test("a failed queued cancellation rejects shutdown and is persisted by the next drain", async () => {
  await withForest(async (store, dir) => {
    const queued = Promise.withResolvers<string>();
    const releaseQueue = Promise.withResolvers<void>();
    const failure = new Error("Cannot persist queued cancellation");
    let canceledWrites = 0;
    let dispatched = 0;
    const mock = new MockModel(0);
    const jobs = new ConversationJobs(store, {
      async answer(request, signal) { dispatched++; return mock.answer(request, signal); },
    });
    const earlier = await jobs.sendQuestion({ target: { kind: "standalone" }, question: "Complete the first Turn." });
    await jobs.settled();
    const write = ForestFiles.prototype.write;
    ForestFiles.prototype.write = async function (name, data, ...options) {
      if (this.root === dir && /^\.meta\/conversation\/[0-9a-f-]+\.json$/.test(name)) {
        const record = JSON.parse(String(data));
        const status = record.turns.at(-1)?.attempt.status;
        if (status === "queued") {
          queued.resolve(record.id);
          await releaseQueue.promise;
        }
        if (status === "canceled" && ++canceledWrites === 1) throw failure;
      }
      return write.call(this, name, data, ...options);
    };
    const submission = jobs.sendQuestion({ target: { kind: "continue", chatId: earlier.chatId }, question: "Save cancellation despite a write failure." });
    try {
      const chatId = await queued.promise;
      const drain = Promise.allSettled([submission, jobs.cancelAll()]);
      releaseQueue.resolve();
      expect(await drain).toEqual([
        { status: "rejected", reason: failure }, { status: "rejected", reason: failure },
      ]);
      const [completed, original] = (await store.readChat(chatId)).turns;
      expect(completed.attempt).toMatchObject({ id: earlier.attemptId, status: "completed" });
      expect(original.attempt.status).toBe("queued");
      await expect(jobs.settled()).rejects.toBe(failure);
      expect(jobs.activeAnswers).toBe(1);
      expect(dispatched).toBe(1);

      await jobs.cancelAll();
      await jobs.settled();
      const [unaffected, saved] = (await (await ForestStore.open(dir)).readChat(chatId)).turns;
      expect(unaffected.attempt).toEqual(completed.attempt);
      expect(saved.attempt).toMatchObject({ id: original.attempt.id, status: "canceled" });
      expect(canceledWrites).toBe(2);
      expect(jobs.activeCount).toBe(0);
      expect(dispatched).toBe(1);
    } finally {
      releaseQueue.resolve();
      await Promise.allSettled([submission]);
      ForestFiles.prototype.write = write;
    }
  });
}, 15_000);

test("retrying an unconfirmed cancellation preserves a replacement Attempt", async () => {
  await withForest(async (store, dir) => {
    const entered = Promise.withResolvers<void>();
    const releaseAnswer = Promise.withResolvers<void>();
    const mock = new MockModel(0);
    let dispatched = 0;
    const jobs = new ConversationJobs(store, { titleInAnswer: true,
      async answer(request, signal, inspect) {
        if (++dispatched === 1) {
          entered.resolve();
          await withAbort(releaseAnswer.promise, signal);
          return { status: "canceled" };
        }
        return mock.answer(request, signal, inspect);
      },
    });
    const original = await jobs.sendQuestion({ target: { kind: "standalone" }, question: "Replace the canceled Attempt." });
    const write = ForestFiles.prototype.write;
    const failure = new Error("Cancellation write could not be confirmed");
    let reportFailure = true;
    ForestFiles.prototype.write = async function (name, data, ...options) {
      await write.call(this, name, data, ...options);
      if (reportFailure && this.root === dir && name === `.meta/conversation/${original.chatId}.json` &&
          JSON.parse(String(data)).turns[0].attempt.status === "canceled") {
        reportFailure = false;
        throw failure;
      }
    };
    try {
      await entered.promise;
      await expect(jobs.cancelAll()).rejects.toBe(failure);
      const previous = await store.readChat(original.chatId);
      expect(previous.turns[0].attempt).toMatchObject({ id: original.attemptId, status: "canceled" });
      expect(previous.labelOrigin).toBeUndefined();

      const retry = await jobs.retry(original.chatId, original.questionId, original.attemptId);
      await expect(jobs.settled()).rejects.toBe(failure);
      const replacement = await store.readChat(original.chatId);
      expect(replacement.turns[0].attempt).toMatchObject({ id: retry.attemptId, status: "completed" });

      await Promise.all([jobs.cancel(original.attemptId), jobs.cancelAll()]);
      await jobs.settled();
      expect(await (await ForestStore.open(dir)).readChat(original.chatId)).toEqual(replacement);
      expect(dispatched).toBe(2);
    } finally {
      releaseAnswer.resolve();
      ForestFiles.prototype.write = write;
      await jobs.cancelAll();
    }
  });
}, 15_000);

test("individual Cancel retries the original Attempt after its job settles", async () => {
  await withForest(async (store, dir) => {
    const entered = Promise.withResolvers<void>();
    const releaseAnswer = Promise.withResolvers<void>();
    let dispatched = 0;
    const jobs = new ConversationJobs(store, {
      async answer() {
        dispatched++;
        entered.resolve();
        await releaseAnswer.promise;
        return { status: "completed", answer: { text: "Late answer", citations: [] } };
      },
    });
    const { chatId, attemptId } = await jobs.sendQuestion({ target: { kind: "standalone" }, question: "Cancel the running Attempt." });
    const write = ForestFiles.prototype.write;
    const failure = new Error("Could not save the Attempt cancellation");
    let failCancellation = true;
    ForestFiles.prototype.write = async function (name, data, ...options) {
      if (failCancellation && this.root === dir && name === `.meta/conversation/${chatId}.json` &&
          JSON.parse(String(data)).turns[0].attempt.status === "canceled") throw failure;
      return write.call(this, name, data, ...options);
    };
    try {
      await entered.promise;
      expect(jobs.hasAttempt(attemptId)).toBe(true);
      await expect(jobs.cancel(attemptId)).rejects.toBe(failure);
      expect((await store.readChat(chatId)).turns[0].attempt).toMatchObject({ id: attemptId, status: "running" });
      releaseAnswer.resolve();
      await expect(jobs.settled()).rejects.toBe(failure);
      expect(jobs.hasAttempt(attemptId)).toBe(true);

      failCancellation = false;
      await jobs.cancel(attemptId);
      const reopened = await ForestStore.open(dir);
      expect((await reopened.readChat(chatId)).turns[0].attempt).toMatchObject({ id: attemptId, status: "canceled" });
      await jobs.settled();
      expect(jobs.activeCount).toBe(0);
      expect(jobs.hasAttempt(attemptId)).toBe(false);
      expect(dispatched).toBe(1);
    } finally {
      releaseAnswer.resolve();
      ForestFiles.prototype.write = write;
      await jobs.cancelAll();
    }
  });
}, 15_000);

test("individual Cancel and shutdown share one retry while the Provider settles", async () => {
  await withForest(async (store, dir) => {
    const entered = Promise.withResolvers<void>();
    const releaseAnswer = Promise.withResolvers<void>();
    const writingCancellation = Promise.withResolvers<void>();
    const releaseCancellation = Promise.withResolvers<void>();
    let dispatched = 0;
    const jobs = new ConversationJobs(store, {
      async answer() {
        dispatched++;
        entered.resolve();
        await releaseAnswer.promise;
        return { status: "completed", answer: { text: "Late answer", citations: [] } };
      },
    });
    const { chatId, attemptId } = await jobs.sendQuestion({ target: { kind: "standalone" }, question: "Cancel before the Provider responds." });
    const write = ForestFiles.prototype.write;
    const failure = new Error("Could not save the first Attempt cancellation");
    let canceledWrites = 0;
    ForestFiles.prototype.write = async function (name, data, ...options) {
      if (this.root === dir && name === `.meta/conversation/${chatId}.json` &&
          JSON.parse(String(data)).turns[0].attempt.status === "canceled") {
        if (++canceledWrites === 1) throw failure;
        writingCancellation.resolve();
        await releaseCancellation.promise;
      }
      return write.call(this, name, data, ...options);
    };
    let shutdown: Promise<PromiseSettledResult<void>[]> | undefined;
    try {
      await entered.promise;
      await expect(jobs.cancel(attemptId)).rejects.toBe(failure);
      const manualRetries = Promise.allSettled([jobs.cancel(attemptId), jobs.cancel(attemptId)]);
      shutdown = Promise.allSettled([jobs.cancelAll()]);
      await writingCancellation.promise;
      releaseCancellation.resolve();
      expect(await manualRetries).toEqual([{ status: "fulfilled", value: undefined }, { status: "fulfilled", value: undefined }]);
      await jobs.cancel(attemptId);
      releaseAnswer.resolve();
      expect(await shutdown).toEqual([{ status: "fulfilled", value: undefined }]);

      const reopened = await ForestStore.open(dir);
      expect((await reopened.readChat(chatId)).turns[0].attempt).toMatchObject({ id: attemptId, status: "canceled" });
      expect(canceledWrites).toBe(2);
      expect(jobs.activeCount).toBe(0);
      expect(dispatched).toBe(1);
    } finally {
      releaseCancellation.resolve();
      releaseAnswer.resolve();
      await shutdown;
      ForestFiles.prototype.write = write;
      await jobs.cancelAll();
    }
  });
}, 15_000);

test("Conversations with or without a Parent save named Markdown Branch Nodes under themselves", async () => {
  await withForest(async (store, dir) => {
    const mock = new MockModel(0);
    const requests: ChatProviderRequest[] = [];
    await store.updateResearchSettings(null, { webSearch: "automatic" });
    const jobs = new ConversationJobs(store, { answer: mock.answer.bind(mock),
      async answerHosted(request, _signal, _inspect, _traffic, partial) {
        await partial!("Streaming the findings");
        requests.push(request);
        return { status: "completed", answer: { text: "I saved the findings.", citations: [], research: {
          answerMarkdown: "I saved the findings.", localCitations: [], toolCalls: [
            { name: "create_markdown_file", title: "Reading findings", markdown: "# Reading findings\n\nA first draft." },
          ],
        } } };
      },
    });
    const { chatId } = await jobs.sendQuestion({ target: { kind: "standalone" }, question: "Save these findings as a Markdown Document." }, undefined, approvePublication);
    await idle(jobs, 15_000);
    const source = await store.createMarkdown("Source.md", "Original work");
    const second = await jobs.sendQuestion({ target: { kind: "document", resourceId: source.resourceId }, question: "Save findings from this source as Markdown." }, undefined, approvePublication);
    await idle(jobs, 15_000);
    expect(requests[0].research?.tools).toContain("create_markdown_file");
    expect(requests[0].research?.tools).not.toContain("create_cheatsheet");
    const reopened = await ForestStore.open(dir);
    const attempt = (await reopened.readChat(chatId)).turns[0].attempt;
    if (attempt.status !== "completed" || !attempt.markdownFile) throw new Error("Expected a saved Markdown Document");
    expect(attempt.partialText).toBeUndefined();
    const document = await reopened.readResource(attempt.markdownFile.resourceId);
    if (document.resource.kind !== "markdown") throw new Error("Expected a Markdown Document");
    expect(document.resource.relativePath).toBe(parseForestRelativePath("Reading findings.md"));
    expect(document.resource.parent).toEqual({ kind: "chat", id: chatId });
    expect(document.resource.anchor).toBeUndefined();
    expect(document.content).toBe("# Reading findings\n\nA first draft.");
    const nested = (await reopened.readChat(second.chatId)).turns[0].attempt;
    if (nested.status !== "completed" || !nested.markdownFile) throw new Error("Expected a second saved Markdown Document");
    const copy = await reopened.readResource(nested.markdownFile.resourceId);
    if (copy.resource.kind !== "markdown") throw new Error("Expected a Markdown Document");
    expect(copy.resource.relativePath).toBe(parseForestRelativePath("Reading findings (2).md"));
    expect(copy.resource.parent).toEqual({ kind: "chat", id: second.chatId });
    expect(copy.resource.anchor).toBeUndefined();
    expect((await reopened.readResource(source.resourceId)).content).toBe("Original work");
  });
});

test("an interrupted OCR publication keeps the completed Turn, Markdown branch, and region capture together", async () => {
  await withForest(async (store, dir) => {
    const image = createCanvas(40, 20);
    await writeFile(join(dir, "Label.png"), image.toBuffer("image/png"));
    const source = (await store.explorerSnapshot()).images.find(item => item.relativePath === "Label.png")!;
    const region = { x: 0.25, y: 0, width: 0.5, height: 0.5 };
    const mock = new MockModel(0);
    await store.updateResearchSettings(null, { webSearch: "automatic" });
    const jobs = new ConversationJobs(store, { answer: mock.answer.bind(mock),
      async answerHosted() {
        return { status: "completed", answer: { text: "Recognized the label.", citations: [], research: {
          answerMarkdown: "Recognized the label.", localCitations: [], toolCalls: [{ name: "ocr_to_markdown", region }],
        } } };
      },
    }, async () => "# OCR result");
    const write = ForestFiles.prototype.write;
    let interrupted = false;
    ForestFiles.prototype.write = function (path, bytes, ...options) {
      if (!interrupted && /^\.meta\/conversation\/.+\.json$/.test(path) &&
          JSON.parse(bytes.toString()).turns?.some((turn: { attempt: { markdownFile?: unknown } }) => turn.attempt.markdownFile)) {
        interrupted = true;
        return Promise.reject(new Error("Simulated interruption saving the completed Turn"));
      }
      return write.call(this, path, bytes, ...options);
    };
    let chatId;
    try {
      ({ chatId } = await jobs.sendQuestion({ target: { kind: "document", resourceId: source.id }, question: "Save the recognized region." }, undefined, approvePublication));
      await idle(jobs, 15_000);
    } finally { ForestFiles.prototype.write = write; }
    expect(interrupted).toBe(true);
    const reopened = await ForestStore.open(dir);
    const attempt = (await reopened.readChat(chatId)).turns[0].attempt;
    if (attempt.status !== "completed" || !attempt.markdownFile) throw new Error("Expected a completed OCR Turn");
    const { resource, content } = await reopened.readResource(attempt.markdownFile.resourceId);
    if (resource.kind !== "markdown") throw new Error("Expected a Markdown Document");
    expect(content).toBe("# OCR result");
    expect(resource.parent).toEqual({ kind: "image", id: source.id });
    const anchor = resource.anchor;
    if (anchor?.kind !== "image-region") throw new Error("Expected an Image Anchor");
    expect(anchor.region).toEqual(region);
    expect(anchor.source.relativePath).toBe(parseForestRelativePath("Label.png"));
    const crop = await loadImage(await reopened.readScreenshot(anchor.screenshotId));
    expect([crop.width, crop.height]).toEqual([20, 10]);
    expect((await reopened.readManifest()).resources.filter(item => item.parent?.id === source.id))
      .toHaveLength(1);
  });
});

test("the first question labels new chats until model generation settles, with independent manual metadata", async () => {
  await withForest(async (store, dir) => {
    const responses = new Map<string, ReturnType<typeof Promise.withResolvers<string | undefined>>>();
    const mock = new MockModel(0);
    const jobs = new ConversationJobs(store, {
      answer: mock.answer.bind(mock),
      generateLabel(question) {
        const reply = Promise.withResolvers<string | undefined>();
        responses.set(question, reply);
        return reply.promise;
      },
    });
    const first = "Explain how the first question and generated label appear in the workbench.";
    const manual = "Can my rename survive model completion?";
    const fallback = "What happens when generation fails?";
    const a = await jobs.sendQuestion({ target: { kind: "standalone" }, question: first });
    const b = await jobs.sendQuestion({ target: { kind: "standalone" }, question: manual });
    const c = await jobs.sendQuestion({ target: { kind: "standalone" }, question: fallback });
    expect((await store.chatSummaries()).find(chat => chat.id === a.chatId)).toMatchObject({ title: first, labelPending: true });
    await store.updateChatDetails(a.chatId, undefined, true);
    await store.updateChatDetails(b.chatId, "My title", undefined);
    await store.updateChatDetails(b.chatId, undefined, true);
    responses.get(first)!.resolve("Workbench labels");
    responses.get(manual)!.resolve("Late model label");
    responses.get(fallback)!.reject(new Error("Provider unavailable"));
    await idle(jobs);
    const summaries = await (await ForestStore.open(dir)).chatSummaries();
    expect(summaries.find(chat => chat.id === a.chatId)).toMatchObject({ title: "Workbench labels", bookmarked: true });
    expect(summaries.find(chat => chat.id === b.chatId)).toMatchObject({ title: "My title", bookmarked: true });
    expect(summaries.find(chat => chat.id === c.chatId)).toMatchObject({ title: fallback, bookmarked: false });
    expect([a,b,c].map(({ chatId }) => summaries.find(chat => chat.id === chatId)?.labelPending)).toEqual([undefined, undefined, undefined]);
  });
});

test("a follow-up and retry keep the Conversation's saved passage and its Parent's Source Context", async () => {
  await withForest(async (store, dir) => {
    const requests: ChatProviderRequest[] = [];
    const provider: ModelProvider = {
      async answer(request) {
        requests.push(request);
        if (requests.length === 3) return { status: "canceled" };
        return { status: "completed", answer: { text: "A focused answer.", citations: [] } };
      },
    };
    const jobs = new ConversationJobs(store, provider);
    const parent = await jobs.sendQuestion({ target: { kind: "standalone" }, question: "Parent opening question" });
    await idle(jobs);
    await store.updateConversationSourceContext(parent.chatId, "selected-message");
    const attempt = (await store.readChat(parent.chatId)).turns[0].attempt;
    if (attempt.status !== "completed") throw new Error("Expected Parent answer");
    const anchor = { version: 1, kind: "chat-text", chatId: parent.chatId, messageId: attempt.answer.id,
      revision: attempt.answer.revision, text: { from: 2, to: 9, quote: "focused", prefix: "A ", suffix: " answer." } } as const;
    const { chatId } = await jobs.sendQuestion({ target: { kind: "branch", anchor }, question: "Child opening question" });
    await idle(jobs);
    const prior = await store.readChat(chatId);
    const reopened = await ForestStore.open(dir);
    const change = { node: { kind: "chat" as const, id: chatId }, parent: prior.reference!.parent };
    await expect(reopened.confirmParentChange(change, "unused")).rejects.toThrow("fixed at creation");
    const continued = new ConversationJobs(reopened, provider);
    const next = await continued.sendQuestion({ target: { kind: "continue", chatId }, question: "Continue the child history" });
    await idle(continued);
    await continued.retry(chatId, next.questionId, next.attemptId);
    await idle(continued);
    for (const request of requests.slice(2)) {
      expect(request.messages.map(message => message.text)).toEqual([
        "A focused answer.", "Child opening question", "A focused answer.", "Continue the child history",
      ]);
    }
    const saved = await reopened.readChat(chatId);
    expect(saved.reference).toEqual(prior.reference);
    expect(saved.turns[0]).toEqual(prior.turns[0]);
  });
});

test("Send and Retry keep the Conversation history admitted for each Attempt", async () => {
  await withForest(async store => {
    const requests: ChatProviderRequest[] = [];
    const jobs = new ConversationJobs(store, {
      async answer(request) {
        requests.push(request);
        if (requests.length === 3) return { status: "canceled" };
        return { status: "completed", answer: { text: "Parent answer.", citations: [] } };
      },
    });
    const parentFile = { id: "parent-file", filename: "parent.pdf", provider: "deepseek" } as const;
    const childFiles = [
      { id: "child-file-2", filename: "second.pdf", provider: "deepseek" },
      { id: "child-file-1", filename: "first.pdf", provider: "deepseek" },
    ] as const;
    const parent = await jobs.sendQuestion({ target: { kind: "standalone" }, question: "Parent question", attachments: [parentFile] });
    await jobs.settled();
    await store.updateConversationSourceContext(parent.chatId, "selected-message");
    const { attempt } = (await store.readChat(parent.chatId)).turns[0];
    if (attempt.status !== "completed") throw new Error("Expected Parent answer");
    const target = { kind: "branch", anchor: { version: 1, kind: "chat-text", chatId: parent.chatId,
      messageId: attempt.answer.id, revision: attempt.answer.revision,
      text: { from: 0, to: 6, quote: "Parent", prefix: "", suffix: " answer." },
    } } as const;
    const selected = Promise.withResolvers<readonly ModelFileReference[]>();
    const release = Promise.withResolvers<void>();
    const submission = jobs.sendQuestion({ target, question: "Child question", attachments: childFiles }, async files => {
      selected.resolve(files);
      await release.promise;
    });
    try {
      expect(await selected.promise).toEqual(childFiles);
      await store.updateConversationSourceContext(parent.chatId, "full-history");
    } finally {
      release.resolve();
      await jobs.settled();
    }
    const child = await submission;
    expect(requests[1].research?.source).toEqual({ kind: "chat", mode: "selected-message" });
    expect(requests[1].messages.map(({ text, modelFiles }) => ({ text, modelFiles }))).toEqual([
      { text: "Parent answer.", modelFiles: undefined },
      { text: "Child question", modelFiles: childFiles },
    ]);

    const followup = "Use the updated Parent history";
    const next = await jobs.sendQuestion({ target: { kind: "continue", chatId: child.chatId }, question: followup }, async files => {
      expect(files).toEqual([parentFile, ...childFiles]);
    });
    await jobs.settled();
    expect(requests[2].research?.source).toEqual({ kind: "chat", mode: "full-history" });
    expect(requests[2].messages.map(({ text, modelFiles }) => ({ text, modelFiles }))).toEqual([
      { text: "Parent question", modelFiles: [parentFile] },
      { text: "Parent answer.", modelFiles: undefined },
      { text: "Child question", modelFiles: childFiles },
      { text: "Parent answer.", modelFiles: undefined },
      { text: followup, modelFiles: undefined },
    ]);

    const retryFiles = Promise.withResolvers<readonly ModelFileReference[]>();
    const releaseRetry = Promise.withResolvers<void>();
    const retry = jobs.retry(next.chatId, next.questionId, next.attemptId, async files => {
      retryFiles.resolve(files);
      await releaseRetry.promise;
    });
    try {
      expect(await retryFiles.promise).toEqual([parentFile, ...childFiles]);
      await store.updateConversationSourceContext(parent.chatId, "selected-message");
    } finally {
      releaseRetry.resolve();
      await jobs.settled();
    }
    const restarted = await retry;
    expect((await store.readChat(next.chatId)).turns.at(-1)?.attempt).toMatchObject({
      id: restarted.attemptId, status: "completed",
    });
    expect(requests[3].research?.source).toEqual({ kind: "chat", mode: "full-history" });
    expect(requests[3].messages).toEqual(requests[2].messages);

    await store.updateConversationSourceContext(parent.chatId, "full-history");
    await jobs.sendQuestion({ target: { kind: "unanchored-branch", chatId: child.chatId }, question: "Review the child files" },
      async files => { expect(files).toEqual(childFiles); });
    await jobs.settled();
    expect(requests[4].messages.flatMap(message => message.modelFiles ?? [])).toEqual([...childFiles]);
    expect(requests[4].messages.map(message => message.text)).toEqual([
      "Child question", "Parent answer.", followup, "Parent answer.", "Review the child files",
    ]);
  });
});

test("a Send fails before Provider dispatch if its Parent disappears during validation", async () => {
  await withForest(async store => {
    const questions: string[] = [];
    const jobs = new ConversationJobs(store, {
      async answer(request) {
        questions.push(request.messages.at(-1)!.text);
        return { status: "completed", answer: { text: "Parent answer.", citations: [] } };
      },
    });
    const { chatId } = await jobs.sendQuestion({ target: { kind: "standalone" }, question: "Parent question" });
    await jobs.settled();
    const { attempt } = (await store.readChat(chatId)).turns[0];
    if (attempt.status !== "completed") throw new Error("Expected Parent answer");
    const target = { kind: "branch", anchor: { version: 1, kind: "chat-text", chatId,
      messageId: attempt.answer.id, revision: attempt.answer.revision,
      text: { from: 0, to: 6, quote: "Parent", prefix: "", suffix: " answer." },
    } } as const;
    const branch = await jobs.sendQuestion({ target, question: "Child question" }, async () => {
      const deletion = { kind: "conversation", id: chatId } as const;
      await store.confirmDeletion(deletion, await store.planDeletion(deletion));
    });
    await jobs.settled();
    expect(questions).toEqual(["Parent question"]);
    expect((await store.readChat(branch.chatId)).turns[0].attempt.status).toBe("failed");
  });
});

test("an unanchored branch keeps only the Parent history through its last completed Turn", async () => {
  await withForest(async (store, dir) => {
    const firstReply = Promise.withResolvers<ProviderReply<ChatProviderAnswer>>();
    const secondReply = Promise.withResolvers<ProviderReply<ChatProviderAnswer>>();
    const branchRequests = new Map<string, string[][]>();
    const provider: ModelProvider = {
      async answer(request) {
        const texts = request.messages.map(message => message.text);
        const question = texts.at(-1)!;
        if (question === "First Parent question") return firstReply.promise;
        if (question === "Second Parent question") return secondReply.promise;
        const requests = branchRequests.get(question) ?? [];
        requests.push(texts);
        branchRequests.set(question, requests);
        if (question === "Retry the branch" && requests.length === 1) return { status: "canceled" };
        return { status: "completed", answer: { text: "Branch answer", citations: [] } };
      },
    };
    const jobs = new ConversationJobs(store, provider);
    const { chatId: parentId } = await jobs.sendQuestion({ target: { kind: "standalone" }, question: "First Parent question" });
    const target = { kind: "unanchored-branch", chatId: parentId } as const;
    const empty = await jobs.sendQuestion({ target, question: "Start without inherited Turns" });
    firstReply.resolve({ status: "completed", answer: { text: "First Parent answer", citations: [] } });
    await idle(jobs);
    expect(branchRequests.get("Start without inherited Turns")).toEqual([["Start without inherited Turns"]]);

    await jobs.sendQuestion({ target: { kind: "continue", chatId: parentId }, question: "Second Parent question" });
    const branch = await jobs.sendQuestion({ target, question: "Start with one inherited Turn" });
    secondReply.resolve({ status: "completed", answer: { text: "Second Parent answer", citations: [] } });
    await idle(jobs);
    const parentHistory = ["First Parent question", "First Parent answer"];
    expect(branchRequests.get("Start with one inherited Turn")).toEqual([[...parentHistory, "Start with one inherited Turn"]]);
    await jobs.sendQuestion({ target: { kind: "continue", chatId: parentId }, question: "Later Parent question" });
    await idle(jobs);

    const reopened = await ForestStore.open(dir);
    const resumed = new ConversationJobs(reopened, provider);
    await resumed.sendQuestion({ target: { kind: "continue", chatId: empty.chatId }, question: "Resume the empty branch" });
    const retry = await resumed.sendQuestion({ target: { kind: "continue", chatId: branch.chatId }, question: "Retry the branch" });
    await idle(resumed);
    await resumed.retry(branch.chatId, retry.questionId, retry.attemptId);
    await idle(resumed);
    expect(branchRequests.get("Resume the empty branch")).toEqual([[
      "Start without inherited Turns", "Branch answer", "Resume the empty branch",
    ]]);
    const retryHistory = [...parentHistory, "Start with one inherited Turn", "Branch answer", "Retry the branch"];
    expect(branchRequests.get("Retry the branch")).toEqual([retryHistory, retryHistory]);
    const saved = await reopened.readChat(branch.chatId);
    expect(saved.reference).toEqual({ parent: { kind: "chat", id: parentId } });
    expect(saved.turns.map(turn => turn.question.text)).toEqual(["Start with one inherited Turn", "Retry the branch"]);
  });
});

test("an unanchored Branch without a saved cutoff rejects Send before Provider dispatch", async () => {
  await withForest(async (store, dir) => {
    const jobs = new ConversationJobs(store, new MockModel(0));
    const parent = await jobs.sendQuestion({ target: { kind: "standalone" }, question: "Parent question" });
    await idle(jobs);
    const branch = await jobs.sendQuestion({ target: { kind: "unanchored-branch", chatId: parent.chatId }, question: "Branch question" });
    await idle(jobs);
    const path = join(dir, ".meta", "conversation", branch.chatId + ".json");
    const record = await store.readChat(branch.chatId);
    delete record.parentHistoryThrough;
    await writeFile(path, JSON.stringify(record));

    const reopened = await ForestStore.open(dir);
    const requests: ChatProviderRequest[] = [];
    const mock = new MockModel(0);
    const resumed = new ConversationJobs(reopened, { answer(request, signal) {
      requests.push(request);
      return mock.answer(request, signal);
    } });
    await expect(resumed.sendQuestion({ target: { kind: "continue", chatId: branch.chatId }, question: "Try to continue" }, async () => {}))
      .rejects.toThrow("missing its Parent history cutoff");
    expect(requests).toEqual([]);
    expect((await reopened.readChat(branch.chatId)).turns).toHaveLength(1);
  });
});

test("a Conversation created at a PDF region sends the enclosing page and red focus on follow-up", async () => {
  await withForest(async (store, dir) => {
    await cp(fileURLToPath(new URL("../../" + workspaceLocations.examples["reading-research"].source + "/Returning to a source.pdf", import.meta.url)), join(dir, "Guide.pdf"));
    const file = (await store.snapshot()).forest.resources.find(item => item.relativePath === "Guide.pdf")!;
    await store.updatePdfSourceContext(file.resourceId, { kind: "pdf", mode: "page-window", before: 0, after: 0 }, file.revision);
    const requests: ChatProviderRequest[] = [];
    const jobs = new ConversationJobs(store, {
      async answer(request) {
        requests.push(request);
        return { status: "completed", answer: { text: "Saved answer.", citations: [] } };
      },
    });
    const capture = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aY1sAAAAASUVORK5CYII=", "base64");
    const anchor = { version: 1, kind: "pdf-region", source: { kind: "pdf", resourceId: file.resourceId, relativePath: file.relativePath },
        revision: file.revision, pageIndex: 0, region: { x: 0.1, y: 0.1, width: 0.4, height: 0.4 },
        screenshotId: parseUuid(crypto.randomUUID()) } as const;
    await store.saveScreenshot(anchor.screenshotId, capture, anchor);
    const { chatId } = await jobs.sendQuestion({ target: { kind: "source", anchor }, question: "Prior question" });
    await idle(jobs);
    const prior = (await store.readChat(chatId)).turns[0];
    await jobs.sendQuestion({ target: { kind: "continue", chatId }, question: "Use the saved Parent region" });
    await idle(jobs);
    const request = requests.at(-1);
    expect(request?.evidence).toMatchObject([
      { kind: "image", page: 1 },
      { kind: "text", location: { kind: "pdf", page: 1 } },
    ]);
    const evidence = request?.evidence[0];
    if (evidence?.kind !== "image") throw new Error("Expected PDF page imagery");
    const page = await loadImage(Buffer.from(evidence.bytes));
    expect(page.width).toBeGreaterThan(500);
    expect(page.height).toBeGreaterThan(page.width);
    const canvas = createCanvas(page.width, page.height);
    const context = canvas.getContext("2d");
    context.drawImage(page, 0, 0);
    const pixel = (x: number, y: number) => [...context.getImageData(Math.round(page.width * x), Math.round(page.height * y), 1, 1).data];
    expect(pixel(0.5, 0.3)).toEqual([255, 0, 0, 255]);
    expect(pixel(0.52, 0.3)).not.toEqual([255, 0, 0, 255]);
    expect((await store.readResource(file.resourceId)).resource.revision).toBe(file.revision);
    expect((await store.readChat(chatId)).turns[0]).toEqual(prior);
  });
});

test("branches inherit forest defaults and use migrated parent conversation settings", async () => {
  await withForest(async (store, dir) => {
    const requests: ChatProviderRequest[] = [];
    const mock = new MockModel(0);
    const provider: ModelProvider = { answer(request, signal) {
      requests.push(request);
      return mock.answer(request, signal);
    } };
    const jobs = new ConversationJobs(store, provider);
    const receipt = await jobs.sendQuestion({ target: { kind: "standalone" }, question: "Earlier context" });
    await idle(jobs);
    const root = await store.readChat(receipt.chatId);
    const attempt = root.turns[0].attempt;
    if (attempt.status !== "completed") throw new Error("Expected an answer");
    const { answer } = attempt;
    const quote = answer.text.slice(0, 12);
    const target = { kind: "branch", anchor: { version: 1, kind: "chat-text", chatId: root.id,
      messageId: answer.id, revision: answer.revision, text: { from: 0, to: quote.length, quote, prefix: "", suffix: "" } } } as const;
    await store.updateResearchSettings(null, { conversationContextMode: "selected-message" });
    const reopened = await ForestStore.open(dir);
    const continued = new ConversationJobs(reopened, provider);
    await continued.sendQuestion({ target, question: "Selected default" });
    await idle(continued);
    expect(requests[1].messages.map(({ role }) => role)).toEqual(["assistant", "user"]);
    expect(requests[1].messages[0]).toMatchObject({ text: answer.text, focus: { from: 0, to: 12, unit: "utf16" } });
    expect(requests[1].research?.tools).not.toContain("web_search");
    const libraryEntry = await reopened.readTree(root.treeId);
    await reopened.saveTree({ ...libraryEntry, overrides: { sourceContext: { kind: "chat", mode: "full-history" } } });
    const migrated = await ForestStore.open(dir);
    expect((await migrated.readChat(root.id)).sourceContext).toEqual({ kind: "chat", mode: "full-history" });
    expect((await migrated.readTree(root.treeId)).overrides.sourceContext).toBeUndefined();
    const migratedJobs = new ConversationJobs(migrated, provider);
    await migratedJobs.sendQuestion({ target, question: "Explicit override" });
    await idle(migratedJobs);
    expect(requests[2].messages.map(({ role }) => role)).toEqual(["user", "assistant", "user"]);
    expect(requests[2].messages[0].text).toBe("Earlier context");
  });
});

test("native answer titles settle the active opening turn, preserve manual renames, and clear pending labels on refusal", async () => {
  await withForest(async (store, dir) => {
    const entered = Promise.withResolvers<void>();
    const answer = Promise.withResolvers<ProviderReply<ChatProviderAnswer>>();
    const requests: ChatProviderRequest[] = [];
    const jobs = new ConversationJobs(store, { titleInAnswer: true, async answer(request) {
      requests.push(request);
      const question = request.messages.at(-1)?.text;
      if (question === "Delayed title") { entered.resolve(); return answer.promise; }
      if (question === "Refused") return { status: "failed", code: "content-filter" };
      return { status: "completed", answer: { text: "Answer.", citations: [], title: "  Model\n title   " } };
    } });
    const opened = await jobs.sendQuestion({ target: { kind: "standalone" }, question: "Opening question" });
    await idle(jobs);
    expect(requests[0].includeTitle).toBe(true);
    expect(await store.readChat(opened.chatId)).toMatchObject({ label: "Model title", labelOrigin: "generated" });
    await jobs.sendQuestion({ target: { kind: "continue", chatId: opened.chatId }, question: "Second question" });
    await idle(jobs);
    expect(requests[1].includeTitle).toBeUndefined();
    const renamed = await jobs.sendQuestion({ target: { kind: "standalone" }, question: "Delayed title" });
    await entered.promise;
    await store.updateChatDetails(renamed.chatId, "Manual title", undefined);
    answer.resolve({ status: "completed", answer: { text: "Answer.", citations: [], title: "Late model title" } });
    const refused = await jobs.sendQuestion({ target: { kind: "standalone" }, question: "Refused" });
    await idle(jobs);
    const reopened = await ForestStore.open(dir);
    expect(await reopened.readChat(renamed.chatId)).toMatchObject({ label: "Manual title", labelOrigin: "manual" });
    const savedRefusal = await reopened.readChat(refused.chatId);
    expect(savedRefusal.labelOrigin).toBeUndefined();
    expect(savedRefusal.turns[0].attempt).toMatchObject({ status: "failed", code: "content-filter" });
  });
});

test("question is durable before dispatch and a canceled provider cannot overwrite its retry", async () => {
  await withForest(async (store, dir) => {
    const first = Promise.withResolvers<ProviderReply<ChatProviderAnswer>>();
    const entered = Promise.withResolvers<void>();
    let calls = 0;
    let savedAtDispatch = "";
    const provider: ModelProvider = {
      async answer() {
        calls++;
        if (calls === 1) {
          const { chats } = await store.snapshot();
          const chat = chats.find(item => item.turns.at(-1)?.question.text === "Is this durable?")!;
          savedAtDispatch = await readFile(join(dir, ".meta", "conversation", chat.id + ".json"), "utf8");
          entered.resolve();
          return first.promise;
        }
        return { status: "completed", answer: { text: "Fresh answer", citations: [] } };
      },
    };
    const jobs = new ConversationJobs(store, provider);
    const receipt = await jobs.sendQuestion({ target: { kind: "standalone" }, question: "Is this durable?" });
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

test("a nested Branch sends only its immediate Parent's messages and focus on Send and follow-up", async () => {
  await withForest(async (store, dir) => {
    const nested = await store.readChat("30000000-0000-4000-8000-000000000003");
    const anchor = nested.reference?.anchor;
    if (anchor?.kind !== "chat-text") throw new Error("Invalid fixture");
    const requests: ChatProviderRequest[] = [];
    const mock = new MockModel(0);
    const jobs = new ConversationJobs(store, { answer(request, signal, inspect) {
      requests.push(request);
      return mock.answer(request, signal, inspect);
    } });
    const receipt = await jobs.sendQuestion({ target: { kind: "branch", anchor }, question: nested.turns[0].question.text });
    await idle(jobs);
    expect(requests).toHaveLength(1);
    const sent: ChatProviderRequest["messages"] = [
      { role: "user", text: "Why does total loss matter?", messageRef: "msg-1" },
      { role: "assistant", text: "After losing the full stake, wealth is zero.", focus: { from: 29, to: 43, unit: "utf16" }, messageRef: "msg-2" },
      { role: "user", text: "How would you check that?" },
    ];
    expect(requests[0].messages).toEqual(sent);
    expect(requests[0].evidence).toEqual([]);
    expect(requests[0].research?.tools).not.toContain("edit_inline");
    expect(requests[0].research?.source).toEqual({ kind: "chat", mode: "full-history" });
    const reopened = await (await ForestStore.open(dir)).readChat(receipt.chatId);
    expect(reopened.treeId).toBe(nested.treeId);
    expect(reopened.reference).toEqual(nested.reference);
    const { [providerToolDefinitions]: toolDefinitions, ...wireRequest } = requests[0];
    expect(toolDefinitions?.map(tool => tool.name)).toEqual(wireRequest.research?.tools);
    expect(reopened.turns[0].attempt.requests).toMatchObject([{
      provider: "mock", prompt: sent.at(-1)!.text, body: wireRequest, response: expect.any(String),
    }]);
    expect(reopened.turns[0].attempt.requests?.[0].body).not.toHaveProperty("toolDefinitions");
    await jobs.sendQuestion({ target: { kind: "continue", chatId: receipt.chatId }, question: "What about another example?" });
    await idle(jobs);
    expect(requests[1].messages.slice(0,-2)).toEqual(sent.map((msg, i) => ({ ...msg, messageRef: "msg-" + (i + 1) })));
    expect(requests[1].messages.at(-1)?.text).toBe("What about another example?");
    expect(requests[1].evidence).toEqual(requests[0].evidence);
    await store.updateConversationSourceContext(anchor.chatId, "selected-message");
    await jobs.sendQuestion({ target: { kind: "branch", anchor }, question: "Use the immediate parent's override." });
    await idle(jobs);
    expect(requests[2].messages).toEqual([
      { ...sent[1], messageRef: "msg-1" },
      { role: "user", text: "Use the immediate parent's override." },
    ]);
    expect(requests[2].evidence).toEqual([]);
    await store.updateConversationSourceContext(anchor.chatId, null);
    await jobs.sendQuestion({ target: { kind: "branch", anchor }, question: "Use the forest default again." });
    await idle(jobs);
    expect(requests[3].messages.map(message => message.role)).toEqual(["user", "assistant", "user"]);
  });
});

test("Markdown cursor tags preserve source formatting", async () => {
  await withForest(async (store, dir) => {
    const document = "The **north bed** dried slowly after rainfall.";
    const file = await store.createMarkdown("rain.md", document);
    const quote = "north bed** dried";
    const position = document.indexOf(quote) + quote.length;
    const text = { from: position, to: position, quote: "", prefix: "", suffix: "" };
    const anchor = { version:1 as const, kind:"markdown-text" as const, revision:file.revision,
      source:{ resourceId:file.resourceId, relativePath:file.relativePath, kind:"markdown" as const }, text };
    const jobs = new ConversationJobs(store, new MockModel(0));
    const question = "Explain this observation.";
    const receipt = await jobs.sendQuestion({ target: {kind:"source", anchor}, question });
    await idle(jobs);
    const saved = await (await ForestStore.open(dir)).readChat(receipt.chatId);
    const savedAnchor = saved.reference?.anchor;
    if (savedAnchor?.kind !== "markdown-text" || !savedAnchor.redirectPath) throw new Error("Missing Markdown Anchor");
    expect(savedAnchor).toEqual({ ...anchor, redirectPath: savedAnchor.redirectPath });
    const current = await store.readResource(file.resourceId);
    const linked = document.replace(quote, `${quote}[\u2693](${savedAnchor.redirectPath})`);
    expect(current.content).toBe(linked);
    const {attempt} = saved.turns[0];
    const prompt = question;
    expect(attempt.requests?.[0]).toMatchObject({ prompt, body:{
      messages:[{role:"user", text:prompt}], evidence:[{id:"source-1", kind:"text", text:document, focus: { from: position, to: position, unit: "utf16" }}],
    } });
    expect(attempt.evidence?.sources[0]).toMatchObject({anchor:{text:{from:0, to:linked.length, quote:linked}}});
    await store.updateResearchSettings(null,{exclusions:{directories:[],resourceIds:[file.resourceId]}});
    const denied = await jobs.sendQuestion({ target: {kind:"continue",chatId:receipt.chatId}, question: "Follow up." });
    await idle(jobs);
    const excluded = (await store.readChat(denied.chatId)).turns.at(-1)!.attempt.requests?.[0];
    expect(excluded?.body.evidence).toEqual([]);
    expect(excluded?.body.messages).toMatchObject([{role:"user",text:question}, {role:"assistant"}, {role:"user",text:"Follow up."}]);
  });
});

test("retry preserves failed Attempts under the same Turn across reopening an old Conversation", async () => {
  await withForest(async (store, dir) => {
    const jobs = new ConversationJobs(store, new MockModel(0));
    const first = await jobs.sendQuestion({ target: { kind: "standalone" }, question: "/fail rate-limit" });
    await jobs.settled();
    const original = await store.readChat(first.chatId);
    const failure = original.turns[0].attempt;
    // Existing v1 Conversations have one Attempt and no history field.
    expect(original.turns[0].previousAttempts).toBeUndefined();
    const reopened = await ForestStore.open(dir);
    const continued = new ConversationJobs(reopened, new MockModel(0));
    const second = await continued.retry(first.chatId, first.questionId, first.attemptId);
    await continued.settled();
    const retried = await (await ForestStore.open(dir)).readChat(first.chatId);
    expect(retried.turns).toHaveLength(1);
    expect(retried.turns[0].question).toEqual(original.turns[0].question);
    expect(retried.turns[0].previousAttempts).toEqual([failure]);
    expect(retried.turns[0].attempt).toMatchObject({ id: second.attemptId, status: "failed", code: "rate-limit" });
    const third = await continued.retry(first.chatId, first.questionId, second.attemptId);
    await continued.settled();
    const final = await (await ForestStore.open(dir)).readChat(first.chatId);
    expect(final.turns[0].previousAttempts?.map(attempt => attempt.id)).toEqual([first.attemptId, second.attemptId]);
    expect(final.turns[0].attempt.id).toBe(third.attemptId);
  });
});

test("streaming writes the same bytes with zero or 25 prior Turns", async () => {
  const samples: { bytes: number; writes: number; transcriptReads: number; conversationAndIndexWrites: number }[] = [];
  for (const turns of [0, 25]) {
    await withForest(async (store, dir) => {
      let chatId: string | undefined;
      if (turns) {
        const seed = new ConversationJobs(store, new MockModel(0));
        chatId = (await seed.sendQuestion({ target: { kind: "standalone" }, question: "Seed" })).chatId;
        await seed.settled();
        await store.updateChat(chatId, old => {
          const first = old!.turns[0];
          if (first.attempt.status !== "completed") throw new Error("Expected a completed seed Attempt");
          const completed = first.attempt;
          const id = () => parseUuid(crypto.randomUUID());
          return { ...old!, turns: Array.from({ length: turns }, () => ({
            question: { ...first.question, id: id(), text: "Q".repeat(512) },
            attempt: { ...completed, id: id(), answer: { ...completed.answer, id: id(), text: "A".repeat(1024) } },
          })) };
        });
      }
      const sample = { bytes: 0, writes: 0, transcriptReads: 0, conversationAndIndexWrites: 0 };
      const jobs = new ConversationJobs(store, { async answer(_request, _signal, _inspect, _traffic, partial) {
        const write = ForestFiles.prototype.write;
        const read = ForestFiles.prototype.read;
        ForestFiles.prototype.read = function(path) {
          if (this.root === dir && /^\.meta\/conversation\/[\da-f-]{36}\.json$/.test(path)) sample.transcriptReads++;
          return read.call(this, path);
        };
        ForestFiles.prototype.write = async function(path, data, options) {
          if (this.root === dir) {
            sample.bytes += Buffer.byteLength(data);
            sample.writes++;
            if (/^\.meta\/conversation\/.*\.json$/.test(path)) sample.conversationAndIndexWrites++;
          }
          return write.call(this, path, data, options);
        };
        try {
          for (let chunk = 1; chunk <= 24; chunk++) await partial!("Hello world.".repeat(chunk));
        } finally { ForestFiles.prototype.read = read; ForestFiles.prototype.write = write; }
        return { status: "completed", answer: { text: "Hello world.".repeat(24), citations: [] } };
      } });
      const receipt = await jobs.sendQuestion({ target: chatId ? { kind: "continue", chatId } : { kind: "standalone" }, question: "Stream." });
      await jobs.settled();
      expect((await store.readChat(receipt.chatId)).turns.at(-1)?.attempt.status).toBe("completed");
      samples.push(sample);
    });
  }
  if (process.env.DRAWBRIDGE_MEASURE_STREAM) console.info("Streaming writes [0, 25 prior Turns]", samples);
  expect(samples[0].writes).toBeGreaterThan(0);
  expect(samples[0].conversationAndIndexWrites).toBe(0);
  expect(samples[0].transcriptReads).toBeLessThanOrEqual(1);
  expect(samples[1]).toEqual(samples[0]);
}, 20_000);

test("reopening a copied Forest folds the last durable chunk into the interrupted Attempt", async () => {
  await withForest(async (store, dir) => {
    const received = Promise.withResolvers<void>();
    const finish = Promise.withResolvers<void>();
    const copy = await mkdtemp(join(tmpdir(), "drawbridge-stream-copy-"));
    const jobs = new ConversationJobs(store, { async answer(_request, _signal, _inspect, _traffic, partial) {
      await partial!("First");
      await partial!("First\nsecond \u{1F33F}");
      received.resolve();
      await finish.promise;
      return { status: "completed", answer: { text: "Final answer", citations: [] } };
    } });
    try {
      const receipt = await jobs.sendQuestion({ target: { kind: "standalone" }, question: "Stream." });
      await received.promise;
      expect((await store.readChat(receipt.chatId)).turns[0].attempt.partialText).toBe("First\nsecond \u{1F33F}");
      await cp(dir, copy, { recursive: true });
      const reopened = await ForestStore.open(copy);
      await new ConversationJobs(reopened, new MockModel(0)).recoverInterrupted();
      const saved = await (await ForestStore.open(copy)).readChat(receipt.chatId);
      expect(saved.turns[0].attempt).toMatchObject({ id: receipt.attemptId, status: "interrupted", partialText: "First\nsecond \u{1F33F}" });
      finish.resolve();
      await jobs.settled();
      const completed = (await store.readChat(receipt.chatId)).turns[0].attempt;
      expect(completed).toMatchObject({ status: "completed", answer: { text: "Final answer" } });
      expect(completed.partialText).toBeUndefined();
    } finally {
      finish.resolve();
      await jobs.settled();
      await rm(copy, { recursive: true, force: true });
    }
  });
}, 20_000);

test("damage to a partial answer preserves the Conversation, earlier Turns and original checkpoint bytes", async () => {
  await withForest(async (store, dir) => {
    const seed = new ConversationJobs(store, new MockModel(0));
    const first = await seed.sendQuestion({ target: { kind: "standalone" }, question: "Prior question" });
    await seed.settled();
    const received = Promise.withResolvers<void>();
    const finish = Promise.withResolvers<void>();
    const jobs = new ConversationJobs(store, { async answer(_request, _signal, _inspect, _traffic, partial) {
      await partial!("Receiving");
      received.resolve();
      await finish.promise;
      return { status: "completed", answer: { text: "Finished", citations: [] } };
    } });
    const copy = await mkdtemp(join(tmpdir(), "drawbridge-stream-damage-"));
    try {
      const next = await jobs.sendQuestion({ target: { kind: "continue", chatId: first.chatId }, question: "Continue" });
      await received.promise;
      await cp(dir, copy, { recursive: true });
      const damaged = Buffer.from([0xff, 0x00, 0x7b]);
      const path = `.meta/conversation/${next.chatId}.${next.questionId}.${next.attemptId}.partial`;
      await writeFile(join(copy, path), damaged);
      const reopened = await ForestStore.open(copy);
      await new ConversationJobs(reopened, new MockModel(0)).recoverInterrupted();
      const [earlier, recovered] = (await (await ForestStore.open(copy)).readChat(next.chatId)).turns;
      expect(earlier.attempt.status).toBe("completed");
      expect(recovered.attempt.status).toBe("interrupted");
      const backup = recovered.attempt.statusMessage?.match(/(\.meta\/conversation\/\S+\.bak)$/)?.[1];
      if (!backup) throw new Error("Expected the damaged checkpoint's backup location");
      expect(await readFile(join(copy, backup))).toEqual(damaged);
    } finally { finish.resolve(); await jobs.settled(); await rm(copy, { recursive: true, force: true }); }
  });
}, 20_000);

test("a filtered Attempt stays cleared after interruption between transcript commit and checkpoint retirement", async () => {
  await withForest(async (store, dir) => {
    const copy = await mkdtemp(join(tmpdir(), "drawbridge-stream-filter-"));
    const remove = ForestFiles.prototype.remove;
    let checkpoint: string | undefined;
    ForestFiles.prototype.remove = async function(path, ...args) {
      if (this.root === dir && path.endsWith(".partial") && !checkpoint) {
        await cp(dir, copy, { recursive: true });
        checkpoint = path;
      }
      return remove.call(this, path, ...args);
    };
    try {
      const jobs = new ConversationJobs(store, { async answer(_request, _signal, _inspect, _traffic, partial) {
        await partial!("discard this text");
        return { status: "failed", code: "content-filter" };
      } });
      const receipt = await jobs.sendQuestion({ target: { kind: "standalone" }, question: "Stream." });
      await jobs.settled();
      if (!checkpoint) throw new Error("Expected to interrupt checkpoint retirement");
      expect(await Bun.file(join(copy, checkpoint)).exists()).toBe(true);
      for (let open = 0; open < 2; open++) {
        const chat = await (await ForestStore.open(copy)).readChat(receipt.chatId);
        expect(chat.turns[0].attempt).toMatchObject({ status: "failed", code: "content-filter" });
        expect(chat.turns[0].attempt.partialText).toBeUndefined();
        expect(await Bun.file(join(copy, checkpoint)).exists()).toBe(false);
      }
    } finally {
      ForestFiles.prototype.remove = remove;
      await rm(copy, { recursive: true, force: true });
    }
  });
}, 20_000);

test("a late Provider chunk cannot replace the retry's checkpoint or its archived predecessor", async () => {
  await withForest(async store => {
    const retryChunk = Promise.withResolvers<void>();
    const finish = Promise.withResolvers<void>();
    let lateChunk: ((text: string) => Promise<void>) | undefined;
    const jobs = new ConversationJobs(store, { async answer(_request, _signal, _inspect, _traffic, partial) {
      if (!lateChunk) {
        lateChunk = partial;
        await partial!("First attempt");
        return { status: "failed", code: "unavailable" };
      }
      await partial!("Retry attempt");
      retryChunk.resolve();
      await finish.promise;
      return { status: "completed", answer: { text: "Finished", citations: [] } };
    } });
    try {
      const first = await jobs.sendQuestion({ target: { kind: "standalone" }, question: "Stream." });
      await jobs.settled();
      await jobs.retry(first.chatId, first.questionId, first.attemptId);
      await retryChunk.promise;
      await lateChunk!("Obsolete chunk");
      const turn = (await store.readChat(first.chatId)).turns[0];
      expect(turn.previousAttempts?.[0].partialText).toBe("First attempt");
      expect(turn.attempt.partialText).toBe("Retry attempt");
    } finally { finish.resolve(); await jobs.settled(); }
  });
}, 20_000);

test("cancelled partial output survives reopening and retry without entering later request history", async () => {
  await withForest(async (store, dir) => {
    const received = Promise.withResolvers<void>();
    const provider: ModelProvider = {
      async answer(_request, signal, _inspect, _traffic, partial) {
        await partial?.("A useful **partial** response\nwith a second line.");
        received.resolve();
        await withAbort(new Promise<void>(() => {}), signal).catch(() => {});
        return { status: "canceled" };
      },
    };
    const jobs = new ConversationJobs(store, provider);
    const first = await jobs.sendQuestion({ target: { kind: "standalone" }, question: "Keep the partial response." });
    await received.promise;
    await jobs.cancel(first.attemptId);
    await jobs.settled();
    const reopened = await ForestStore.open(dir);
    const canceled = (await reopened.readChat(first.chatId)).turns[0].attempt;
    expect(canceled).toMatchObject({ id: first.attemptId, status: "canceled", partialText: "A useful **partial** response\nwith a second line." });
    const requests: ChatProviderRequest[] = [];
    const continued = new ConversationJobs(reopened, {
      async answer(request) {
        requests.push(request);
        return { status: "completed", answer: { text: "Complete response.", citations: [] } };
      },
    });
    const retry = await continued.retry(first.chatId, first.questionId, first.attemptId);
    await continued.settled();
    const saved = await (await ForestStore.open(dir)).readChat(first.chatId);
    expect(saved.turns[0].previousAttempts).toEqual([canceled]);
    expect(saved.turns[0].attempt).toMatchObject({ id: retry.attemptId, status: "completed", answer: { text: "Complete response." } });
    expect(requests[0].messages.map(message => message.text)).toEqual(["Keep the partial response."]);
  });
});

test("cancelling a streamed Provider response preserves decoded answer text without protocol metadata", async () => {
  await withForest(async (store, dir) => {
    const received = Promise.withResolvers<void>();
    const jobs = new ConversationJobs(store, {
      answer(request, signal, inspect, _traffic, partial) {
        return answerDeepSeek(request, signal, {
          model: "deepseek-chat", structured: true, readKey: () => "fixture-key", inspect,
          partial: async text => { await partial?.(text); received.resolve(); },
          async transport() {
            return new Response(new ReadableStream({
              start(controller) {
                const content = '{"answerMarkdown":"Useful\\npartial \\u03b1';
                controller.enqueue(new TextEncoder().encode("data: " + JSON.stringify({ choices: [{ delta: { content } }] }) + "\n\n"));
              },
            }), { headers: { "Content-Type": "text/event-stream" } });
          },
        });
      },
    });
    const first = await jobs.sendQuestion({ target: { kind: "standalone" }, question: "Keep streamed output." });
    await received.promise;
    await jobs.cancel(first.attemptId);
    await jobs.settled();
    const saved = await (await ForestStore.open(dir)).readChat(first.chatId);
    expect(saved.turns[0].attempt).toMatchObject({ status: "canceled", partialText: "Useful\npartial α" });
  });
});

test("cancellation keeps partial output received while another Forest save is pending", async () => {
  await withForest(async (store, dir) => {
    const entered = Promise.withResolvers<void>();
    const releasePartial = Promise.withResolvers<void>();
    const received = Promise.withResolvers<void>();
    const blocked = Promise.withResolvers<void>();
    const releaseSave = Promise.withResolvers<void>();
    const jobs = new ConversationJobs(store, {
      async answer(_request, signal, _inspect, _traffic, partial) {
        entered.resolve();
        await releasePartial.promise;
        const saving = partial!("Received before Cancel.");
        received.resolve();
        await saving;
        await withAbort(new Promise<void>(() => {}), signal).catch(() => {});
        return { status: "canceled" };
      },
    });
    const receipt = await jobs.sendQuestion({ target: { kind: "standalone" }, question: "Retain received output during another save." });
    await entered.promise;
    const write = ForestFiles.prototype.write;
    let intercepted = false;
    ForestFiles.prototype.write = async function(name, data, ...options) {
      if (!intercepted && this.root === dir && /^\.meta\/conversation\/.*\.json$/.test(name)) {
        intercepted = true;
        blocked.resolve();
        await releaseSave.promise;
      }
      return write.call(this, name, data, ...options);
    };
    try {
      const metadata = store.updateChat(receipt.chatId, chat => ({ ...chat!, label: "Saved alongside response" }));
      await blocked.promise;
      releasePartial.resolve();
      await received.promise;
      const cancellation = jobs.cancel(receipt.attemptId);
      releaseSave.resolve();
      await Promise.all([metadata, cancellation, jobs.settled()]);
      const saved = await (await ForestStore.open(dir)).readChat(receipt.chatId);
      expect(saved.turns[0].attempt).toMatchObject({ status: "canceled", partialText: "Received before Cancel." });
    } finally {
      releasePartial.resolve(); releaseSave.resolve();
      ForestFiles.prototype.write = write;
      await jobs.cancelAll();
    }
  });
});

test("failure is durable and abandoned attempts recover as interrupted", async () => {
  await withForest(async store => {
    const jobs = new ConversationJobs(store, new MockModel(0));
    const receipt = await jobs.sendQuestion({ target: { kind: "standalone" }, question: "/fail rate-limit" });
    await idle(jobs);
    const chat = await store.readChat(receipt.chatId);
    expect(chat.turns[0].attempt).toMatchObject({ status: "failed", code: "rate-limit" });
    chat.turns[0].attempt = { ...chat.turns[0].attempt, status: "running" };
    await store.saveChat(chat);
    await new ConversationJobs(store, new MockModel(0)).recoverInterrupted();
    expect((await store.readChat(receipt.chatId)).turns[0].attempt.status).toBe("interrupted");
  });
});

test("mock reproduces evidence, edit ranges and cancellation", async () => {
  const mock = new MockModel(0);
  const signal = new AbortController().signal;
  expect(await mock.answer(branchAnswerFixture.request, signal)).toEqual(branchAnswerFixture.reply);
  expect(await mock.propose(markdownEditsFixture.request, signal)).toEqual(markdownEditsFixture.reply);
  expect(await mock.propose(markdownEditsFixture.request, AbortSignal.abort())).toEqual({ status: "canceled" });
});

test("a reopened conversation continues the mock reply list and a new chat starts at the first reply", async () => {
  await withForest(async (store, dir) => {
    const jobs = new ConversationJobs(store, new MockModel(0));
    const first = await jobs.sendQuestion({ target: { kind: "standalone" }, question: "What should I look for?" });
    await idle(jobs);
    const reopened = await ForestStore.open(dir);
    const resumedJobs = new ConversationJobs(reopened, new MockModel(0));
    const second = await resumedJobs.sendQuestion({ target: { kind: "continue", chatId: first.chatId }, question: "How do I check it?" });
    const independent = await resumedJobs.sendQuestion({ target: { kind: "standalone" }, question: "Start a separate topic" });
    await idle(resumedJobs);
    expect(second.chatId).toBe(first.chatId);
    const conversation = await reopened.readChat(first.chatId);
    expect(conversation.turns).toHaveLength(2);
    for (const [i, turn] of conversation.turns.entries()) {
      expect(turn.attempt).toMatchObject({ status: "completed", answer: { text: expect.stringContaining(mockChatReplies[i]) } });
    }
    const other = await reopened.readChat(independent.chatId);
    expect(other.turns[0].attempt).toMatchObject({ status: "completed", answer: { text: expect.stringContaining(mockChatReplies[0]) } });
  });
});

test("a Conversation follows its Markdown Anchor tag after reopening the Forest", async () => {
  await withForest(async (store, dir) => {
    const requests: ChatProviderRequest[] = [];
    const provider: ModelProvider = {
      async answer(request) {
        requests.push(request);
        return { status: "completed", answer: { text: "Answer", citations: [] } };
      },
    };
    const jobs = new ConversationJobs(store, provider);
    const source = await store.createMarkdown("redirect-source.md", "Before\n\nSelected text.\n\nAfter\n");
    const anchor = { version: 1, kind: "markdown-text", source: { ...source, kind: "markdown" }, revision: source.revision,
      text: { from: 22, to: 22, quote: "", prefix: "", suffix: "" } } as const;
    const { chatId } = await jobs.sendQuestion({ target: { kind: "source", anchor }, question: "Explain the selected text" });
    await idle(jobs);
    const record = await store.readChat(chatId);
    const saved = record.reference?.anchor;
    if (saved?.kind !== "markdown-text") throw new Error("Missing Markdown Anchor");
    expect(saved.redirectPath).toMatch(/^\.meta\/redirects\/[0-9a-f-]+\.json$/);
    const { content, resource } = await store.readResource(source.resourceId);
    expect(content).toBe(`Before\n\nSelected text.[\u2693](${saved.redirectPath})\n\nAfter\n`);
    expect(requests[0].evidence).toMatchObject([{ text: "Before\n\nSelected text.\n\nAfter\n", focus: { from: 22, to: 22 } }]);

    await mkdir(join(dir, "nested"));
    await store.moveEntry(source.relativePath, "nested", "file");
    expect((await store.readResource(source.resourceId)).content).toBe(String(content).replace("](.meta/", "](../.meta/"));
    await store.moveEntry("nested/redirect-source.md", "", "file");
    expect((await store.readResource(source.resourceId)).content).toBe(content);

    const relocated = await mkdtemp(join(tmpdir(), "drawbridge-redirect-"));
    try {
      await cp(dir, relocated, { recursive: true });
      const moved = await ForestStore.open(relocated);
      const resumed = new ConversationJobs(moved, provider);
      const destination = `.meta/conversation/${chatId}.json`;
      expect(await moved.resolveMarkdownRedirect(saved.redirectPath)).toEqual({ kind: "chat", id: chatId });
      const revision = await moved.writeMarkdown(source.resourceId, resource.revision, String(content).replace("Selected", "Edited"));
      await resumed.sendQuestion({ target: { kind: "continue", chatId }, question: "Explain the edited wording" });
      await idle(resumed);
      expect(requests[1].evidence).toMatchObject([{ text: "Before\n\nEdited text.\n\nAfter\n", focus: { from: 20, to: 20 } }]);
      await moved.writeMarkdown(source.resourceId, revision, "Before\n\nEdited text.\n\nAfter\n");
      await resumed.sendQuestion({ target: { kind: "continue", chatId }, question: "Explain the surrounding document" });
      await idle(resumed);
      expect(requests[2].evidence).toMatchObject([{ text: "Before\n\nEdited text.\n\nAfter\n" }]);
      expect((await moved.readChat(chatId)).reference).toEqual(record.reference);
      await rm(join(relocated, destination));
      expect(await moved.resolveMarkdownRedirect(saved.redirectPath)).toBeUndefined();
      await writeFile(join(relocated, saved.redirectPath!), JSON.stringify([destination, destination]));
      await expect(moved.resolveMarkdownRedirect(saved.redirectPath)).rejects.toThrow("Invalid Markdown Anchor redirect record");
    } finally {
      await rm(relocated, { recursive: true, force: true });
    }
  });
});

test("a cursor at the same position creates an independent Conversation tag", async () => {
  await withForest(async (store) => {
    const source = await store.createMarkdown("shared-source.md", "Revenue grew 10%.\n");
    const jobs = new ConversationJobs(store, new MockModel(0));
    const anchor = { version: 1, kind: "markdown-text", source: { ...source, kind: "markdown" }, revision: source.revision,
      text: { from: 12, to: 12, quote: "", prefix: "", suffix: "" } } as const;
    const first = await jobs.sendQuestion({ target: { kind: "source", anchor }, question: "Explain revenue" });
    await idle(jobs);
    const saved = (await store.readChat(first.chatId)).reference?.anchor;
    if (saved?.kind !== "markdown-text" || !saved.redirectPath) throw new Error("Missing Markdown Anchor");
    const linked = await store.readResource(source.resourceId);
    const second = await jobs.sendQuestion({ target: { kind: "source", anchor: { ...anchor, revision: linked.resource.revision,
      text: { from: 12, to: 12, quote: "", prefix: "Revenue grew", suffix: "" } } }, question: "Explain growth" });
    await idle(jobs);
    const next = (await store.readChat(second.chatId)).reference?.anchor;
    if (next?.kind !== "markdown-text" || !next.redirectPath) throw new Error("Missing cursor tag");
    expect(next.redirectPath).not.toBe(saved.redirectPath);
    expect((await store.readResource(source.resourceId)).content).toContain("Revenue grew[\u2693](" + next.redirectPath +
      ")[\u2693](" + saved.redirectPath + ")");
    expect(await store.resolveMarkdownRedirect(saved.redirectPath)).toEqual({ kind: "chat", id: first.chatId });
    expect(await store.resolveMarkdownRedirect(next.redirectPath)).toEqual({ kind: "chat", id: second.chatId });
  });
});

test("a selection crossing a Markdown tag cannot create a Conversation", async () => {
  await withForest(async (store, dir) => {
    const requests: ChatProviderRequest[] = [];
    const provider: ModelProvider = {
      async answer(request) {
        requests.push(request);
        return { status: "completed", answer: { text: "Answer", citations: [] } };
      },
    };
    const jobs = new ConversationJobs(store, provider);
    const source = await store.createMarkdown("overlap-source.md", "Revenue grew 10%.\n");
    const anchor = { version: 1, kind: "markdown-text", source: { ...source, kind: "markdown" }, revision: source.revision,
      text: { from: 12, to: 12, quote: "", prefix: "", suffix: "" } } as const;
    const first = await jobs.sendQuestion({ target: { kind: "source", anchor }, question: "Explain revenue" });
    await idle(jobs);
    const saved = (await store.readChat(first.chatId)).reference?.anchor;
    if (saved?.kind !== "markdown-text" || !saved.redirectPath) throw new Error("Missing Markdown Anchor");
    const linked = await store.readResource(source.resourceId);
    const from = "Revenue ".length;
    const quote = "grew[\u2693](" + saved.redirectPath + ") 10%";
    const overlap = { ...anchor, revision: linked.resource.revision,
      text: { from, to: from + quote.length, quote, prefix: "", suffix: ".\n" } };
    await expect(store.previewMarkdownAnchor(overlap)).rejects.toThrow();
    await expect(jobs.sendQuestion({ target: { kind: "source", anchor: overlap }, question: "Explain growth" })).rejects.toThrow();
    const reopened = await ForestStore.open(dir);
    expect((await reopened.readResource(source.resourceId)).content).toBe(linked.content);
    expect(requests).toHaveLength(1);
  });
});

test("a Markdown Parent changes only when a Conversation edit is accepted", async () => {
  await withForest(async (store, dir) => {
    const requests: ChatProviderRequest[] = [];
    const provider: ModelProvider = {
      async answer(request) {
        requests.push(request);
        const edit = request.messages.at(-1)!.text.startsWith("Edit");
        return { status: "completed", answer: { text: edit ? "" : "Answer", citations: [],
          ...(edit && { research: { answerMarkdown: "", localCitations: [], toolCalls: [
            { name: "edit_inline", changes: [
              { before: "north bed [dry]", replacement: "north bed [damp]" },
              { before: "After", replacement: "Later" },
            ] },
          ] } }),
        } };
      },
    };
    const source = await store.createMarkdown("garden.md", "Before\n\nnorth bed [dry]\n\nAfter\n");
    const anchor = { version: 1, kind: "markdown-text", source: { ...source, kind: "markdown" }, revision: source.revision,
      text: { from: 23, to: 23, quote: "", prefix: "", suffix: "" } } as const;
    const jobs = new ConversationJobs(store, provider);
    const { chatId, attemptId } = await jobs.sendQuestion({ target: { kind: "source", anchor }, question: "Edit the wording" });
    await idle(jobs);

    const reopened = await ForestStore.open(dir);
    const initial = await reopened.readChat(chatId);
    const saved = initial.reference?.anchor;
    if (saved?.kind !== "markdown-text") throw new Error("Missing Markdown Anchor");
    const raw = 'Before\n\nnorth bed [dry][\u2693](' + saved.redirectPath + ')\n\nAfter\n';
    expect(requests[0].research?.tools).toEqual(["create_markdown_file", "edit_inline"]);
    expect(initial.turns[0].attempt).toMatchObject({ status: "completed", markdownEdit: {
      status: "pending", edits: [
        { before: "north bed [dry]", replacement: "north bed [damp]" },
        { before: "After", replacement: "Later" },
      ],
    } });
    const unchanged = (await reopened.readResource(source.resourceId)).content;
    expect(unchanged).toBe(raw);

    await reopened.reviewMarkdownEdit(chatId, attemptId, "discard");
    expect((await reopened.readResource(source.resourceId)).content).toBe(unchanged);
    expect((await reopened.readChat(chatId)).turns[0].attempt).toMatchObject({ markdownEdit: { status: "discarded" } });

    const resumed = new ConversationJobs(reopened, provider);
    const retried = await resumed.sendQuestion({ target: { kind: "continue", chatId }, question: "Edit again" });
    await idle(resumed);
    await reopened.reviewMarkdownEdit(chatId, retried.attemptId, "accept");
    expect((await reopened.readResource(source.resourceId)).content).toBe(
      raw.replace("[dry]", "[damp]").replace("After", "Later"));
    expect((await reopened.readChat(chatId)).turns[1].attempt).toMatchObject({ markdownEdit: { status: "accepted" } });
    await resumed.sendQuestion({ target: { kind: "continue", chatId }, question: "Summarize the current document" });
    await idle(resumed);
    expect(requests[2].evidence).toMatchObject([{ text: "Before\n\nnorth bed [damp]\n\nLater\n", focus: { from: 24, to: 24 } }]);
  });
}, 30_000);

test("an unanchored Conversation identifies its Markdown Parent to the model and can edit it", async () => {
  await withForest(async store => {
    const file = await store.createMarkdown("draft.md", "First draft.\n");
    const model = new MockModel(0);
    const requests: ChatProviderRequest[] = [];
    const jobs = new ConversationJobs(store, {
      answer(request, signal) {
        requests.push(request);
        return model.answer(request, signal);
      },
    });
    const { chatId, attemptId } = await jobs.sendQuestion({ target: { kind: "document", resourceId: file.resourceId }, question: 'Replace "First draft." with "Second draft."' });
    await idle(jobs);
    const chat = await store.readChat(chatId);
    expect(chat.reference).toEqual({ parent: { kind: "markdown", id: file.resourceId } });
    const [request] = requests;
    expect(request.evidence).toMatchObject([{ id: "source-1", text: "First draft.\n" }]);
    for (const mode of ["structured", "hosted"] as const) {
      const instructions = researchInstructions(mode, request);
      expect(instructions).not.toContain("draft.md");
      expect(instructions).not.toContain('use before ""');
      expect(instructions).toContain("example-source");
      expect(instructions).not.toContain("example-message");
    }
    expect(chat.turns[0].attempt).toMatchObject({ status: "completed", markdownEdit: { status: "pending" } });
    expect((await store.readResource(file.resourceId)).content).toBe("First draft.\n");
    await store.reviewMarkdownEdit(chatId, attemptId, "accept");
    expect((await store.readResource(file.resourceId)).content).toBe("Second draft.\n");
  });
}, 30_000);

test("an unanchored Conversation can propose the first text of a blank Markdown Parent", async () => {
  await withForest(async (store, dir) => {
    const replacement = "# Transformer Notes\n";
    const insertion = { from: 0, to: 0, before: "", replacement };
    const requests: ChatProviderRequest[] = [];
    const jobs = new ConversationJobs(store, {
      async answer(request) {
        requests.push(request);
        return { status: "completed", answer: { text: "", citations: [],
          research: { answerMarkdown: "", localCitations: [], toolCalls: [
            { name: "edit_inline", changes: [{ before: "", replacement }] },
          ] },
        } };
      },
    });
    const source = await store.createMarkdown("Source.md", "Source text.");
    const empty = await store.createMarkdownBranch({ parent: { kind: "markdown", id: source.resourceId }, title: "Notes", body: "" });
    if (empty.status !== "saved") throw new Error("Expected a blank child Markdown Document");
    const { resource: emptyFile } = await store.readResource(empty.id);
    const blank = await store.createMarkdown("Whitespace.md", "\n  \n");
    const first = await jobs.sendQuestion({ target: { kind: "document", resourceId: emptyFile.resourceId }, question: "Add a Transformer Notes heading." });
    const second = await jobs.sendQuestion({ target: { kind: "document", resourceId: blank.resourceId }, question: "Add a Transformer Notes heading." });
    await idle(jobs);

    const reopened = await ForestStore.open(dir);
    for (const [file, receipt, original] of [[emptyFile, first, ""], [blank, second, "\n  \n"]] as const) {
      const chat = await reopened.readChat(receipt.chatId);
      expect(chat.reference).toEqual({ parent: { kind: "markdown", id: file.resourceId } });
      expect(chat.turns[0].attempt).toMatchObject({
        status: "completed", markdownEdit: { status: "pending", edits: [insertion] },
      });
      expect((await reopened.readResource(file.resourceId)).content).toBe(original);
      await reopened.reviewMarkdownEdit(receipt.chatId, receipt.attemptId, "accept");
      expect((await reopened.readResource(file.resourceId)).content).toBe(replacement + original);
    }

    for (const request of requests) {
      expect(request.research?.tools).toContain("edit_inline");
      for (const mode of ["structured", "hosted"] as const) {
        expect(researchInstructions(mode, request))
          .toContain('use before "" and put the full Markdown in replacement');
      }
    }
    const childRequest = requests.find(request => request.research?.parentMarkdown?.relativePath === emptyFile.relativePath);
    expect(childRequest?.evidence).toEqual([]);
    expect(childRequest?.research?.parentMarkdown?.sourceId).toBeUndefined();
    expect(requests.find(request => request.research?.parentMarkdown?.relativePath === blank.relativePath)?.evidence).toEqual([]);
  });
}, 30_000);

test("a pending Conversation edit cannot overwrite a newer Markdown revision", async () => {
  await withForest(async store => {
    const file = await store.createMarkdown("draft.md", "First draft.\n");
    const jobs = new ConversationJobs(store, new MockModel(0));
    const { chatId, attemptId } = await jobs.sendQuestion({ target: { kind: "document", resourceId: file.resourceId }, question: 'Replace "First draft." with "Second draft."' });
    await idle(jobs, 10_000);
    await store.writeMarkdown(file.resourceId, file.revision, "Edited outside the Conversation.\n");
    await expect(store.reviewMarkdownEdit(chatId, attemptId, "accept")).rejects.toThrow("Markdown changed on disk");
    expect((await store.readResource(file.resourceId)).content).toBe("Edited outside the Conversation.\n");
    expect((await store.readChat(chatId)).turns[0].attempt).toMatchObject({ markdownEdit: { status: "pending" } });
    await store.reviewMarkdownEdit(chatId, attemptId, "discard");
  });
}, 30_000);

test("a Conversation extracts an anchored Markdown section and reviews the relative link", async () => {
  await withForest(async (store, dir) => {
    await mkdir(join(dir, "notes"), { recursive: true });
    const section = "## Observations\n\nThe rain was steady.";
    const source = await store.createMarkdown("study.md", "# Study\n\n" + section + "\n");
    const occupied = await store.createMarkdown("notes/occupied.md", "Keep this file.\n");
    const anchor = { version: 1, kind: "markdown-text", source: { ...source, kind: "markdown" }, revision: source.revision,
      text: { from: 9 + section.length, to: 9 + section.length, quote: "", prefix: "", suffix: "" } } as const;
    const jobs = new ConversationJobs(store, new MockModel(0));
    const { chatId } = await jobs.sendQuestion({ target: { kind: "source", anchor }, question: 'Factor out this section into "notes/occupied.md"' }, undefined, approvePublication);
    await idle(jobs);
    const original = (await store.readResource(source.resourceId)).content;
    expect((await store.readChat(chatId)).turns[0].attempt.status).toBe("failed");
    expect((await store.readResource(occupied.resourceId)).content).toBe("Keep this file.\n");

    const { attemptId } = await jobs.sendQuestion({ target: { kind: "continue", chatId }, question: 'Factor out this section into "notes/Rain (field).md"' }, undefined, { confirmPublication: async proposal =>
      proposal.action === "extract" && proposal.target === "notes/Rain (field).md" && proposal.content === section });
    await idle(jobs);
    const { attempt } = (await store.readChat(chatId)).turns[1];
    if (attempt.status !== "completed" || !attempt.markdownFile) throw new Error("Missing extracted file");
    expect(attempt.markdownFile.relativePath).toBe(parseForestRelativePath("notes/Rain (field).md"));
    expect((await store.readResource(attempt.markdownFile.resourceId)).content).toBe(section);
    expect((await store.readResource(source.resourceId)).content).toBe(original);
    await store.reviewMarkdownEdit(chatId, attemptId, "accept");
    expect((await store.readResource(source.resourceId)).content).toBe(String(original).replace(section, "[Rain (field)](notes/Rain%20%28field%29.md)"));
  });
}, 30_000);
