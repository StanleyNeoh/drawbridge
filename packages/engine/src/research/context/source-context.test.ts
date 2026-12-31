import workspaceLocations from "../../../configs/workspace-locations.json" with { type: "json" };
import { test, expect } from "bun:test";
import { mkdtemp, writeFile, rm, copyFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { ConversationJobs } from "../../jobs/conversation-attempts";
import { MockModel } from "../../providers/mock/protocol/model";
import { ForestStore } from "../../store/forest-store";
import { emptyResearch, retrieve } from "./local-evidence";
import { prepareWritingContext } from "../writing/suggestions";
import { validatedCitations } from "./citations";
import type { ChatProviderRequest, ModelProvider } from "../../shared/provider-contracts";
import { hostedAnswer } from "../../providers/deepseek/protocol/web";
import { answerDeepSeek } from "../../providers/deepseek/protocol/requests";
import { answerAnthropic } from "../../providers/anthropic/requests";
import { parseUuid } from "../../shared/forest-contracts";

async function withStore(fn: (store: ForestStore, root: string) => Promise<void>) {
  const root = await mkdtemp(join(tmpdir(), "drawbridge-evidence-"));
  try { await fn(await ForestStore.open(root), root); }
  finally { await rm(root, { recursive: true, force: true }); }
}

async function wait(check: () => boolean) {
  const deadline = Date.now() + 4500;
  while (!check() && Date.now() < deadline) await Bun.sleep(5);
  expect(check()).toBe(true);
}

test("suggestions inherit the selected Conversation message or history through the Anchor, never later messages", async () => {
  await withStore(async store => {
    const jobs = new ConversationJobs(store, { async answer() {
      return { status: "completed", answer: { text: "A focused answer.", citations: [] } };
    } });
    const attachment = { id: "parent-file", filename: "parent.pdf", provider: "deepseek" } as const;
    const { chatId } = await jobs.sendQuestion({ target: { kind: "standalone" }, question: "Opening question", attachments: [attachment] });
    await jobs.settled();
    const { attempt } = (await store.readChat(chatId)).turns[0];
    if (attempt.status !== "completed") throw new Error("Expected Parent answer");
    const parent = { kind: "chat", id: chatId } as const;
    const anchor = { version: 1, kind: "chat-text", chatId, messageId: attempt.answer.id,
      revision: attempt.answer.revision, text: { from: 2, to: 9, quote: "focused", prefix: "A ", suffix: " answer." } } as const;
    const branch = await store.createMarkdownBranch({ parent, anchor, title: "Excerpt", body: "Draft" });
    const unanchored = await store.createMarkdownBranch({ parent, title: "Summary", body: "Other draft" });
    if (branch.status !== "saved" || unanchored.status !== "saved") throw new Error("Expected Markdown documents");
    await jobs.sendQuestion({ target: { kind: "continue", chatId }, question: "Later question" });
    await jobs.settled();
    const suggest = (id: string) => prepareWritingContext(store, id, "Draft", " text", new AbortController().signal);
    await store.updateResearchSettings(null, { conversationContextMode: "selected-message",
      markdownSuggestion: { mode: "window", before: 2, after: 1, includeParent: true } });
    expect((await suggest(unanchored.id)).parent).toBeUndefined();
    const selected = await suggest(branch.id);
    expect(selected).toMatchObject({ prefix: "ft", suffix: " " });
    expect(selected.parent?.messages).toMatchObject([{ text: "A focused answer.", focus: { from: 2, to: 9, unit: "utf16" } }]);
    expect(selected.parent?.messages[0].modelFiles).toBeUndefined();
    await store.updateConversationSourceContext(chatId, "full-history");
    const history = (await suggest(branch.id)).parent?.messages;
    expect(history?.map(item => item.text)).toEqual(["Opening question", "A focused answer."]);
    expect(history?.[0].modelFiles).toEqual([attachment]);
  });
});

test("a Conversation reads only its Markdown Parent and sends no Evidence when the Parent is excluded", async () => {
  await withStore(async (store, root) => {
    await copyFile(fileURLToPath(new URL("../../../" + workspaceLocations.examples["reading-research"].source + "/Returning to a source.pdf", import.meta.url)), join(root, "parent.pdf"));
    const pdf = (await store.snapshot()).forest.resources.find(file => file.kind === "pdf")!;
    const markdownId = parseUuid("10000000-0000-4000-8000-000000000001");
    const quote = "Source material.";
    await store.saveNote({ version: 1, id: markdownId, title: "Observations", body: quote,
      parent: { kind: "pdf", id: pdf.resourceId } });
    const { resource: markdown } = await store.readResource(markdownId);
    const requests: ChatProviderRequest[] = [];
    const mock = new MockModel(0);
    const jobs = new ConversationJobs(store, { answer(request, signal, inspect) {
      requests.push(request);
      return mock.answer(request, signal, inspect);
    } });
    const anchor = { version: 1, kind: "markdown-text", source: { ...markdown, kind: "markdown" }, revision: markdown.revision,
      text: { from: quote.length, to: quote.length, quote: "", prefix: "", suffix: "" } } as const;
    const receipt = await jobs.sendQuestion({ target: { kind: "source", anchor }, question: "Summarize.", scope: {
      maximumSourceContext: "paragraph", resourceIds: [pdf.resourceId], requestWebSearch: false,
    } });
    await wait(() => jobs.activeCount === 0);
    expect(requests[0].evidence[0]).toMatchObject({ text: quote, focus: { from: quote.length, to: quote.length, unit: "utf16" } });
    expect(requests[0].evidence).toHaveLength(1);
    expect(requests[0].research?.tools).toContain("edit_inline");
    expect(requests[0].research?.tools).not.toContain("request_anchor_context");
    const current = await store.readResource(markdownId);
    if (typeof current.content !== "string") throw new Error("Expected Markdown text");
    const branch = await store.createMarkdownBranch({ parent: { kind: "markdown", id: markdownId },
      anchor: { ...anchor, revision: current.resource.revision,
        text: { from: current.content.length, to: current.content.length, quote: "", prefix: "", suffix: "" } },
      title: "Child", body: "Draft" });
    if (branch.status !== "saved") throw new Error("Expected a Markdown Branch");
    await store.updateResearchSettings(null, { markdownSuggestion: { mode: "full", before: 800, after: 800, includeParent: true } });
    const suggest = () => prepareWritingContext(store, branch.id, "Draft", "", new AbortController().signal);
    expect((await suggest()).parent?.evidence).toEqual(requests[0].evidence);
    await store.updateResearchSettings(null, { exclusions: { resourceIds: [markdownId], directories: [] } });
    expect((await suggest()).parent).toBeUndefined();
    await jobs.sendQuestion({ target: { kind: "continue", chatId: receipt.chatId }, question: "Continue." });
    await wait(() => jobs.activeCount === 0);
    expect(requests[1].evidence).toEqual([]);
  });
});

test("Conversation and Markdown Branches reject the same stale PDF selections before writing", async () => {
  await withStore(async (store, root) => {
    await copyFile(fileURLToPath(new URL("../../../" + workspaceLocations.examples["reading-research"].source +
      "/Returning to a source.pdf", import.meta.url)), join(root, "Guide.pdf"));
    const before = await store.snapshot();
    const file = before.forest.resources.find(file => file.relativePath === "Guide.pdf")!;
    const parent = { kind: "pdf", id: file.resourceId } as const;
    const source = { kind: "pdf", relativePath: file.relativePath, resourceId: file.resourceId } as const;
    const quote = "DRAWBRIDGE / READING METHODS";
    const valid = { kind: "pdf-text", version: 1, revision: file.revision, source, pageIndex: 0,
      extractionVersion: "pdfjs-textlayer-v1", text: { from: 0, to: quote.length, quote, prefix: "", suffix: "" } } as const;
    let requests = 0;
    const jobs = new ConversationJobs(store, { async answer() { requests++; return { status: "failed", code: "unavailable" }; } });
    for (const anchor of [{ ...valid, pageIndex: 999 }, { ...valid, text: { ...valid.text, quote: "X".repeat(quote.length) } }]) {
      await expect(jobs.sendQuestion({ target: { kind: "source", anchor }, question: "Read this passage" })).rejects.toThrow();
      expect(await store.createMarkdownBranch({ parent, anchor, title: "Excerpt", body: quote })).toEqual({ status: "anchor-unavailable" });
    }
    const after = await store.snapshot();
    expect(after.chats).toEqual(before.chats);
    expect(after.forest.resources).toEqual(before.forest.resources);
    expect(requests).toBe(0);
  });
});

test("a cursor position follows the Parent Node through a rename for both Branch commands", async () => {
  for (const child of ["Conversation", "Markdown"] as const) await withStore(async store => {
    const text = "Remember this passage.";
    const original = await store.createMarkdown("Source.md", text);
    const anchor = { kind: "markdown-text", version: 1, source: { kind: "markdown", resourceId: original.resourceId,
      relativePath: original.relativePath }, revision: original.revision,
      text: { from: text.length, to: text.length, quote: "", prefix: "", suffix: "" } } as const;
    await store.renameFile(original.relativePath, "Moved.md");
    if (child === "Conversation") {
      const jobs = new ConversationJobs(store, new MockModel(0));
      const receipt = await jobs.sendQuestion({ target: { kind: "source", anchor }, question: "What does it say?" });
      await jobs.settled();
      expect((await store.readChat(receipt.chatId)).reference?.anchor).toMatchObject({ source: { relativePath: "Moved.md" } });
      return;
    }
    const branch = await store.createMarkdownBranch({ parent: { kind: "markdown", id: original.resourceId },
      anchor, title: "Excerpt", body: text });
    expect(branch.status).toBe("saved");
    if (branch.status === "saved") {
      const saved = (await store.readManifest()).resources.find(resource => resource.resourceId === branch.id);
      expect(saved?.anchor).toMatchObject({ source: { relativePath: "Moved.md" } });
    }
  });
});

test("Send and Retry stop at the Markdown Parent even when it branches from a Conversation about a PDF", async () => {
  await withStore(async (store, root) => {
    const pdfPath = join(root, "root.pdf");
    await copyFile(fileURLToPath(new URL("../../../" + workspaceLocations.examples["reading-research"].source +
      "/Returning to a source.pdf", import.meta.url)), pdfPath);
    const pdf = (await store.snapshot()).forest.resources.find(file => file.relativePath === "root.pdf")!;
    const parentJobs = new ConversationJobs(store, new MockModel(0));
    const parent = await parentJobs.sendQuestion({ target: { kind: "document", resourceId: pdf.resourceId }, question: "Private intermediate question" });
    await parentJobs.settled();
    const branch = await store.createMarkdownBranch({ parent: { kind: "chat", id: parent.chatId }, title: "Observations", body: "Immediate Markdown Parent." });
    if (branch.status !== "saved") throw new Error("Expected a Markdown Branch.");

    const requests: ChatProviderRequest[] = [];
    const jobs = new ConversationJobs(store, { async answer(request) {
      requests.push(request);
      return { status: "failed", code: "unavailable" };
    } });
    const first = await jobs.sendQuestion({ target: { kind: "document", resourceId: branch.id }, question: "Read the sources." });
    await jobs.settled();
    await jobs.retry(first.chatId, first.questionId, first.attemptId);
    await jobs.settled();
    expect(requests).toHaveLength(2);
    for (const request of requests) {
      expect(request.evidence.map(item => item.kind === "text" && item.text)).toEqual(["Immediate Markdown Parent."]);
      expect(request.messages.map(item => item.text)).toEqual(["Read the sources."]);
    }
  });
}, 20_000);

test("automatic web research persists searches, opened pages and cited sources", async () => {
  await withStore(async store => {
    await store.updateResearchSettings(null, { webSearch: "automatic" });
    const provider = new MockModel(0);
    const url = "https://example.org/article";
    const jobs = new ConversationJobs(store, { answer: provider.answer.bind(provider),
      async answerHosted() { return { status: "completed", answer: hostedAnswer({ choices: [{ finish_reason: "stop", message: {
        content: "🌿 Example result.", annotations: [{ type: "url_citation", url_citation: { url, start_index: 2, end_index: 16 } }],
        server_tool_calls: [{ calls: [
          { action: { type: "search", queries: ["public research"] }, status: "completed", sources: [{ url: "https://example.org/hit" }] },
          { action: { type: "read_link", url }, status: "completed", page: { url, title: "Opened article" } },
        ] }],
      } }] }, "chat/completions") }; },
    });
    const receipt = await jobs.sendQuestion({ target: { kind: "standalone" }, question: "Find public research." });
    await wait(() => jobs.activeCount === 0);
    const chat = await store.readChat(receipt.chatId);
    expect(chat.turns[0].attempt.evidence?.searches).toEqual([{ query: "public research", status: "completed" }]);
    expect(chat.turns[0].attempt.evidence?.citations[0].evidenceIds).toEqual(["web-1"]);
    expect(chat.turns[0].attempt.evidence?.citations[0].claim).toEqual({ from: 3, to: 17 });
    expect(chat.turns[0].attempt.evidence?.webActivity?.map(item => item.kind)).toEqual(["search", "open"]);
    expect(chat.turns[0].attempt.evidence?.sources).toEqual([{ id: "web-1", kind: "web", url, title: "Opened article", excerpt: "" }]);
  });
});

test("a shared tool can be enabled independently by node kind after reopening", async () => {
  await withStore(async (store, root) => {
    const markdown = await store.createMarkdown("research.md", "Source material.");
    await Promise.all([
      store.updateResearchSettings(null, { toolPreferences: { markdown: { create_markdown_file: false } } }),
    ]);
    const reopened = await ForestStore.open(root);
    expect((await reopened.readManifest()).settings.toolPreferences).toEqual({
      markdown: { create_markdown_file: false },
    });
    const received: Array<{ hosted: boolean; research: ChatProviderRequest["research"] }> = [];
    function answer(hosted: boolean): ModelProvider["answer"] {
      return async request => {
        received.push({ hosted, research: request.research });
        return { status: "completed", answer: { text: "Answer.", citations: [] } };
      };
    }
    const jobs = new ConversationJobs(reopened, { answer: answer(false), answerHosted: answer(true) });
    await jobs.sendQuestion({ target: { kind: "document", resourceId: markdown.resourceId }, question: "Summarize the document." });
    await wait(() => jobs.activeCount === 0);
    await jobs.sendQuestion({ target: { kind: "standalone" }, question: "Start a conversation." });
    await wait(() => jobs.activeCount === 0);
    expect(received[0]).toMatchObject({ hosted: false, research: { kind: "markdown" } });
    expect(received[0].research?.tools).not.toContain("web_search");
    expect(received[0].research?.tools).not.toContain("create_markdown_file");
    expect(received[1]).toMatchObject({ hosted: false, research: { kind: "chat" } });
    expect(received[1].research?.tools).not.toContain("web_search");
    expect(received[1].research?.tools).toContain("create_markdown_file");
  });
});

test("the reading guide preserves line boundaries for evidence and raw offsets for citations", async () => {
  await withStore(async (store, root) => {
    await copyFile(fileURLToPath(new URL("../../../" + workspaceLocations.examples["reading-research"].source + "/Returning to a source.pdf", import.meta.url)), join(root,"guide.pdf"));
    const file = (await store.snapshot()).forest.resources[0];
    const result = emptyResearch();
    await retrieve(store, result, file, undefined, "resource", "", new AbortController().signal);
    const source = result.history.sources[0];
    if (source.kind !== "local" || source.anchor.kind !== "pdf-text") throw Error("Missing passage");
    expect(source.excerpt).toMatch(/METHODS\s+Returning/);
    expect(source.excerpt).toMatch(/before\s+rain/);
    expect(result.payload[0]).toMatchObject({kind:"text",text:source.excerpt});
    expect(source.anchor.text.quote).toContain("beforerain");
    expect(source.anchor.text.to - source.anchor.text.from).toEqual(source.anchor.text.quote.length);
  });
});

test("PDF retrieval records exact page spans and distinguishes image-only pages", async () => {
  await withStore(async (store, root) => {
    await copyFile(fileURLToPath(new URL("../../../" + workspaceLocations.fixtures.windows + "/forest/papers/mixed-scan.pdf", import.meta.url)), join(root,"paper.pdf"));
    const file = (await store.snapshot()).forest.resources[0];
    const firstPage = emptyResearch();
    await retrieve(store, firstPage, file, undefined, "resource", "paper", new AbortController().signal, { before: 0, after: 0 });
    const first = firstPage.history.sources[0];
    if (first.kind !== "local" || first.anchor.kind !== "pdf-text") throw Error("Missing PDF page");
    const quote = first.anchor.text.quote.slice(0, 12);
    const result = emptyResearch();
    await retrieve(store, result, file, { ...first.anchor, text: { from: 0, to: quote.length, quote, prefix: "", suffix: "" } },
      "resource", "paper", new AbortController().signal, { before: 0, after: 1 });
    expect(firstPage.history.skipped).toEqual([]);
    expect(result.payload[0]).toMatchObject({ location: { kind: "pdf", page: 1 }, focus: { from: 0, to: 12, unit: "utf16" } });
    expect(result.history.sources.length).toBeGreaterThan(0);
    expect(result.history.sources[0]).toMatchObject({ kind: "local", anchor: { kind: "pdf-text", pageIndex: 0, revision: file.revision } });
    expect(result.history.skipped.some(line => line.includes("no text layer"))).toBe(true);
    expect(validatedCitations("abc", [
      { claim: { from: 0, to: 3 }, evidenceIds: ["missing"] },
      { claim: { from: 0, to: 4 }, evidenceIds: ["source-1"] },
    ], result.history)).toEqual([]);
  });
});

test("image-only PDF pages are sent in the Anchor Context window, with focus only for a region Anchor", async () => {
  await withStore(async (store, root) => {
    await copyFile(fileURLToPath(new URL("../../../" + workspaceLocations.fixtures.windows + "/forest/papers/mixed-scan.pdf", import.meta.url)), join(root, "paper.pdf"));
    const file = (await store.snapshot()).forest.resources[0];
    const treeId = parseUuid("20000000-0000-4000-8000-000000000001");
    await store.saveTree({ version: 1, id: treeId, root: file, title: "My library title",
      overrides: { sourceContext: { kind: "pdf", from: 1, to: 1 } } });
    const reopened = await ForestStore.open(root);
    const requests: ChatProviderRequest[] = [];
    const jobs = new ConversationJobs(reopened, {
      async answer(request) {
        requests.push(request);
        const text = "Read the PDF.";
        const image = request.evidence.find(item => item.kind === "image")!;
        return { status: "completed", answer: { text, citations: [], research: { answerMarkdown: text, toolCalls: [],
          localCitations: [{ answerQuote: text, evidence: [{ sourceId: image.id, quote: null }] }] } } };
      },
    });
    const whole = await jobs.sendQuestion({ target: { kind: "document", resourceId: file.resourceId }, question: "Read the whole PDF." });
    await wait(() => jobs.activeCount === 0);
    expect(requests[0].research?.source).toEqual({ kind: "pdf", mode: "all-pages" });
    expect(requests[0].evidence[0]).toMatchObject({ location: { kind: "pdf", page: 1 } });
    const scan = requests[0].evidence[1];
    if (scan?.kind !== "image") throw new Error("Expected the second page as image evidence.");
    expect(scan).toMatchObject({ page: 2, focus: false });
    expect((await reopened.readChat(whole.chatId)).turns[0].attempt).toMatchObject({
      status: "completed", answer: { text: "Read the PDF." }, evidence: { citations: [] },
    });
    expect(requests[0].contextStatus ?? []).toEqual([]);

    const page = await loadImage(Buffer.from(scan.bytes));
    expect(page.width).toBeGreaterThan(1000);
    expect(page.height).toBeGreaterThan(page.width);

    await reopened.updatePdfSourceContext(file.resourceId, { kind: "pdf", mode: "page-window", before: 0, after: 1 }, file.revision);
    const firstPage = emptyResearch();
    await retrieve(reopened, firstPage, file, undefined, "resource", "", new AbortController().signal, { before: 0, after: 0 });
    const first = firstPage.history.sources[0];
    if (first?.kind !== "local" || first.anchor.kind !== "pdf-text") throw new Error("Expected the first page text.");
    const quote = first.anchor.text.quote.slice(0, 12);
    await jobs.sendQuestion({ target: { kind: "source", anchor: { ...first.anchor,
      text: { from: 0, to: quote.length, quote, prefix: "", suffix: "" } } }, question: "Read the following page." });
    await wait(() => jobs.activeCount === 0);
    expect(requests[1].evidence[0]).toMatchObject({ kind: "text", text: expect.stringContaining(quote), focus: { from: 0, to: 12, unit: "utf16" } });
    expect(requests[1].evidence[1]).toEqual(scan);
    const draft = await reopened.createMarkdownBranch({ parent: { kind: "pdf", id: file.resourceId }, title: "Draft", body: "",
      anchor: { ...first.anchor, text: { from: 0, to: quote.length, quote, prefix: "", suffix: "" } } });
    if (draft.status !== "saved") throw new Error("Expected a Markdown Branch from the PDF.");
    await reopened.updateResearchSettings(null, { markdownSuggestion: { mode: "window", before: 5, after: 3, includeParent: true } });
    const suggest = () => prepareWritingContext(reopened, draft.id, "Writing", "", new AbortController().signal);
    expect((await suggest()).parent?.evidence).toEqual(requests[1].evidence);
    await reopened.updatePdfSourceContext(file.resourceId, { kind: "pdf", mode: "page-window", before: 0, after: 0 }, file.revision);
    expect((await suggest()).parent?.evidence).toEqual([requests[1].evidence[0]]);

    const region = { version: 1, kind: "pdf-region", source: first.anchor.source, revision: file.revision, pageIndex: 1,
      region: { x: 0.1, y: 0.15, width: 0.7, height: 0.4 }, screenshotId: parseUuid(crypto.randomUUID()) } as const;
    const cropped = await jobs.sendQuestion({ target: { kind: "source", anchor: region }, question: "Read the selected part of the scanned page." });
    await wait(() => jobs.activeCount === 0);
    expect(requests[2].evidence).toHaveLength(1);
    const focusedPage = requests[2].evidence[0];
    if (focusedPage?.kind !== "image") throw new Error("Expected a focused page image.");
    expect(focusedPage.page).toEqual(2);
    const cited = (await reopened.readChat(cropped.chatId)).turns[0].attempt.evidence;
    expect(cited?.sources).toMatchObject([{ kind: "local", anchor: region }]);
    expect(cited?.citations).toMatchObject([{ evidenceIds: [cited?.sources[0].id] }]);
    expect(requests[2].contextStatus ?? []).toEqual([]);
    const canvas = createCanvas(page.width, page.height);
    const context = canvas.getContext("2d");
    const outline = (image: typeof page) => {
      context.drawImage(image, 0, 0);
      return [...context.getImageData(Math.round(page.width * region.region.x), Math.round(page.height / 3), 1, 1).data];
    };
    expect(outline(page)).not.toEqual([255, 0, 0, 255]);
    expect(outline(await loadImage(Buffer.from(focusedPage.bytes)))).toEqual([255, 0, 0, 255]);
  });
}, 20_000);

async function writePaper(root: string, pageCount: number, focus: string) {
  const lines = Array.from({ length: 90 }, (_, index) =>
    `Line ${index + 1}. An item of source material presented for study and comparison.`);
  const stream = ["BT /F1 10 Tf 12 TL 24 1536 Td", ...[...lines, focus].map(line => `(${line}) Tj T*`), "ET"].join("\n");
  const pages = Array.from({ length: pageCount }, (_, index) => `${index + 5} 0 R`);
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    `<< /Type /Pages /Count ${pageCount} /Kids [${pages.join(" ")}] >>`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    ...pages.map(() => "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 620 1600] /Resources << /Font << /F1 3 0 R >> >> /Contents 4 0 R >>"),
  ];
  let pdf = "%PDF-1.4\n";
  const offsets = objects.map((object, index) => {
    const offset = pdf.length;
    pdf += `${index + 1} 0 obj\n${object}\nendobj\n`;
    return String(offset).padStart(10, "0") + " 00000 n ";
  });
  const xref = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.join("\n")}\n`;
  pdf += `trailer\n<< /Root 1 0 R /Size ${objects.length + 1} >>\nstartxref\n${xref}\n%%EOF\n`;
  await writeFile(join(root, "long-paper.pdf"), pdf);
}

test("PDF requests use saved offsets after reopening, allow a same-Turn override, and preserve the focus", async () => {
  await withStore(async (store, root) => {
    const pageCount = 26;
    const focus = "Focus near the end of the page.";
    await writePaper(root, pageCount, focus);
    const file = (await store.snapshot()).forest.resources[0];
    const initial = emptyResearch();
    await retrieve(store, initial, file, undefined, "resource", "", new AbortController().signal,
      { before: 0, after: 0 }, pageCount - 1);
    const source = initial.history.sources[0];
    if (source?.kind !== "local" || source.anchor.kind !== "pdf-text") throw new Error("Missing text on the final PDF page");
    const from = source.anchor.text.quote.indexOf(focus);
    expect(from).toBeGreaterThan(6000);
    await store.updatePdfSourceContext(file.resourceId, { kind: "pdf", mode: "page-window", before: 2, after: 1 }, file.revision);
    const reopened = await ForestStore.open(root);
    const requests: ChatProviderRequest[] = [];
    const jobs = new ConversationJobs(reopened, {
      async answer(request) {
        requests.push(request);
        if (requests.length === 1) return { status: "completed", answer: { text: "", citations: [], research: {
          answerMarkdown: "", localCitations: [], toolCalls: [
            { name: "request_anchor_context", range: { from: 10, to: 11 } },
          ],
        } } };
        return { status: "completed", answer: { text: "Read the requested pages.", citations: [] } };
      },
    });
    const fileReference = { id: "store-document", filename: "notes.pdf", provider: "deepseek" } as const;
    const target = { kind: "source", anchor: { ...source.anchor,
      text: { from, to: from + focus.length, quote: focus, prefix: "", suffix: "" } } } as const;
    const branch = await jobs.sendQuestion({ target, question: "Consider the highlighted sentence.", attachments: [fileReference] }, async files => { expect(files).toEqual([fileReference]); });
    await wait(() => jobs.activeCount === 0);
    const saved = await reopened.readChat(branch.chatId);
    expect(saved.turns).toHaveLength(1);
    expect(saved.turns[0].attempt).toMatchObject({ id: branch.attemptId, status: "completed" });
    expect(requests[0].messages.at(-1)?.modelFiles).toEqual([fileReference]);
    expect(requests[1].messages).toEqual(requests[0].messages);
    await jobs.sendQuestion({ target: { kind: "continue", chatId: branch.chatId }, question: "Continue from the saved page window." });
    await wait(() => jobs.activeCount === 0);
    const pagesIn = (request: ChatProviderRequest) =>
      request.evidence.map(item => item.kind === "text" && item.location?.kind === "pdf" ? item.location.page : undefined);
    expect(requests[0].research?.tools).toContain("request_anchor_context");
    expect(pagesIn(requests[0])).toEqual([24, 25, 26]);
    expect(requests[0].research?.pdfContext).toMatchObject({
      pageCount: 26, window: { from: 24, to: 26 }, textPages: [24, 25, 26], imagePages: [],
      previousRequests: [], remainingCalls: 4,
    });
    expect(requests[1].research?.pdfContext).toMatchObject({
      window: { from: 10, to: 26 }, previousRequests: [{ from: 10, to: 11 }], remainingCalls: 3,
    });
    expect(requests[1].evidence.at(-1)?.id).toBe(requests[0].evidence.at(-1)?.id);
    expect(requests[1].evidence[0].id).not.toBe(requests[0].evidence[0].id);
    expect(pagesIn(requests[1])).toEqual(Array.from({ length: 17 }, (_, index) => index + 10));
    expect(pagesIn(requests[2])).toEqual([24, 25, 26]);
    for (const request of requests) {
      const last = request.evidence.at(-1);
      if (last?.kind !== "text" || !last.focus) throw new Error("Expected focused PDF text");
      expect(last.text.slice(last.focus.from, last.focus.to)).toBe(focus);
    }
    await reopened.updatePdfSourceContext(file.resourceId, { kind: "pdf", mode: "all-pages" }, file.revision);
    const whole = new ConversationJobs(await ForestStore.open(root), {
      async answer(request) {
        requests.push(request);
        return { status: "completed", answer: { text: "Read the whole PDF.", citations: [] } };
      },
    });
    await whole.sendQuestion({ target: { kind: "continue", chatId: branch.chatId }, question: "Use the saved whole-PDF setting." });
    await wait(() => whole.activeCount === 0);
    expect(pagesIn(requests[3])).toEqual(Array.from({ length: pageCount }, (_, index) => index + 1));
    await whole.sendQuestion({ target: { kind: "standalone" }, question: "A separate Conversation." });
    await wait(() => whole.activeCount === 0);
    expect(requests[4].research?.tools).not.toContain("request_anchor_context");
  });
});

test.each(["text context only", "too large"])("a Provider can finish with the previous PDF window after expansion failed (%s)", async reason => {
  await withStore(async (store, root) => {
    if (reason === "too large") await writePaper(root, 45, "Last line.");
    else await copyFile(fileURLToPath(new URL("../../../" + workspaceLocations.fixtures.windows + "/forest/papers/mixed-scan.pdf", import.meta.url)), join(root, "paper.pdf"));
    const file = (await store.snapshot()).forest.resources[0];
    await store.updatePdfSourceContext(file.resourceId, { kind: "pdf", mode: "page-window", before: 0, after: 0 }, file.revision);
    const initial = emptyResearch();
    await retrieve(store, initial, file, undefined, "resource", "", new AbortController().signal, { before: 0, after: 0 });
    const first = initial.history.sources[0];
    if (first?.kind !== "local" || first.anchor.kind !== "pdf-text") throw new Error("Missing PDF text");
    const sent: ChatProviderRequest[] = [];
    const jobs = new ConversationJobs(store, {
      answer(request, signal, inspect) {
        return answerAnthropic(request, signal, {
          model: "claude-sonnet-5-5", readKey: () => "fixture", inspect,
          async transport() {
            sent.push(request);
            const content = JSON.stringify(sent.length === 1 ? {
              answerMarkdown: "", localCitations: [], toolCalls: [{ name: "request_anchor_context", range: { from: 2, to: 45 } }],
            } : { answerMarkdown: "Only page one is available.", localCitations: [], toolCalls: [] });
            return Response.json({ type: "message", stop_reason: "end_turn", content: [{ type: "text", text: content }] });
          },
        });
      },
    });
    const branch = await jobs.sendQuestion({ target: { kind: "source", anchor: first.anchor }, question: "Explain." });
    await jobs.settled();
    expect(sent).toHaveLength(2);
    expect(sent[1].evidence).toEqual(sent[0].evidence);
    expect(sent[1].research?.tools).not.toContain("request_anchor_context");
    expect(sent[1].research?.pdfContext).toMatchObject({ remainingCalls: 0, textPages: [1], stopped: expect.stringContaining(reason) });
    const { attempt } = (await store.readChat(branch.chatId)).turns[0];
    expect(attempt.evidence?.toolActivity?.at(-1)).toMatchObject({ status: "skipped", label: expect.stringContaining(reason) });
    expect(attempt.status).toBe("completed");
  });
}, 15_000);

test("a PDF Attempt reserves a final answer after four page requests", async () => {
  await withStore(async (store, root) => {
    await writePaper(root, 6, "Last line.");
    const file = (await store.snapshot()).forest.resources[0];
    const requests: ChatProviderRequest[] = [];
    const jobs = new ConversationJobs(store, {
      async answer(request) {
        requests.push(request);
        const page = requests.length;
        if (page <= 4) return { status: "completed", answer: { text: "", citations: [], research: {
          answerMarkdown: "", localCitations: [], toolCalls: [
            { name: "request_anchor_context", range: { from: page, to: page } },
          ],
        } } };
        return { status: "completed", answer: { text: "Based on the available pages.", citations: [] } };
      },
    });
    const branch = await jobs.sendQuestion({ target: { kind: "document", resourceId: file.resourceId }, question: "Review the paper." });
    await jobs.settled();
    expect(requests.map(request => request.research?.pdfContext?.remainingCalls)).toEqual([4, 3, 2, 1, 0]);
    expect(requests.at(-1)?.research?.tools).not.toContain("request_anchor_context");
    expect((await store.readChat(branch.chatId)).turns[0].attempt.status).toBe("completed");
  });
});

test("equivalent PDF windows after including the Anchor and clipping end the retrieval loop", async () => {
  await withStore(async (store, root) => {
    await writePaper(root, 3, "Last line.");
    const file = (await store.snapshot()).forest.resources[0];
    const initial = emptyResearch();
    await retrieve(store, initial, file, undefined, "resource", "", new AbortController().signal, { before: 0, after: 0 });
    const first = initial.history.sources[0];
    if (first?.kind !== "local" || first.anchor.kind !== "pdf-text") throw new Error("Missing PDF text");
    const requests: ChatProviderRequest[] = [];
    const ranges = [{ from: 3, to: 3 }, { from: 2, to: 8 }];
    const instructions: string[] = [];
    const jobs = new ConversationJobs(store, {
      answer(request, signal, inspect) {
        requests.push(request);
        return answerDeepSeek(request, signal, {
          model: "deepseek-flash", structured: true, readKey: () => "fixture", inspect,
          async transport(_, init) {
            instructions.push(JSON.parse(String(init.body)).messages[0].content);
            const range = ranges[instructions.length - 1];
            const content = JSON.stringify({
              answerMarkdown: range ? "" : "I can answer now.", localCitations: [],
              toolCalls: range ? [{ name: "request_anchor_context", range }] : [],
            });
            return Response.json({ choices: [{ finish_reason: "stop", message: { content } }] });
          },
        });
      },
    });
    const branch = await jobs.sendQuestion({ target: { kind: "source", anchor: first.anchor }, question: "Explain." });
    await jobs.settled();
    expect(requests[2].research?.pdfContext).toMatchObject({
      previousRequests: ranges, remainingCalls: 0, window: { from: 1, to: 3 }, textPages: [1, 2, 3],
    });
    expect(requests[2].research?.tools).not.toContain("request_anchor_context");
    expect(instructions).toHaveLength(3);
    expect(instructions[0]).toContain("request_anchor_context");
    expect(instructions[2]).not.toContain("request_anchor_context");
    expect(instructions[2]).toContain('"remainingCalls":0');
    const { attempt } = (await store.readChat(branch.chatId)).turns[0];
    expect(attempt.evidence?.toolActivity?.at(-1)?.status).toBe("skipped");
    expect(attempt).toMatchObject({ status: "completed", answer: { text: "I can answer now." } });
  });
});

test("anchored Markdown sends the whole file with focus and offers inline editing", async () => {
  await withStore(async store => {
    const document = "# Study \u{1f9ea} & &amp; <focus>Initial claim.</focus>\n\nInitial claim.\n\nA second paragraph already in scope.\n\n## Results\n\nMeasured rainfall was 24 mm.";
    const file = await store.createMarkdown("rain.md", document);
    const quote = "Initial claim.";
    const from = document.lastIndexOf(quote);
    const anchor = { version: 1 as const, kind: "markdown-text" as const, revision: file.revision,
      source: { resourceId: file.resourceId, relativePath: file.relativePath, kind: "markdown" as const },
      text: { from: from, to: from, quote: "", prefix: "", suffix: "" } };
    const requests: ChatProviderRequest[] = [];
    const provider: ModelProvider = { async answer(request) {
      requests.push(structuredClone(request));
      const text = request.evidence.some(item => item.kind === "text" && item.text.includes("24 mm")) ? "It was 24 mm." : "Unavailable.";
      return { status: "completed", answer: { text, citations: [] } };
    } };
    const jobs = new ConversationJobs(store, provider);
    const receipt = await jobs.sendQuestion({ target: { kind: "source", anchor }, question: "How much rainfall was measured?" });
    await wait(() => jobs.activeCount === 0);
    expect(requests[0].evidence).toEqual([{ id: "source-1", kind: "text",
      location: { kind: "markdown", lines: [1, 9] }, text: document, focus: { from, to: from, unit: "utf16" } }]);
    expect(requests).toHaveLength(1);
    expect(requests[0].research?.tools).toEqual(["create_markdown_file", "edit_inline"]);
    const chat = await store.readChat(receipt.chatId);
    expect(chat.reference).toMatchObject({ parent: { kind: "markdown", id: file.resourceId },
      anchor: { ...anchor, redirectPath: expect.stringMatching(/^\.meta\/redirects\//) } });
    expect(chat.turns[0].attempt).toMatchObject({ status: "completed", answer: { text: "It was 24 mm." } });
  });
});

test("a Markdown Citation maps literal markup across the cursor to the exact saved passage", async () => {
  await withStore(async store => {
    const quote = "<focus>A &amp; B</focus>";
    const document = "A & B\n\n" + quote;
    const file = await store.createMarkdown("markup.md", document);
    const from = document.indexOf("&amp;");
    const jobs = new ConversationJobs(store, {
      async answer() {
        const text = "Literal markup.";
        return { status: "completed", answer: { text, citations: [], research: { answerMarkdown: text, toolCalls: [],
          localCitations: [{ answerQuote: text, evidence: [{ sourceId: "source-1", quote }] }] } } };
      },
    });
    const { chatId } = await jobs.sendQuestion({ target: { kind: "source", anchor: {
      version: 1, kind: "markdown-text", revision: file.revision, source: { ...file, kind: "markdown" },
      text: { from, to: from, quote: "", prefix: "", suffix: "" },
    } }, question: "What is this?" });
    await jobs.settled();
    const attempt = (await store.readChat(chatId)).turns[0].attempt;
    const saved = await store.readResource(file.resourceId);
    expect(attempt.evidence?.sources).toMatchObject([{ kind: "local", anchor: {
      text: { from: 7, quote: String(saved.content).slice(7), visibleQuote: quote },
    } }]);
  });
});

test("context for a long selection retains the heading and bounds the supplied text", async () => {
  await withStore(async store => {
    const prelude = "# Long study\n\n" + "P".repeat(2200) + "\n";
    const quote = "Q".repeat(12_000);
    const file = await store.createMarkdown("study.md", prelude + quote);
    const research = emptyResearch();
    await retrieve(store, research, file, { version: 1, kind: "markdown-text", source: { ...file, kind: "markdown" }, revision: file.revision,
      text: { from: prelude.length, to: prelude.length + quote.length, quote, prefix: "", suffix: "" } },
    "section", "Explain this", new AbortController().signal, { before: 0, after: 0 });
    const excerpt = research.payload[0];
    expect(excerpt).toMatchObject({ kind: "text", location: { heading: "# Long study" } });
    if (excerpt.kind !== "text") throw new Error("Missing text excerpt");
    expect(excerpt.text).toHaveLength(6000);
    expect(excerpt.focus).toEqual({ from: 1600, to: 6000, unit: "utf16" });
  });
});

test("hosted answers preserve Unicode and math with web and local citations", async () => {
  await withStore(async store => {
    await store.updateResearchSettings(null, { webSearch: "automatic" });
    const file = await store.createMarkdown("mixed.md", "# Prompt\n\nInitial question.\n\n## Result\n\nThe trial yielded 24 mm.");
    let hostedRounds = 0, clarificationCalls = 0;
    const answerText = "🌧️ The trial yielded $24$ mm. Research continues.";
    const website = "https://example.org/paper";
    const provider: ModelProvider = {
      async answer() {
        throw new Error("Hosted research must start with the web tools");
      },
      async answerHosted(request) {
        hostedRounds++;
        expect(request.evidence[0]).toMatchObject({ id: "source-1", text: expect.stringContaining("24 mm.") });
        const start = Array.from(answerText.slice(0, answerText.indexOf("Research"))).length;
        const answer = hostedAnswer({ status: "completed", output: [{ type: "message", role: "assistant", content: [{
          type: "output_text", text: answerText, annotations: [{ type: "url_citation", url: website, start_index: start, end_index: Array.from(answerText).length }],
        }] }] }, "responses");
        return { status: "completed", answer: { ...answer,
          web: { sources: answer.web?.sources ?? [], searches: [{ query: "trial results", status: "completed" }],
            activity: [{ kind: "search", queries: ["trial results"], status: "completed", hits: [] }] }, research: { answerMarkdown: answerText, toolCalls: [], localCitations: [
          { answerQuote: "The trial yielded $24$ mm.", evidence: [{ sourceId: "source-1", quote: "yielded 24 mm" }] },
          { answerQuote: "Research continues.", evidence: [{ sourceId: "invented-source", quote: "Initial question." }] },
        ] } } };
      },
      async clarifyCitations() { clarificationCalls++; return undefined; },
    };
    const jobs = new ConversationJobs(store, provider);
    const { chatId } = await jobs.sendQuestion({ target: { kind: "document", resourceId: file.resourceId }, question: "Initial question." });
    await wait(() => jobs.activeCount === 0);
    const attempt = (await store.readChat(chatId)).turns[0].attempt;
    if (attempt.status !== "completed") throw new Error("Expected mixed answer");
    expect(hostedRounds).toBe(1);
    expect(clarificationCalls).toBe(0);
    expect(attempt.answer.text).toBe(answerText);
    expect(attempt.evidence?.searches).toEqual([{ query: "trial results", status: "completed" }]);
    expect(attempt.evidence?.sources.map(source => source.kind)).toEqual(["web", "local"]);
    expect(attempt.evidence?.citations.map(citation => answerText.slice(citation.claim.from, citation.claim.to))).toEqual([
      "Research continues.", "The trial yielded $24$ mm.",
    ]);
  });
});

test("a hosted Branch can cite its focused Parent message without inheriting the Parent's focused Markdown or citations", async () => {
  await withStore(async (store, root) => {
    await store.updateResearchSettings(null, { webSearch: "automatic" });
    const markdownText = "The baseline group recorded 18 mm. The control group recorded 24 mm.";
    const markdown = await store.createMarkdown("results.md", markdownText);
    await copyFile(fileURLToPath(new URL("../../../" + workspaceLocations.examples["reading-research"].source + "/Returning to a source.pdf", import.meta.url)), join(root, "study.pdf"));
    const pdf = (await store.snapshot()).forest.resources.find(item => item.kind === "pdf")!;
    await store.updateResearchSettings(null, { otherResources: "allow" });
    const parentJobs = new ConversationJobs(store, new MockModel(0));
    const quote = "The baseline group";
    const parent = await parentJobs.sendQuestion({ target: { kind: "source", anchor: {
      version: 1, kind: "markdown-text", source: { kind: "markdown", resourceId: markdown.resourceId, relativePath: markdown.relativePath },
      revision: markdown.revision, text: { from: quote.length, to: quote.length, quote: "", prefix: "", suffix: "" },
    } }, question: "Summarize the control group." });
    await wait(() => parentJobs.activeCount === 0);
    const parentChat = await store.readChat(parent.chatId);
    const parentAttempt = parentChat.turns[0].attempt;
    if (parentAttempt.status !== "completed") throw Error("Missing answer");
    const original = emptyResearch();
    await retrieve(store, original, pdf, undefined, "resource", "", new AbortController().signal, { before: 0, after: 0 });
    parentAttempt.evidence = { ...original.history, citations: [{ claim: { from: 0, to: 12 }, evidenceIds: [original.history.sources[0].id] }] };
    await store.saveChat(parentChat);
    const parentQuote = parentAttempt.answer.text.slice(0, 13);
    const requests: ChatProviderRequest[] = [];
    const provider: ModelProvider = {
      async answer() { return { status: "completed", answer: { text: "Draft", citations: [] } }; },
      async answerHosted(request) {
        requests.push(request);
        const text = "The earlier answer was provisional. The control group recorded 24 mm.";
        return { status: "completed", answer: { text, citations: [], research: { answerMarkdown: text, toolCalls: [], localCitations: [
          { answerQuote: "The control group recorded 24 mm.", evidence: [{ sourceId: "source-1", quote: "The control group recorded 24 mm." }] },
          { answerQuote: "The earlier answer was provisional.", evidence: [{ messageRef: "msg-2", quote: parentQuote }] },
        ] } } };
      },
    };
    const jobs = new ConversationJobs(store, provider);
    const branch = await jobs.sendQuestion({ target: { kind: "branch", anchor: { version: 1, kind: "chat-text", chatId: parent.chatId,
      messageId: parentAttempt.answer.id, revision: parentAttempt.answer.revision,
      text: { from: 0, to: parentQuote.length, quote: parentQuote, prefix: "", suffix: "" } } }, question: "Compare these findings." });
    await wait(() => jobs.activeCount === 0);
    const saved = await (await ForestStore.open(root)).readChat(branch.chatId);
    expect(requests).toHaveLength(1);
    expect(requests[0].messages[1]).toMatchObject({ text: parentAttempt.answer.text, focus: { from: 0, to: 13, unit: "utf16" } });
    expect(requests[0].messages[1].messageRef).toBe("msg-2");
    expect(requests[0].evidence).toEqual([]);
    expect(requests[0].messages.filter(message => message.focus)).toHaveLength(1);
    expect(saved.turns[0].attempt.evidence?.sources).toMatchObject([
      { kind: "chat", anchor: { chatId: parent.chatId, messageId: parentAttempt.answer.id } },
    ]);
  });
});
