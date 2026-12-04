import { test, expect } from "bun:test";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { ForestStore } from "../../store/forest-store";
import { ForestFiles } from "../../store/files";
import { parseForestRelativePath, parseUuid } from "../../shared/forest-contracts";
import type { ChatProviderRequest, ModelProvider, ProviderReply, ChatProviderAnswer } from "../../shared/provider-contracts";
import { branchAnswerFixture, markdownEditsFixture } from "../../shared/provider-fixtures";
import { ForestJobs } from "./forest-jobs";
import { MockProvider } from "../../providers/mock-provider";
import mockChatReplies from "../../providers/mock-chat-replies.json";

async function withForest(run: (store: ForestStore, dir: string) => Promise<void>) {
  const dir = await mkdtemp(join(tmpdir(), "drawbridge-job-"));
  try {
    await cp(fileURLToPath(new URL("../../../fixtures/portable-forest/", import.meta.url)), dir, { recursive: true });
    await run(await ForestStore.open(dir), dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

async function idle(jobs: ForestJobs, timeout = 3000) {
  const until = Date.now() + timeout;
  while (jobs.activeCount > 0 && Date.now() < until) await Bun.sleep(10);
  expect(jobs.activeCount).toBe(0);
}

test("Conversations with or without a Parent save named Markdown Branch Nodes under themselves", async () => {
  await withForest(async (store, dir) => {
    const mock = new MockProvider(0);
    const requests: ChatProviderRequest[] = [];
    const jobs = new ForestJobs(store, { propose: mock.propose.bind(mock), answer: mock.answer.bind(mock),
      async answerHosted(request) {
        requests.push(request);
        return { status: "completed", answer: { text: "I saved the findings.", citations: [], research: {
          answerMarkdown: "I saved the findings.", localCitations: [], toolCalls: [
            { name: "create_markdown_file", title: "Reading findings", markdown: "# Reading findings\n\nA first draft." },
          ],
        } } };
      },
    });
    const { chatId } = await jobs.ask(null, "Save these findings as a Markdown Document.");
    await idle(jobs, 15_000);
    const source = await store.createMarkdown("Source.md", "Original work");
    const second = await jobs.ask(source.resourceId, "Save findings from this source as Markdown.");
    await idle(jobs, 15_000);
    expect(requests[0].research?.tools).toContain("create_markdown_file");
    expect(requests[0].research?.tools).not.toContain("create_cheatsheet");
    const reopened = await ForestStore.open(dir);
    const attempt = (await reopened.readChat(chatId)).turns[0].attempt;
    if (attempt.status !== "completed" || !attempt.markdownFile) throw new Error("Expected a saved Markdown Document");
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
    const mock = new MockProvider(0);
    const jobs = new ForestJobs(store, { propose: mock.propose.bind(mock), answer: mock.answer.bind(mock),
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
      ({ chatId } = await jobs.ask(source.id, "Save the recognized region."));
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
    const mock = new MockProvider(0);
    const jobs = new ForestJobs(store, {
      answer: mock.answer.bind(mock), propose: mock.propose.bind(mock),
      generateLabel(question) {
        const reply = Promise.withResolvers<string | undefined>();
        responses.set(question, reply);
        return reply.promise;
      },
    });
    const first = "Explain how the first question and generated label appear in the workbench.";
    const manual = "Can my rename survive model completion?";
    const fallback = "What happens when generation fails?";
    const a = await jobs.ask(null, first);
    const b = await jobs.ask(null, manual);
    const c = await jobs.ask(null, fallback);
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
    const mock = new MockProvider(0);
    const provider: ModelProvider = {
      propose: mock.propose.bind(mock),
      async answer(request) {
        requests.push(request);
        if (requests.length === 3) return { status: "canceled" };
        return { status: "completed", answer: { text: "A focused answer.", citations: [] } };
      },
    };
    const jobs = new ForestJobs(store, provider);
    const parent = await jobs.ask(null, "Parent opening question");
    await idle(jobs);
    await store.updateConversationSourceContext(parent.chatId, "selected-message");
    const attempt = (await store.readChat(parent.chatId)).turns[0].attempt;
    if (attempt.status !== "completed") throw new Error("Expected Parent answer");
    const anchor = { version: 1, kind: "chat-text", chatId: parent.chatId, messageId: attempt.answer.id,
      revision: attempt.answer.revision, text: { from: 2, to: 9, quote: "focused", prefix: "A ", suffix: " answer." } } as const;
    const { chatId } = await jobs.ask({ kind: "branch", anchor }, "Child opening question");
    await idle(jobs);
    const prior = await store.readChat(chatId);
    const reopened = await ForestStore.open(dir);
    const change = { node: { kind: "chat" as const, id: chatId }, parent: prior.reference!.parent };
    await expect(reopened.confirmParentChange(change, "unused")).rejects.toThrow("fixed at creation");
    const continued = new ForestJobs(reopened, provider);
    const next = await continued.ask(null, "Continue the child history", chatId);
    await idle(continued);
    await continued.retry(chatId, next.questionId, next.attemptId);
    await idle(continued);
    for (const request of requests.slice(2)) {
      expect(request.messages.map(message => message.text)).toEqual([
        "A <focus>focused</focus> answer.", "Child opening question", "A focused answer.", "Continue the child history",
      ]);
    }
    const saved = await reopened.readChat(chatId);
    expect(saved.reference).toEqual(prior.reference);
    expect(saved.turns[0]).toEqual(prior.turns[0]);
  });
});

test("an unanchored branch keeps only the Parent history through its last completed Turn", async () => {
  await withForest(async (store, dir) => {
    const firstReply = Promise.withResolvers<ProviderReply<ChatProviderAnswer>>();
    const secondReply = Promise.withResolvers<ProviderReply<ChatProviderAnswer>>();
    const branchRequests = new Map<string, string[][]>();
    const mock = new MockProvider(0);
    const provider: ModelProvider = {
      propose: mock.propose.bind(mock),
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
    const jobs = new ForestJobs(store, provider);
    const { chatId: parentId } = await jobs.ask(null, "First Parent question");
    const target = { kind: "unanchored-branch", chatId: parentId } as const;
    const empty = await jobs.ask(target, "Start without inherited Turns");
    firstReply.resolve({ status: "completed", answer: { text: "First Parent answer", citations: [] } });
    await idle(jobs);
    expect(branchRequests.get("Start without inherited Turns")).toEqual([["Start without inherited Turns"]]);

    await jobs.ask(null, "Second Parent question", parentId);
    const branch = await jobs.ask(target, "Start with one inherited Turn");
    secondReply.resolve({ status: "completed", answer: { text: "Second Parent answer", citations: [] } });
    await idle(jobs);
    const parentHistory = ["First Parent question", "First Parent answer"];
    expect(branchRequests.get("Start with one inherited Turn")).toEqual([[...parentHistory, "Start with one inherited Turn"]]);
    await jobs.ask(null, "Later Parent question", parentId);
    await idle(jobs);

    const reopened = await ForestStore.open(dir);
    const resumed = new ForestJobs(reopened, provider);
    await resumed.ask(null, "Resume the empty branch", empty.chatId);
    const retry = await resumed.ask(null, "Retry the branch", branch.chatId);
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

test("a Conversation created at a PDF region sends the enclosing page and red focus on follow-up", async () => {
  await withForest(async (store, dir) => {
    await cp(fileURLToPath(new URL("../../../assets/Returning to a source.pdf", import.meta.url)), join(dir, "Guide.pdf"));
    const file = (await store.snapshot()).forest.resources.find(item => item.relativePath === "Guide.pdf")!;
    await store.updatePdfSourceContext(file.resourceId, { kind: "pdf", mode: "page-window", before: 0, after: 0 }, file.revision);
    const requests: ChatProviderRequest[] = [];
    const mock = new MockProvider(0);
    const jobs = new ForestJobs(store, {
      propose: mock.propose.bind(mock),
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
    const { chatId } = await jobs.ask({ kind: "source", anchor }, "Prior question");
    await idle(jobs);
    const prior = (await store.readChat(chatId)).turns[0];
    await jobs.ask(null, "Use the saved Parent region", chatId);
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
    const mock = new MockProvider(0);
    const provider: ModelProvider = { propose: mock.propose.bind(mock), answer(request, signal) {
      requests.push(request);
      return mock.answer(request, signal);
    } };
    const jobs = new ForestJobs(store, provider);
    const receipt = await jobs.ask(null, "Earlier context");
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
    const continued = new ForestJobs(reopened, provider);
    await continued.ask(target, "Selected default");
    await idle(continued);
    expect(requests[1].messages.map(({ role }) => role)).toEqual(["assistant", "user"]);
    expect(requests[1].messages[0].text).toContain("<focus>" + quote + "</focus>");
    expect(requests[1].research?.tools).not.toContain("web_search");
    const libraryEntry = await reopened.readTree(root.treeId);
    await reopened.saveTree({ ...libraryEntry, overrides: { sourceContext: { kind: "chat", mode: "full-history" } } });
    const migrated = await ForestStore.open(dir);
    expect((await migrated.readChat(root.id)).sourceContext).toEqual({ kind: "chat", mode: "full-history" });
    expect((await migrated.readTree(root.treeId)).overrides.sourceContext).toBeUndefined();
    const migratedJobs = new ForestJobs(migrated, provider);
    await migratedJobs.ask(target, "Explicit override");
    await idle(migratedJobs);
    expect(requests[2].messages.map(({ role }) => role)).toEqual(["user", "assistant", "user"]);
    expect(requests[2].messages[0].text).toBe("Earlier context");
  });
});

test("native answer titles settle the active opening turn, preserve manual renames, and clear pending labels on refusal", async () => {
  await withForest(async (store, dir) => {
    const mock = new MockProvider(0);
    const entered = Promise.withResolvers<void>();
    const answer = Promise.withResolvers<ProviderReply<ChatProviderAnswer>>();
    const requests: ChatProviderRequest[] = [];
    const jobs = new ForestJobs(store, { titleInAnswer: true, propose: mock.propose.bind(mock), async answer(request) {
      requests.push(request);
      const question = request.messages.at(-1)?.text;
      if (question === "Delayed title") { entered.resolve(); return answer.promise; }
      if (question === "Refused") return { status: "failed", code: "content-filter" };
      return { status: "completed", answer: { text: "Answer.", citations: [], title: "  Model\n title   " } };
    } });
    const opened = await jobs.ask(null, "Opening question");
    await idle(jobs);
    expect(requests[0].includeTitle).toBe(true);
    expect(await store.readChat(opened.chatId)).toMatchObject({ label: "Model title", labelOrigin: "generated" });
    await jobs.ask(null, "Second question", opened.chatId);
    await idle(jobs);
    expect(requests[1].includeTitle).toBeUndefined();
    const renamed = await jobs.ask(null, "Delayed title");
    await entered.promise;
    await store.updateChatDetails(renamed.chatId, "Manual title", undefined);
    answer.resolve({ status: "completed", answer: { text: "Answer.", citations: [], title: "Late model title" } });
    const refused = await jobs.ask(null, "Refused");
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
      propose: new MockProvider().propose,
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

test("a nested branch sends only its immediate parent's transcript through the anchor", async () => {
  await withForest(async (store, dir) => {
    const nested = await store.readChat("30000000-0000-4000-8000-000000000003");
    const anchor = nested.reference?.anchor;
    if (anchor?.kind !== "chat-text") throw new Error("Invalid fixture");
    const requests: ChatProviderRequest[] = [];
    const mock = new MockProvider(0);
    const jobs = new ForestJobs(store, { propose: mock.propose.bind(mock), answer(request, signal, inspect) {
      requests.push(request);
      return mock.answer(request, signal, inspect);
    } });
    const receipt = await jobs.ask({ kind: "branch", anchor }, nested.turns[0].question.text);
    await idle(jobs);
    expect(requests).toHaveLength(1);
    const sent = branchAnswerFixture.request.messages.slice(2).map((msg, i, messages) => ({ ...msg,
      ...(i < messages.length - 1 ? { messageRef: "msg-" + (i + 1) } : {}),
    }));
    sent[1].text = sent[1].text.replace("wealth is zero", "<focus>wealth is zero</focus>");
    expect(requests[0].messages).toEqual(sent);
    expect(requests[0].evidence).toEqual([]);
    expect(requests[0].research?.source).toEqual({ kind: "chat", mode: "full-history" });
    const reopened = await (await ForestStore.open(dir)).readChat(receipt.chatId);
    expect(reopened.treeId).toBe(nested.treeId);
    expect(reopened.reference).toEqual(nested.reference);
    expect(reopened.turns[0].attempt.requests).toMatchObject([{ provider:"mock", prompt:sent.at(-1)!.text, body:{...requests[0]}, response: expect.any(String) }]);
    await jobs.ask(null, "What about another example?", receipt.chatId);
    await idle(jobs);
    expect(requests[1].messages.slice(0,-2)).toEqual(sent.map((msg, i) => ({ ...msg, messageRef: "msg-" + (i + 1) })));
    expect(requests[1].messages.at(-1)?.text).toBe("What about another example?");
    expect(requests[1].evidence).toEqual([]);
    await store.updateConversationSourceContext(anchor.chatId, "selected-message");
    await jobs.ask({ kind: "branch", anchor }, "Use the immediate parent's override.");
    await idle(jobs);
    expect(requests[2].messages.map(message => message.role)).toEqual(["assistant", "user"]);
    expect(requests[2].messages[0].text).toContain("<focus>wealth is zero</focus>");
    await store.updateConversationSourceContext(anchor.chatId, null);
    await jobs.ask({ kind: "branch", anchor }, "Use the forest default again.");
    await idle(jobs);
    expect(requests[3].messages.map(message => message.role)).toEqual(["user", "assistant", "user"]);
  });
});

test("Markdown preview evidence uses the displayed selection and cites its raw range", async () => {
  await withForest(async (store, dir) => {
    const document = "The **north bed** dried slowly after rainfall.";
    const file = await store.createMarkdown("rain.md", document);
    const quote = "north bed** dried";
    const visibleQuote = "north bed dried";
    const from = document.indexOf(quote);
    const text = { quote, visibleQuote, from, to:from + quote.length, prefix:document.slice(0,from), suffix:document.slice(from + quote.length) };
    const anchor = { version:1 as const, kind:"markdown-text" as const, revision:file.revision,
      source:{ resourceId:file.resourceId, relativePath:file.relativePath, kind:"markdown" as const }, text };
    const jobs = new ForestJobs(store, new MockProvider(0));
    const question = "Explain this observation.";
    const receipt = await jobs.ask({kind:"source", anchor}, question);
    await idle(jobs);
    const saved = await (await ForestStore.open(dir)).readChat(receipt.chatId);
    const savedAnchor = saved.reference?.anchor;
    if (savedAnchor?.kind !== "markdown-text" || !savedAnchor.redirectPath) throw new Error("Missing Markdown Anchor");
    expect(savedAnchor).toEqual({ ...anchor, redirectPath: savedAnchor.redirectPath });
    const current = await store.readResource(file.resourceId);
    const linked = document.replace(quote, `[[${savedAnchor.redirectPath}|${visibleQuote}]]`);
    expect(current.content).toBe(linked);
    const {attempt} = saved.turns[0];
    const prompt = question;
    const context = document.replace(quote, "<focus>" + visibleQuote + "</focus>");
    expect(attempt.requests?.[0]).toMatchObject({ prompt, body:{
      messages:[{role:"user", text:prompt}], evidence:[{id:"source-1", kind:"text", text:context}],
    } });
    expect(attempt.evidence?.sources[0]).toMatchObject({anchor:{text:{from:0, to:linked.length, quote:linked}}});
    // An unsupported display string in a portable forest cannot supply new evidence.
    const labelFrom = linked.indexOf(visibleQuote);
    const forged = { ...anchor, revision: current.resource.revision, text: { ...text, from: labelFrom,
      to: labelFrom + visibleQuote.length, quote: visibleQuote, visibleQuote: "a different passage" } };
    const second = await jobs.ask({kind:"source", anchor:forged}, question);
    await idle(jobs);
    const snapshot = (await store.readChat(second.chatId)).turns[0].attempt.requests?.[0];
    expect(snapshot?.prompt).toBe(question);
    expect(snapshot?.body.evidence).toEqual([{id:"source-1",kind:"text",text:context,location:{kind:"markdown",lines:[1,1]}}]);
    await store.updateResearchSettings(null,{exclusions:{directories:[],resourceIds:[file.resourceId]}});
    const denied = await jobs.ask({kind:"continue",chatId:receipt.chatId},"Follow up.");
    await idle(jobs);
    const excluded = (await store.readChat(denied.chatId)).turns.at(-1)!.attempt.requests?.[0];
    expect(excluded?.body.evidence).toEqual([]);
    expect(excluded?.body.messages).toMatchObject([{role:"user",text:question}, {role:"assistant"}, {role:"user",text:"Follow up."}]);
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

test("a reopened conversation continues the mock reply list and a new chat starts at the first reply", async () => {
  await withForest(async (store, dir) => {
    const jobs = new ForestJobs(store, new MockProvider(0));
    const first = await jobs.ask(null, "What should I look for?");
    await idle(jobs);
    const reopened = await ForestStore.open(dir);
    const resumedJobs = new ForestJobs(reopened, new MockProvider(0));
    const second = await resumedJobs.ask(null, "How do I check it?", first.chatId);
    const independent = await resumedJobs.ask(null, "Start a separate topic");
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

test("a Markdown branch follows its current link label after reopening the Forest", async () => {
  await withForest(async (store, dir) => {
    const requests: ChatProviderRequest[] = [];
    const provider: ModelProvider = {
      propose: new MockProvider(0).propose,
      async answer(request) {
        requests.push(request);
        return { status: "completed", answer: { text: "Answer", citations: [] } };
      },
    };
    const jobs = new ForestJobs(store, provider);
    const source = await store.createMarkdown("redirect-source.md", "Before\n\nSelected text.\n\nAfter\n");
    const anchor = { version: 1, kind: "markdown-text", source: { ...source, kind: "markdown" }, revision: source.revision,
      text: { from: 8, to: 22, quote: "Selected text.", prefix: "Before\n\n", suffix: "\n\nAfter\n" } } as const;
    const { chatId } = await jobs.ask({ kind: "source", anchor }, "Explain the selected text");
    await idle(jobs);
    const record = await store.readChat(chatId);
    const saved = record.reference?.anchor;
    if (saved?.kind !== "markdown-text") throw new Error("Missing Markdown Anchor");
    expect(saved.redirectPath).toMatch(/^\.meta\/redirects\/[0-9a-f-]+\.json$/);
    const { content, resource } = await store.readResource(source.resourceId);
    expect(content).toBe(`Before\n\n[[${saved.redirectPath}|Selected text.]]\n\nAfter\n`);
    expect(requests[0].evidence).toMatchObject([{ text: "Before\n\n<focus>Selected text.</focus>\n\nAfter\n" }]);

    const relocated = await mkdtemp(join(tmpdir(), "drawbridge-redirect-"));
    try {
      await cp(dir, relocated, { recursive: true });
      const moved = await ForestStore.open(relocated);
      const resumed = new ForestJobs(moved, provider);
      const destination = `.meta/conversation/${chatId}.json`;
      expect(await moved.resolveMarkdownRedirect(saved.redirectPath)).toEqual([{ path: destination, node: { kind: "chat", id: chatId } }]);
      const revision = await moved.writeMarkdown(source.resourceId, resource.revision, `Before\n\n[[${saved.redirectPath}|Edited text.]]\n\nAfter\n`);
      await resumed.ask({ kind: "continue", chatId }, "Explain the edited wording");
      await idle(resumed);
      expect(requests[1].evidence).toMatchObject([{ text: "Before\n\n<focus>Edited text.</focus>\n\nAfter\n" }]);
      await moved.writeMarkdown(source.resourceId, revision, "Before\n\nEdited text.\n\nAfter\n");
      await resumed.ask({ kind: "continue", chatId }, "Explain the surrounding document");
      await idle(resumed);
      expect(requests[2].evidence).toMatchObject([{ text: "Before\n\nEdited text.\n\nAfter\n" }]);
      expect((await moved.readChat(chatId)).reference).toEqual(record.reference);
      await rm(join(relocated, destination));
      expect(await moved.resolveMarkdownRedirect(saved.redirectPath)).toEqual([{ path: destination }]);
    } finally {
      await rm(relocated, { recursive: true, force: true });
    }
  });
});

test("branches from the same Markdown selection share the original link", async () => {
  await withForest(async (store) => {
    const source = await store.createMarkdown("shared-source.md", "Revenue grew 10%.\n");
    const jobs = new ForestJobs(store, new MockProvider(0));
    const anchor = { version: 1, kind: "markdown-text", source: { ...source, kind: "markdown" }, revision: source.revision,
      text: { from: 0, to: 12, quote: "Revenue grew", prefix: "", suffix: " 10%.\n" } } as const;
    const first = await jobs.ask({ kind: "source", anchor }, "Explain revenue");
    await idle(jobs);
    const saved = (await store.readChat(first.chatId)).reference?.anchor;
    if (saved?.kind !== "markdown-text" || !saved.redirectPath) throw new Error("Missing Markdown Anchor");
    const linked = await store.readResource(source.resourceId);
    const from = saved.redirectPath.length + 3;
    const second = await jobs.ask({ kind: "source", anchor: { ...anchor, revision: linked.resource.revision,
      text: { ...anchor.text, from, to: from + 12 } } }, "Explain growth");
    await idle(jobs);
    expect(await store.readResource(source.resourceId)).toEqual(linked);
    expect(await store.resolveMarkdownRedirect(saved.redirectPath)).toEqual([first, second].map(({ chatId }) =>
      ({ path: `.meta/conversation/${chatId}.json`, node: { kind: "chat", id: chatId } })));
  });
});

test("a partial Markdown overlap only enlarges the shared focus after approval", async () => {
  await withForest(async (store, dir) => {
    const requests: ChatProviderRequest[] = [];
    const provider: ModelProvider = {
      propose: new MockProvider(0).propose,
      async answer(request) {
        requests.push(request);
        return { status: "completed", answer: { text: "Answer", citations: [] } };
      },
    };
    const jobs = new ForestJobs(store, provider);
    const source = await store.createMarkdown("overlap-source.md", "Revenue grew 10%.\n");
    const anchor = { version: 1, kind: "markdown-text", source: { ...source, kind: "markdown" }, revision: source.revision,
      text: { from: 0, to: 12, quote: "Revenue grew", prefix: "", suffix: " 10%.\n" } } as const;
    const first = await jobs.ask({ kind: "source", anchor }, "Explain revenue");
    await idle(jobs);
    const saved = (await store.readChat(first.chatId)).reference?.anchor;
    if (saved?.kind !== "markdown-text" || !saved.redirectPath) throw new Error("Missing Markdown Anchor");
    const linked = await store.readResource(source.resourceId);
    const from = saved.redirectPath.length + 3 + "Revenue ".length;
    const quote = "grew]] 10%";
    const overlap = { ...anchor, revision: linked.resource.revision,
      text: { from, to: from + quote.length, quote, prefix: "", suffix: ".\n" } };
    const review = await store.previewMarkdownAnchor(overlap);
    expect(review).toMatchObject({ label: "Revenue grew 10%" });
    await expect(jobs.ask({ kind: "source", anchor: overlap }, "Explain growth")).rejects.toThrow(/approve/i);
    expect(await store.readResource(source.resourceId)).toEqual(linked);
    expect(await store.resolveMarkdownRedirect(saved.redirectPath)).toHaveLength(1);

    const second = await jobs.ask({ kind: "source", anchor: overlap }, "Explain growth", undefined, undefined, undefined, review!.version);
    await idle(jobs);
    const reopened = await ForestStore.open(dir);
    expect((await reopened.readResource(source.resourceId)).content).toBe(`[[${saved.redirectPath}|Revenue grew 10%]].\n`);
    expect(await reopened.resolveMarkdownRedirect(saved.redirectPath)).toEqual([first, second].map(({ chatId }) =>
      ({ path: `.meta/conversation/${chatId}.json`, node: { kind: "chat", id: chatId } })));
    const resumed = new ForestJobs(reopened, provider);
    await resumed.ask({ kind: "continue", chatId: first.chatId }, "Explain the current focus");
    await idle(resumed);
    expect(requests).toHaveLength(3);
    expect(requests[0].evidence).toMatchObject([{ text: "<focus>Revenue grew</focus> 10%.\n" }]);
    for (const request of requests.slice(1)) {
      expect(request.evidence).toMatchObject([{ text: "<focus>Revenue grew 10%</focus>.\n" }]);
    }
  });
});

test("a Markdown Parent changes only when a Conversation edit is accepted", async () => {
  await withForest(async (store, dir) => {
    const requests: ChatProviderRequest[] = [];
    const provider: ModelProvider = {
      propose: new MockProvider(0).propose,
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
      text: { from: 8, to: 23, quote: "north bed [dry]", prefix: "Before\n\n", suffix: "\n\nAfter\n" } } as const;
    const jobs = new ForestJobs(store, provider);
    const { chatId, attemptId } = await jobs.ask({ kind: "source", anchor }, "Edit the wording");
    await idle(jobs);

    const reopened = await ForestStore.open(dir);
    const initial = await reopened.readChat(chatId);
    const saved = initial.reference?.anchor;
    if (saved?.kind !== "markdown-text") throw new Error("Missing Markdown Anchor");
    const raw = 'Before\n\n[[' + saved.redirectPath + '|north bed [dry\\]]]\n\nAfter\n';
    expect(requests[0].research?.tools).toEqual(["create_markdown_file", "edit_inline"]);
    expect(initial.turns[0].attempt).toMatchObject({ status: "completed", markdownEdit: {
      status: "pending", edits: [
        { before: "north bed [dry\\]", replacement: "north bed [damp\\]" },
        { before: "After", replacement: "Later" },
      ],
    } });
    const unchanged = (await reopened.readResource(source.resourceId)).content;
    expect(unchanged).toBe(raw);

    await reopened.reviewMarkdownEdit(chatId, attemptId, "discard");
    expect((await reopened.readResource(source.resourceId)).content).toBe(unchanged);
    expect((await reopened.readChat(chatId)).turns[0].attempt).toMatchObject({ markdownEdit: { status: "discarded" } });

    const resumed = new ForestJobs(reopened, provider);
    const retried = await resumed.ask({ kind: "continue", chatId }, "Edit again");
    await idle(resumed);
    await reopened.reviewMarkdownEdit(chatId, retried.attemptId, "accept");
    expect((await reopened.readResource(source.resourceId)).content).toBe(
      'Before\n\n[[' + saved.redirectPath + '|north bed [damp\\]]]\n\nLater\n');
    expect((await reopened.readChat(chatId)).turns[1].attempt).toMatchObject({ markdownEdit: { status: "accepted" } });
    await resumed.ask({ kind: "continue", chatId }, "Summarize the current document");
    await idle(resumed);
    expect(requests[2].evidence).toMatchObject([{ text: "Before\n\n<focus>north bed [damp]</focus>\n\nLater\n" }]);
  });
}, 30_000);

test("a pending Conversation edit cannot overwrite a newer Markdown revision", async () => {
  await withForest(async store => {
    const file = await store.createMarkdown("draft.md", "First draft.\n");
    const jobs = new ForestJobs(store, new MockProvider(0));
    const { chatId, attemptId } = await jobs.ask(file.resourceId, 'Replace "First draft." with "Second draft."');
    await idle(jobs, 10_000);
    await store.writeMarkdown(file.resourceId, file.revision, "Edited outside the Conversation.\n");
    await expect(store.reviewMarkdownEdit(chatId, attemptId, "accept")).rejects.toThrow("Markdown changed on disk");
    expect((await store.readResource(file.resourceId)).content).toBe("Edited outside the Conversation.\n");
    expect((await store.readChat(chatId)).turns[0].attempt).toMatchObject({ markdownEdit: { status: "pending" } });
    await store.reviewMarkdownEdit(chatId, attemptId, "discard");
  });
}, 30_000);
