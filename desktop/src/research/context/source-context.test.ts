import { test, expect } from "bun:test";
import { mkdir, mkdtemp, writeFile, rm, copyFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { ForestJobs } from "../conversation/forest-jobs";
import { MockProvider } from "../../providers/mock-provider";
import { ForestStore } from "../../store/forest-store";
import { emptyResearch, retrieve } from "./source-context";
import { validatedCitations } from "./citations";
import type { ChatProviderRequest, ModelProvider } from "../../shared/provider-contracts";
import { hostedAnswer } from "../../providers/deepseek-web";
import { parseForestRelativePath } from "../../shared/forest-contracts";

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

test("only the source file is read even when a legacy request names another file", async () => {
  await withStore(async (store, root) => {
    await writeFile(join(root, "source.md"), "Source material.");
    await writeFile(join(root, "other.md"), "Unrelated material.");
    const files = (await store.snapshot()).forest.resources;
    const source = files.find(file => file.relativePath === "source.md")!;
    const other = files.find(file => file.relativePath === "other.md")!;
    const reads: string[] = [];
    const read = store.readResource.bind(store);
    store.readResource = async id => { reads.push(id); return read(id); };
    const jobs = new ForestJobs(store, new MockProvider(0));
    const receipt = await jobs.ask(source.resourceId, "Summarize.", undefined, {
      maximumSourceContext: "paragraph", resourceIds: [other.resourceId], requestWebSearch: false,
    });
    await wait(() => jobs.activeCount === 0);
    expect(reads).toEqual([source.resourceId]);
    expect(jobs.pendingPrompts).toEqual([]);
    await store.updateResearchSettings(null, { exclusions: { resourceIds: [source.resourceId], directories: [] } });
    await jobs.ask(null, "Continue.", receipt.chatId);
    await wait(() => jobs.activeCount === 0);
    expect(reads).toEqual([source.resourceId]);
  });
});

test("hosted web searches, opened pages and cited sources persist without an approval prompt", async () => {
  await withStore(async store => {
    const provider = new MockProvider(0);
    const url = "https://example.org/article";
    const jobs = new ForestJobs(store, { answer: provider.answer.bind(provider), propose: provider.propose.bind(provider),
      async answerHosted() { return { status: "completed", answer: hostedAnswer({ choices: [{ finish_reason: "stop", message: {
        content: "🌿 Example result.", annotations: [{ type: "url_citation", url_citation: { url, start_index: 2, end_index: 16 } }],
        server_tool_calls: [{ calls: [
          { action: { type: "search", queries: ["public research"] }, status: "completed", sources: [{ url: "https://example.org/hit" }] },
          { action: { type: "read_link", url }, status: "completed", page: { url, title: "Opened article" } },
        ] }],
      } }] }, "chat/completions") }; },
    });
    const receipt = await jobs.ask(null, "Find public research.");
    await wait(() => jobs.activeCount === 0);
    expect(jobs.pendingPrompts).toEqual([]);
    const chat = await store.readChat(receipt.chatId);
    expect(chat.turns[0].attempt.evidence?.searches).toEqual([{ query: "public research", status: "completed" }]);
    expect(chat.turns[0].attempt.evidence?.citations[0].evidenceIds).toEqual(["web-1"]);
    expect(chat.turns[0].attempt.evidence?.citations[0].claim).toEqual({ from: 3, to: 17 });
    expect(chat.turns[0].attempt.evidence?.webActivity?.map(item => item.kind)).toEqual(["search", "open"]);
    expect(chat.turns[0].attempt.evidence?.sources).toEqual([{ id: "web-1", kind: "web", url, title: "Opened article", excerpt: "" }]);
  });
});

test("the reading guide preserves line boundaries for evidence and raw offsets for citations", async () => {
  await withStore(async (store, root) => {
    await copyFile(fileURLToPath(new URL("../../../assets/Returning to a source.pdf", import.meta.url)), join(root,"guide.pdf"));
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
    await copyFile(fileURLToPath(new URL("../../../fixtures/windows/forest/papers/mixed-scan.pdf", import.meta.url)), join(root,"paper.pdf"));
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
    expect(result.payload[0]).toMatchObject({ location: { kind: "pdf", page: 1 }, text: expect.stringMatching(/^<focus>[^<]+<\/focus>/) });
    expect(result.history.sources.length).toBeGreaterThan(0);
    expect(result.history.sources[0]).toMatchObject({ kind: "local", anchor: { kind: "pdf-text", pageIndex: 0, revision: file.revision } });
    expect(result.history.skipped.some(line => line.includes("no text layer"))).toBe(true);
    expect(validatedCitations("abc", [
      { claim: { from: 0, to: 3 }, evidenceIds: ["missing"] },
      { claim: { from: 0, to: 4 }, evidenceIds: ["source-1"] },
    ], result.history)).toEqual([]);
  });
});

test("anchored Markdown sends a section and expands the original revision by line", async () => {
  await withStore(async store => {
    const document = "# Study\n\nInitial claim.\n\nA second paragraph already in scope.\n\n## Results\n\nMeasured rainfall was 24 mm.";
    const file = await store.createMarkdown("rain.md", document);
    const quote = "Initial claim.";
    const from = document.indexOf(quote);
    const anchor = { version: 1 as const, kind: "markdown-text" as const, revision: file.revision,
      source: { resourceId: file.resourceId, relativePath: file.relativePath, kind: "markdown" as const },
      text: { from, to: from + quote.length, quote, prefix: "", suffix: "" } };
    const requests: ChatProviderRequest[] = [];
    const provider: ModelProvider = { propose: new MockProvider(0).propose, async answer(request) {
      requests.push(structuredClone(request));
      if (requests.length === 1) return { status: "completed", answer: { text: "", citations: [], research: {
        answerMarkdown: "", localCitations: [], toolCalls: [
          { name: "expand_source_context", sourceId: "source-1", range: { unit: "line", from: 1, to: 9 } },
          { name: "expand_source_context", sourceId: "source-1", range: { unit: "page", from: 1, to: 1 } },
          { name: "expand_source_context", sourceId: "source-1", range: { unit: "line", from: 10, to: 12 } },
          { name: "expand_source_context", sourceId: "other-file", range: { unit: "line", from: 1, to: 1 } },
        ],
      } } };
      const text = request.evidence.some(item => item.kind === "text" && item.text.includes("24 mm")) ? "It was 24 mm." : "Unavailable.";
      return { status: "completed", answer: { text, citations: [] } };
    } };
    const jobs = new ForestJobs(store, provider);
    const receipt = await jobs.ask({ kind: "source", anchor }, "How much rainfall was measured?");
    await wait(() => jobs.activeCount === 0);
    expect(requests[0].evidence).toEqual([{ id: "source-1", kind: "text", location: { kind: "markdown", lines: [1, 6] },
      text: expect.stringContaining("<focus>Initial claim.</focus>\n\nA second paragraph") }]);
    expect(requests[1].evidence).toEqual([requests[0].evidence[0], { id: "source-2", kind: "text",
      location: { kind: "markdown", lines: [6, 9] }, text: "\n## Results\n\nMeasured rainfall was 24 mm." }]);
    expect(requests[1].contextStatus).toHaveLength(3);
    const chat = await store.readChat(receipt.chatId);
    expect(chat.parent).toEqual({ kind: "source", anchor });
    expect(chat.turns[0].attempt).toMatchObject({ status: "completed", answer: { text: "It was 24 mm." } });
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
    expect(excerpt.text.replace(/<\/?focus>/g, "")).toHaveLength(6000);
    expect(excerpt.text).toEndWith("Q</focus>");
  });
});

test("the hosted answer preserves Unicode and math with its web citation and the expanded local citation", async () => {
  await withStore(async store => {
    const file = await store.createMarkdown("mixed.md", "# Prompt\n\nInitial question.\n\n## Result\n\nThe trial yielded 24 mm.");
    let planning = 0;
    const answerText = "🌧️ The trial yielded $24$ mm. Research continues.";
    const website = "https://example.org/paper";
    const provider: ModelProvider = {
      propose: new MockProvider(0).propose,
      async answer() {
        planning++;
        if (planning === 1) return { status: "completed", answer: { text: "", citations: [], research: { answerMarkdown: "", localCitations: [], toolCalls: [
          { name: "expand_source_context", sourceId: "source-1", range: { unit: "line", from: 5, to: 7 } },
        ] } } };
        return { status: "completed", answer: { text: "Draft answer.", citations: [] } };
      },
      async answerHosted(request) {
        expect(request.evidence[1]).toMatchObject({ id: "source-2", text: expect.stringContaining("24 mm.") });
        const start = Array.from(answerText.slice(0, answerText.indexOf("Research"))).length;
        return { status: "completed", answer: hostedAnswer({ status: "completed", output: [{ type: "message", role: "assistant", content: [{
          type: "output_text", text: answerText, annotations: [{ type: "url_citation", url: website, start_index: start, end_index: Array.from(answerText).length }],
        }] }] }, "responses") };
      },
      async citeAnswer(request, answer) {
        expect(answer).toBe(answerText);
        expect(request.evidence.map(item => item.id)).toEqual(["source-1", "source-2"]);
        return [
          { answerQuote: "The trial yielded $24$ mm.", evidence: [{ sourceId: "source-2", quote: "yielded 24 mm" }] },
          { answerQuote: "Draft answer.", evidence: [{ sourceId: "source-1", quote: "Initial question." }] },
        ];
      },
    };
    const jobs = new ForestJobs(store, provider);
    const { chatId } = await jobs.ask(file.resourceId, "Initial question.");
    await wait(() => jobs.activeCount === 0);
    const attempt = (await store.readChat(chatId)).turns[0].attempt;
    if (attempt.status !== "completed") throw new Error("Expected mixed answer");
    expect(attempt.answer.text).toBe(answerText);
    expect(attempt.evidence?.sources.map(source => source.kind)).toEqual(["web", "local"]);
    expect(attempt.evidence?.citations.map(citation => answerText.slice(citation.claim.from, citation.claim.to))).toEqual([
      "Research continues.", "The trial yielded $24$ mm.",
    ]);
  });
});

test("forest search asks before reading other files and keeps excluded documents out of the evidence", async () => {
  await withStore(async (store, root) => {
    await mkdir(join(root, "private"));
    await store.createMarkdown("private/excluded.md", "Rainfall recorded in a restricted file.");
    const publicFile = await store.createMarkdown("results.md", "The recorded rainfall was 24 mm.");
    await store.updateResearchSettings(null, { exclusions: { directories: [parseForestRelativePath("private")], resourceIds: [] } });
    const reads: string[] = [];
    const readResource = store.readResource.bind(store);
    store.readResource = id => { reads.push(id); return readResource(id); };
    const jobs = new ForestJobs(store, { propose: new MockProvider(0).propose, async answer(request) {
      if (request.evidence.length === 0 && !request.contextStatus?.length) return { status: "completed", answer: {
        text: "", citations: [], research: { answerMarkdown: "", localCitations: [], toolCalls: [{ name: "search_forest", query: "recorded rainfall" }] },
      } };
      const text = request.evidence.length ? "The rainfall was 24 mm." : "The search was unavailable.";
      return { status: "completed", answer: { text, citations: [], research: { answerMarkdown: text, toolCalls: [], localCitations: request.evidence.length ? [
        { answerQuote: text, evidence: [{ sourceId: "source-1", quote: "recorded rainfall was 24 mm" }] },
      ] : [] } } };
    } });
    const { chatId } = await jobs.ask(null, "Search the forest for rainfall.");
    await wait(() => jobs.pendingPrompts.length === 1);
    expect(reads).toEqual([]);
    expect(jobs.pendingPrompts[0].request).toMatchObject({ kind: "resources", paths: ["results.md"] });
    jobs.decide(jobs.pendingPrompts[0].id, { kind: "once" });
    await wait(() => jobs.activeCount === 0);
    expect([...new Set(reads)]).toEqual([publicFile.resourceId]);
    expect((await store.readChat(chatId)).turns[0].attempt.evidence?.sources[0]).toMatchObject({ kind: "local", anchor: { source: { resourceId: publicFile.resourceId } } });
    await store.updateResearchSettings(null, { otherResources: "deny" });
    reads.length = 0;
    await jobs.ask(null, "Search again.");
    await wait(() => jobs.activeCount === 0);
    expect(reads).toEqual([]);
    expect(jobs.pendingPrompts).toEqual([]);
  });
});

test("a hosted branch can cite its Markdown root, a wrapped PDF quote, and an ancestor message", async () => {
  await withStore(async (store, root) => {
    const markdown = await store.createMarkdown("results.md", "The control group recorded 24 mm.");
    await copyFile(fileURLToPath(new URL("../../../assets/Returning to a source.pdf", import.meta.url)), join(root, "study.pdf"));
    const pdf = (await store.snapshot()).forest.resources.find(item => item.kind === "pdf")!;
    await store.updateResearchSettings(null, { otherResources: "allow" });
    const parentJobs = new ForestJobs(store, new MockProvider(0));
    const parent = await parentJobs.ask(markdown.resourceId, "Summarize the control group.");
    await wait(() => parentJobs.activeCount === 0);
    const parentChat = await store.readChat(parent.chatId);
    const parentAttempt = parentChat.turns[0].attempt;
    if (parentAttempt.status !== "completed") throw Error("Missing answer");
    const original = emptyResearch();
    await retrieve(store, original, pdf, undefined, "resource", "", new AbortController().signal, { before: 0, after: 0 });
    parentAttempt.evidence = { ...original.history, citations: [{ claim: { from: 0, to: 12 }, evidenceIds: [original.history.sources[0].id] }] };
    await store.saveChat(parentChat);
    const parentQuote = parentAttempt.answer.text.slice(0, 13);
    const provider: ModelProvider = {
      propose: new MockProvider(0).propose,
      async answer() { return { status: "completed", answer: { text: "Draft", citations: [] } }; },
      async answerHosted(request) {
        expect(request.messages[1]).toMatchObject({ role: "assistant", messageRef: "msg-2", text: expect.stringContaining(`<focus>${parentQuote}</focus>`) });
        expect(request.evidence).toHaveLength(2);
        return { status: "completed", answer: { text: "The control recorded $24$ mm. The guide discusses rain. The earlier answer was provisional.", citations: [] } };
      },
      async citeAnswer() { return [
        { answerQuote: "The control recorded $24$ mm.", evidence: [{ sourceId: "source-1", quote: "control group recorded 24 mm" }] },
        { answerQuote: "The guide discusses rain.", evidence: [{ sourceId: "source-2", quote: "before rain" }] },
        { answerQuote: "The earlier answer was provisional.", evidence: [{ messageRef: "msg-2", quote: parentQuote }] },
      ]; },
    };
    const jobs = new ForestJobs(store, provider);
    const branch = await jobs.ask({ kind: "branch", anchor: { version: 1, kind: "chat-text", chatId: parent.chatId,
      messageId: parentAttempt.answer.id, revision: parentAttempt.answer.revision,
      text: { from: 0, to: parentQuote.length, quote: parentQuote, prefix: "", suffix: "" } } }, "Compare these findings.");
    await wait(() => jobs.activeCount === 0);
    const saved = await (await ForestStore.open(root)).readChat(branch.chatId);
    expect(saved.turns[0].attempt.evidence?.sources).toMatchObject([
      { kind: "local", anchor: { kind: "markdown-text" } }, { kind: "local", anchor: { kind: "pdf-text", text: { quote: "beforerain" } } },
      { kind: "chat", anchor: { chatId: parent.chatId, messageId: parentAttempt.answer.id } },
    ]);
  });
});
