import { expect, test } from "bun:test";
import { copyFile, mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { registerConversationHandlers } from "../../src/host/ipc/conversations";
import { ForestStore } from "../../src/store/forest-store";
import { ConversationJobs } from "../../src/jobs/conversation-attempts";
import { modelSettings } from "../../src/host/services/provider";
import { MockModel } from "../../src/providers/mock/protocol/model";

const storage = { isEncryptionAvailable: () => true, encryptString: (s: string) => Buffer.from(s), decryptString: (b: Buffer) => b.toString() };

async function fixture(run: (f: any) => Promise<void>, respond?: (requestNumber: number) => Promise<Response | undefined>) {
  const root = await mkdtemp(join(tmpdir(), "drawbridge-destination-"));
  await mkdir(join(root, "profile"));
  const store = await ForestStore.open(root);
  let network = 0;
  const bodies: any[] = [];
  const model = modelSettings(join(root, "profile"), new MockModel(0), storage, async (url, init) => {
    network++;
    bodies.push(JSON.parse(String(init.body)));
    const response = await respond?.(network);
    if (response) return response;
    const content = String(url).includes("deepseek") && bodies.at(-1)?.response_format?.type !== "json_object" ? 'Fixture answer.\n\n<drawbridge>\n{"localCitations":[],"toolCalls":[]}\n</drawbridge>' : JSON.stringify({ answerMarkdown: "Fixture answer.", localCitations: [], toolCalls: [] });
    if (String(url).includes("anthropic")) {
      return Response.json({ type: "message", content: [{ type: "text", text: content }], stop_reason: "end_turn" });
    }
    return Response.json({ choices: [{ finish_reason: "stop", message: { content } }] });
  });
  const jobs = new ConversationJobs(store, model.provider);
  const current = { root, store, jobs };
  const handlers = new Map();
  const prompts: any[] = [];
  let answer: number | (() => number) = 0;
  registerConversationHandlers({ bound: (name: string, fn: any) => handlers.set(name, fn), model,
    session: { assertCurrent: () => {} }, getWindow: () => ({}),
    dialog: { showMessageBox: async (_window: unknown, options: unknown) => {
      prompts.push(options);
      return { response: typeof answer === "function" ? answer() : answer };
    } } });
  const ask = (chatId?: string) => handlers.get("send-question")(current, { target: chatId ? { kind: "continue", chatId } : { kind: "standalone" }, question: "Continue the research." });
  try { await run({ root, store, jobs, model, prompts, ask, handlers, current, bodies, network: () => network,
    reply: (next: typeof answer) => { answer = next; } }); }
  finally { await jobs.settled(); await rm(root, { recursive: true, force: true }); }
}

test("a Provider change confirms the actual destination before any question or traffic is created", async () => {
  await fixture(async ({ ask, jobs, model, prompts, reply, store, network }: any) => {
    const first = await ask();
    await jobs.settled();
    await model.configure("gpt-4.1-mini", "synthetic-key");
    reply(1);
    await expect(ask(first.chatId)).rejects.toThrow("not sent");
    expect(prompts).toHaveLength(1);
    expect(prompts[0]).toMatchObject({ cancelId: 1, defaultId: 1 });
    expect(prompts[0].detail).toContain("Provider: OpenAI");
    expect(prompts[0].detail).toContain("Model: GPT-4.1 mini (gpt-4.1-mini)");
    expect(prompts[0].detail).toContain("Conversation history");
    expect(network()).toBe(0);
    expect((await store.readChat(first.chatId)).turns).toHaveLength(1);
  });
});

test("confirmation is required again after switching away and back, including retry", async () => {
  await fixture(async ({ ask, handlers, current, jobs, model, prompts, store }: any) => {
    const first = await ask();
    await jobs.settled();
    await model.configure("gpt-4.1-mini", "synthetic-key");
    await ask(first.chatId);
    await jobs.settled();
    expect(prompts).toHaveLength(1);
    await ask(first.chatId);
    await jobs.settled();
    expect(prompts).toHaveLength(1);
    await model.configure("mock", "");
    await model.configure("gpt-4.1-mini", "");
    await ask(first.chatId);
    await jobs.settled();
    expect(prompts).toHaveLength(2);
    await model.configure("mock", "");
    const failed = await handlers.get("send-question")(current, { target: { kind: "continue", chatId: first.chatId }, question: "/fail unavailable" });
    await jobs.settled();
    expect((await store.readChat(first.chatId)).turns.at(-1).attempt.status).toBe("failed");
    await model.configure("gpt-4.1-mini", "");
    await handlers.get("retry")(current, failed.chatId, failed.questionId, failed.attemptId);
    await jobs.settled();
    expect(prompts).toHaveLength(4);
  });
});

test("a Model change while confirmation is open cannot reuse consent for a different Model", async () => {
  await fixture(async ({ ask, jobs, model, handlers, current, network }: any) => {
    const first = await ask();
    await jobs.settled();
    await model.configure("gpt-4.1-mini", "synthetic-key");
    let change: Promise<unknown> | undefined;
    // Native UI is a system boundary; change settings while its response is pending.
    registerConversationHandlers({ bound: (name: string, fn: any) => handlers.set(name, fn), model,
      session: { assertCurrent: () => {} }, getWindow: () => ({}), dialog: { showMessageBox: async () => {
        change = model.configure("gpt-4.1", "");
        return { response: 0 };
      } } });
    await expect(handlers.get("send-question")(current, { target: { kind: "continue", chatId: first.chatId }, question: "Changed while open" })).rejects.toThrow("changed");
    await change;
    expect(network()).toBe(0);
  });
});

test("returning to the same Model while confirmation is open invalidates the confirmation", async () => {
  await fixture(async ({ ask, jobs, model, handlers, network, store }: any) => {
    const first = await ask();
    await jobs.settled();
    await model.configure("gpt-4.1-mini", "synthetic-key");
    const opened = Promise.withResolvers<void>();
    const confirmed = Promise.withResolvers<{ response: number }>();
    registerConversationHandlers({ bound: (name: string, fn: any) => handlers.set(name, fn), model,
      session: { assertCurrent: () => {} }, getWindow: () => ({}), dialog: { showMessageBox: () => {
        opened.resolve();
        return confirmed.promise;
      } } });
    const second = ask(first.chatId);
    await opened.promise;
    try {
      await model.configure("gpt-4.1", "");
      await model.configure("gpt-4.1-mini", "");
    } finally { confirmed.resolve({ response: 0 }); }
    await expect(second).rejects.toThrow("The Provider or Model changed");
    expect(network()).toBe(0);
    expect((await store.readChat(first.chatId)).turns).toHaveLength(1);
  });
});

function changeModelAfterConfirmation(model: ReturnType<typeof modelSettings>, nextModel: string) {
  const changed = Promise.withResolvers<void>();
  return {
    changed: changed.promise,
    confirm() {
      // Resume the handler's confirmation check before applying the next selection.
      queueMicrotask(() => queueMicrotask(() => {
        void model.configure(nextModel, "").then(() => changed.resolve(), changed.reject);
      }));
      return 0;
    },
  };
}

test("Send uses the confirmed Model even if it changes before the Provider request", async () => {
  await fixture(async ({ ask, jobs, model, prompts, reply, bodies }: any) => {
    const first = await ask();
    await jobs.settled();
    await model.configure("gpt-4.1-mini", "synthetic-key");
    const { confirm, changed } = changeModelAfterConfirmation(model, "gpt-4.1");
    reply(confirm);
    await ask(first.chatId);
    await changed;
    await jobs.settled();

    expect(prompts[0].detail).toContain("Model: GPT-4.1 mini (gpt-4.1-mini)");
    expect(bodies.map((body: { model: string }) => body.model)).toEqual(["gpt-4.1-mini"]);

    await ask(first.chatId);
    await jobs.settled();
    expect(bodies.map((body: { model: string }) => body.model)).toEqual(["gpt-4.1-mini", "gpt-4.1"]);
  });
});

test("a Conversation tool round uses the Model admitted by Send", async () => {
  const requested = Promise.withResolvers<void>();
  const toolReply = Promise.withResolvers<Response>();
  await fixture(async ({ root, store, jobs, model, handlers, current, bodies }: any) => {
    const pdf = new URL("../../data/samples/forests/reading-research/Returning to a source.pdf", import.meta.url);
    await copyFile(pdf, join(root, "Guide.pdf"));
    const source = (await store.snapshot()).forest.resources.find((item: { relativePath: string }) => item.relativePath === "Guide.pdf");
    await model.configure("deepseek-flash", "synthetic-key");
    const receipt = await handlers.get("send-question")(current, { target: { kind: "document", resourceId: source.resourceId }, question: "Explain the guide",
      scope: { requestWebSearch: true, maximumSourceContext: "resource", resourceIds: [] } });
    try {
      await requested.promise;
      await model.configure("deepseek-v4-pro", "");
    } finally {
      const toolCalls = [{ name: "request_anchor_context", range: { from: 2, to: 2 } }];
      const content = `<drawbridge>\n${JSON.stringify({ localCitations: [], toolCalls })}\n</drawbridge>`;
      toolReply.resolve(Response.json({ choices: [{ finish_reason: "stop", message: { content } }] }));
    }
    await jobs.settled();
    expect(bodies.map((body: { model: string }) => body.model)).toEqual(["deepseek-flash", "deepseek-flash"]);
    const finalInstructions = bodies[1].messages[0].content;
    expect(finalInstructions).toContain('"pageCount":1');
    expect(finalInstructions).toContain('"textPages":[1]');
    expect(finalInstructions).toContain('"previousRequests":[{"from":2,"to":2}]');
    expect(finalInstructions).toContain('"remainingCalls":0');
    expect(finalInstructions).toContain("Requested pages outside the PDF");
    expect(finalInstructions).not.toContain("request_anchor_context");
    expect((await store.readChat(receipt.chatId)).turns[0].attempt.status).toBe("completed");
  }, async requestNumber => {
    if (requestNumber === 1) {
      requested.resolve();
      return toolReply.promise;
    }
  });
});

test.each([
  ["openai/gpt-4.1-mini", "openai/gpt-4.1"],
  ["claude-sonnet-5-5", "claude-haiku-5-5"],
])("Retry admits %s even if Settings changes to %s before dispatch", async (confirmedModel, nextModel) => {
  await fixture(async ({ handlers, current, jobs, model, reply, bodies, store }: any) => {
    const failed = await handlers.get("send-question")(current, { target: { kind: "standalone" }, question: "/fail unavailable" });
    await jobs.settled();
    await model.configure(confirmedModel, "synthetic-key");
    const { confirm, changed } = changeModelAfterConfirmation(model, nextModel);
    reply(confirm);
    const retry = await handlers.get("retry")(current, failed.chatId, failed.questionId, failed.attemptId);
    await changed;
    await jobs.settled();
    expect(retry).toMatchObject({ kind: "started", questionId: failed.questionId });
    expect(bodies.map((body: { model: string }) => body.model)).toEqual([confirmedModel]);
    expect((await store.readChat(failed.chatId)).turns[0].attempt.status).toBe("completed");
  });
});

test("an unsupported Image Anchor is rejected before saving a Conversation or contacting a Provider", async () => {
  await fixture(async ({ root, store, model, handlers, current, network }: any) => {
    const { writeFile } = await import("node:fs/promises");
    const { createCanvas } = await import("@napi-rs/canvas");
    await writeFile(join(root, "Figure.png"), createCanvas(10, 10).toBuffer("image/png"));
    const image = (await store.explorerSnapshot()).images.find((item: any) => item.relativePath === "Figure.png");
    const { createImageRegionAnchor } = await import("../../src/nodes/image/anchor");
    const anchor = createImageRegionAnchor(image, { x: 0, y: 0, width: 1, height: 1 }, image.revision);
    await store.saveScreenshot(anchor.screenshotId, createCanvas(10, 10).toBuffer("image/png"), anchor);
    await model.configure("gpt-4.1-mini", "synthetic-key");
    await expect(handlers.get("send-question")(current, { target: { kind: "source", anchor }, question: "Explain this image" })).rejects.toThrow("Settings > Chat model");
    expect((await store.chatSummaries())).toHaveLength(0);
    expect(network()).toBe(0);
  });
});

async function imageAnchor(root: string, store: ForestStore) {
  const { writeFile } = await import("node:fs/promises");
  const { createCanvas } = await import("@napi-rs/canvas");
  const { createImageRegionAnchor } = await import("../../src/nodes/image/anchor");
  await writeFile(join(root, "Original.png"), createCanvas(60, 40).toBuffer("image/png"));
  const image = (await store.explorerSnapshot()).images.find(item => item.relativePath === "Original.png")!;
  const anchor = createImageRegionAnchor(image, { x: 0.25, y: 0.1, width: 0.5, height: 0.6 }, image.revision);
  await store.saveScreenshot(anchor.screenshotId, createCanvas(30, 24).toBuffer("image/png"), anchor);
  return anchor;
}

test("supported image requests keep the original Anchor and send its whole Image context to the confirmed Provider", async () => {
  await fixture(async ({ root, store, handlers, current, jobs, model, prompts, bodies }: any) => {
    const anchor = await imageAnchor(root, store);
    const first = await handlers.get("send-question")(current, { target: { kind: "source", anchor }, question: "Read the figure" });
    await jobs.settled();
    await model.configure("deepseek-flash", "synthetic-image-key");
    await handlers.get("send-question")(current, { target: { kind: "continue", chatId: first.chatId }, question: "Explain the marked region" });
    await jobs.settled();
    expect(prompts).toHaveLength(1);
    expect(prompts[0].detail).toContain("Provider: DeepSeek");
    expect(prompts[0].detail).toContain("Anchor Context");
    expect(prompts[0].detail).toContain("Conversation history");
    const request = bodies.find((body: any) => body.messages?.some((m: any) => m.content === "Explain the marked region"));
    expect(request.model).toBe("deepseek-flash");
    const image = request.messages.flatMap((message: any) => Array.isArray(message.content) ? message.content : []).find((part: any) => part.type === "image_url");
    expect(image.image_url.url).toStartWith("data:image/png;base64,");
    const { loadImage } = await import("@napi-rs/canvas");
    const decoded = await loadImage(Buffer.from(image.image_url.url.split(",")[1], "base64"));
    expect([decoded.width, decoded.height]).toEqual([60, 40]);
    const reopened = await ForestStore.open(root);
    expect((await reopened.readChat(first.chatId)).reference!.anchor).toEqual(anchor);
    expect((await reopened.readChat(first.chatId)).turns.at(-1)!.attempt.status).toBe("completed");
  });
});

test("destination disclosure includes attachments already present in outgoing Conversation history", async () => {
  await fixture(async ({ root, handlers, current, jobs, model, prompts, ask }: any) => {
    const { writeFile } = await import("node:fs/promises");
    const source = join(root, "Attachment.md");
    await writeFile(source, "Attached research.");
    const file = await model.files.upload(0, { purpose: "user_data" }, async () => source);
    const first = await handlers.get("send-question")(current, { target: { kind: "standalone" }, question: "Read the attachment", attachments: [{ id: file.id, provider: "mock", revision: 0 }] });
    await jobs.settled();
    await model.configure("gpt-4.1-mini", "synthetic-key");
    await model.configure("mock", "");
    await ask(first.chatId);
    await jobs.settled();
    expect(prompts).toHaveLength(1);
    expect(prompts[0].detail).toContain("Attachments (1)");
    expect(prompts[0].detail).toContain("Conversation history");
  });
});

test("retry confirmation and request include only the current Conversation and its Parent through the fork", async () => {
  await fixture(async ({ store, handlers, current, jobs, model, prompts, bodies }: any) => {
    const document = await store.createMarkdown("Root.md", "The research station opens at dawn.");
    const send = handlers.get("send-question");
    const parent = await send(current, { target: { kind: "document", resourceId: document.resourceId }, question: "When does the station open?" });
    await jobs.settled();
    const branch = await send(current, { target: { kind: "unanchored-branch", chatId: parent.chatId }, question: "Plan the visit." });
    await jobs.settled();
    await send(current, { target: { kind: "continue", chatId: parent.chatId }, question: "This question is after the fork." });
    await jobs.settled();
    const failed = await send(current, { target: { kind: "continue", chatId: branch.chatId }, question: "/fail unavailable" });
    await jobs.settled();
    await model.configure("gpt-4.1-mini", "synthetic-key");
    await handlers.get("retry")(current, failed.chatId, failed.questionId, failed.attemptId);
    await jobs.settled();

    expect(prompts).toHaveLength(1);
    expect(prompts[0].detail).toContain("Conversation history");
    expect(prompts[0].detail).toContain("Parent Conversation");
    expect(prompts[0].detail).not.toContain("document");
    const { messages } = bodies[0];
    expect(messages.filter((message: { role: string }) => message.role === "user").map(({ content }: { content: string }) => content))
      .toEqual([
        JSON.stringify({ messageRef: "msg-1", text: "When does the station open?" }),
        JSON.stringify({ messageRef: "msg-3", text: "Plan the visit." }),
        "/fail unavailable",
      ]);
  });
});

test("both kinds of branch confirm inherited history before saving or sending it to a new Provider", async () => {
  await fixture(async ({ ask, jobs, model, handlers, current, network, prompts, reply, store, bodies }: any) => {
    const { chatId } = await ask();
    await jobs.settled();
    const { answer } = (await store.readChat(chatId)).turns[0].attempt;
    const anchor = { version: 1, kind: "chat-text", chatId, messageId: answer.id, revision: answer.revision,
      text: { from: 0, to: answer.text.length, quote: answer.text, prefix: "", suffix: "" } };
    const branch = (target: unknown) => handlers.get("send-question")(current, { target, question: "Branch here." });
    await model.configure("gpt-4.1-mini", "synthetic-key");
    reply(1);
    for (const target of [{ kind: "branch", anchor }, { kind: "unanchored-branch", chatId }]) {
      await expect(branch(target)).rejects.toThrow("not sent");
      expect(prompts.at(-1).detail).toContain("Parent Conversation");
    }
    expect(prompts).toHaveLength(2);
    expect(network()).toBe(0);
    expect((await store.snapshot()).chats).toHaveLength(1);
    reply(0);
    const child = await branch({ kind: "unanchored-branch", chatId });
    await jobs.settled();
    expect(JSON.stringify(bodies)).toContain("Continue the research.");
    await ask(child.chatId);
    await jobs.settled();
    expect(prompts).toHaveLength(3);
  });
});

test("branch consent also follows a change of account at the same Provider", async () => {
  await fixture(async ({ ask, jobs, model, handlers, current, prompts, reply }: any) => {
    await model.configure("gpt-4.1-mini", "synthetic-key");
    const { chatId } = await ask();
    await jobs.settled();
    const branch = () => handlers.get("send-question")(current, { target: { kind: "unanchored-branch", chatId }, question: "New branch" });
    await branch();
    await jobs.settled();
    expect(prompts).toHaveLength(0);
    await model.configure("gpt-4.1-mini", "new-synthetic-key");
    reply(1);
    await expect(branch()).rejects.toThrow("not sent");
    expect(prompts).toHaveLength(1);
  });
});

test("clearing diagnostic snapshots preserves previous Attempts, answers and branch consent on reopen", async () => {
  await fixture(async ({ root, ask, jobs, store, handlers, current, model, reply, prompts, network }: any) => {
    const { chatId } = await ask();
    await jobs.settled();
    const chat = await store.readChat(chatId);
    const turn = chat.turns[0];
    const snapshot = { callId: crypto.randomUUID(), calledAt: Date.now(), provider: "mock", prompt: "source-only-marker", body: { raw: "source-only-marker" }, response: "raw-response-marker" };
    turn.attempt.requests = [snapshot];
    turn.previousAttempts = [{ id: crypto.randomUUID(), startedAt: turn.attempt.startedAt, finishedAt: turn.attempt.finishedAt,
      status: "failed", code: "unavailable", statusMessage: "Earlier error", requests: [snapshot] }];
    await store.saveChat(chat);
    await store.clearConversationDiagnostics();
    const reopened = await ForestStore.open(root);
    const saved = await reopened.readChat(chatId);
    expect(JSON.stringify(saved)).not.toContain("marker");
    expect(saved.turns[0].attempt).toMatchObject({ provider: "mock", answer: turn.attempt.answer });
    expect(saved.turns[0].previousAttempts?.[0]).toMatchObject({ provider: "mock", statusMessage: "Earlier error" });
    const restarted = { ...current, store: reopened, jobs: new ConversationJobs(reopened, model.provider) };
    await model.configure("gpt-4.1-mini", "synthetic-key");
    reply(1);
    await expect(handlers.get("send-question")(restarted, { target: { kind: "unanchored-branch", chatId }, question: "Next" })).rejects.toThrow("not sent");
    expect(prompts).toHaveLength(1);
    expect(network()).toBe(0);
  });
});

test("DeepSeek receives hosted tools only for approved questions or Automatic policy", async () => {
  await fixture(async ({ handlers, current, jobs, model, store, bodies }: any) => {
    const send = async (requestWebSearch?: boolean) => {
      const receipt = await handlers.get("send-question")(current, { target: { kind: "standalone" }, question: "Discuss the source.",
        scope: requestWebSearch === undefined ? undefined : { resourceIds: [], requestWebSearch, maximumSourceContext: "passage" } });
      await jobs.settled();
      expect((await store.readChat(receipt.chatId)).turns[0].attempt.status).toBe("completed");
      return bodies.at(-1).tools;
    };
    await model.configure("deepseek-flash", "synthetic-key");
    const tools = [{ type: "deepseek_web_search" }, { type: "deepseek_read_url" }];
    expect(await send()).toBeUndefined();
    expect(await send(false)).toBeUndefined();
    expect(await send(true)).toEqual(tools);
    await store.updateResearchSettings(null, { webSearch: "automatic" });
    expect(await send(false)).toEqual(tools);
    await store.updateResearchSettings(null, { webSearch: "off" });
    expect(await send(true)).toBeUndefined();
    await store.updateResearchSettings(null, { webSearch: "automatic" });
    await model.configure("gpt-4.1-mini", "synthetic-key");
    expect(await send(true)).toBeUndefined();
  });
});

test("a retry cannot reuse the previous Attempt's web permission", async () => {
  await fixture(async ({ handlers, current, jobs, model, bodies }: any) => {
    await model.configure("deepseek-flash", "synthetic-key");
    const receipt = await handlers.get("send-question")(current, { target: { kind: "standalone" }, question: "Find a source.",
      scope: { resourceIds: [], requestWebSearch: true, maximumSourceContext: "passage" } });
    await jobs.settled();
    expect(bodies[0].tools).toHaveLength(2);
    await handlers.get("retry")(current, receipt.chatId, receipt.questionId, receipt.attemptId);
    await jobs.settled();
    expect(bodies.at(-1).tools).toBeUndefined();
  }, async n => n === 1 ? Response.json({ error: "fixture" }, { status: 400 }) : undefined);
});

test("consent for a selected Parent message cannot disclose additional inherited history", async () => {
  await fixture(async ({ ask, jobs, store, handlers, current, model, prompts, reply, network }: any) => {
    const { chatId } = await ask();
    await jobs.settled();
    const { answer } = (await store.readChat(chatId)).turns[0].attempt;
    const anchor = { version: 1, kind: "chat-text", chatId, messageId: answer.id, revision: answer.revision,
      text: { from: 0, to: answer.text.length, quote: answer.text, prefix: "", suffix: "" } };
    const child = await handlers.get("send-question")(current, { target: { kind: "branch", anchor }, question: "Which part?" });
    await jobs.settled();
    const context = async (mode: string) => {
      const record = await store.readChat(chatId);
      await store.saveChat({ ...record, sourceContext: { kind: "chat", mode } });
    };
    await context("selected-message");
    await model.configure("gpt-4.1-mini", "synthetic-key");
    await ask(child.chatId);
    await jobs.settled();
    expect(prompts).toHaveLength(1);
    const requests = network();
    await context("full-history");
    reply(1);
    await expect(ask(child.chatId)).rejects.toThrow("not sent");
    expect(prompts).toHaveLength(2);
    expect(network()).toBe(requests);
    await context("selected-message");
    await ask(child.chatId);
    await jobs.settled();
    expect(prompts).toHaveLength(2);
  });
});
