import { test, expect } from "bun:test";
import { mkdtemp, writeFile, rm, copyFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { ForestJobs } from "../conversation/forest-jobs";
import { MockProvider } from "../../providers/mock-provider";
import { ForestStore } from "../../store/forest-store";
import { emptyResearch, retrieve } from "./source-context";
import { validatedCitations } from "./citations";
import type { ChatProviderRequest, ModelProvider } from "../../shared/provider-contracts";
import { hostedAnswer } from "../../providers/deepseek-web";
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

test("a conversation reads its Markdown parent without bringing in the PDF above it", async () => {
  await withStore(async (store, root) => {
    await copyFile(fileURLToPath(new URL("../../../assets/Returning to a source.pdf", import.meta.url)), join(root, "parent.pdf"));
    const pdf = (await store.snapshot()).forest.resources.find(file => file.kind === "pdf")!;
    const markdownId = parseUuid("10000000-0000-4000-8000-000000000001");
    const quote = "Source material.";
    await store.saveNote({ version: 1, id: markdownId, title: "Observations", body: quote,
      parent: { kind: "pdf", id: pdf.resourceId } });
    const { resource: markdown } = await store.readResource(markdownId);
    const reads: string[] = [];
    const read = store.readResource.bind(store);
    store.readResource = async id => { reads.push(id); return read(id); };
    const jobs = new ForestJobs(store, new MockProvider(0));
    const anchor = { version: 1, kind: "markdown-text", source: { ...markdown, kind: "markdown" }, revision: markdown.revision,
      text: { from: 0, to: quote.length, quote, prefix: "", suffix: "" } } as const;
    const receipt = await jobs.ask({ kind: "source", anchor }, "Summarize.", undefined, {
      maximumSourceContext: "paragraph", resourceIds: [pdf.resourceId], requestWebSearch: false,
    });
    await wait(() => jobs.activeCount === 0);
    expect(reads).toEqual([markdownId, markdownId]); // Anchor validation and context retrieval.
    const { attempt } = (await store.readChat(receipt.chatId)).turns[0];
    expect(attempt.requests?.[0].body.evidence).toMatchObject([{ text: `<focus>${quote}</focus>` }]);
    await store.updateResearchSettings(null, { exclusions: { resourceIds: [markdownId], directories: [] } });
    await jobs.ask(null, "Continue.", receipt.chatId);
    await wait(() => jobs.activeCount === 0);
    expect(reads).toEqual([markdownId, markdownId]);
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
    const jobs = new ForestJobs(reopened, { answer: answer(false), answerHosted: answer(true), propose: new MockProvider(0).propose });
    await jobs.ask(markdown.resourceId, "Summarize the document.");
    await wait(() => jobs.activeCount === 0);
    await jobs.ask(null, "Start a conversation.");
    await wait(() => jobs.activeCount === 0);
    expect(received[0]).toMatchObject({ hosted: true, research: { kind: "markdown" } });
    expect(received[0].research?.tools).not.toContain("web_search");
    expect(received[0].research?.tools).not.toContain("create_markdown_file");
    expect(received[1]).toMatchObject({ hosted: true, research: { kind: "chat" } });
    expect(received[1].research?.tools).not.toContain("web_search");
    expect(received[1].research?.tools).toContain("create_markdown_file");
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

test("image-only PDF pages are sent in the Anchor Context window, with focus only for a region Anchor", async () => {
  await withStore(async (store, root) => {
    await copyFile(fileURLToPath(new URL("../../../fixtures/windows/forest/papers/mixed-scan.pdf", import.meta.url)), join(root, "paper.pdf"));
    const file = (await store.snapshot()).forest.resources[0];
    const treeId = parseUuid("20000000-0000-4000-8000-000000000001");
    await store.saveTree({ version: 1, id: treeId, root: file, title: "My library title",
      overrides: { sourceContext: { kind: "pdf", from: 1, to: 1 } } });
    const reopened = await ForestStore.open(root);
    const requests: ChatProviderRequest[] = [];
    const jobs = new ForestJobs(reopened, {
      propose: new MockProvider(0).propose,
      async answer(request) {
        requests.push(request);
        return { status: "completed", answer: { text: "Read the PDF.", citations: [] } };
      },
    });
    await jobs.ask(file.resourceId, "Read the whole PDF.");
    await wait(() => jobs.activeCount === 0);
    expect(requests[0].research?.source).toEqual({ kind: "pdf", mode: "all-pages" });
    expect(requests[0].evidence[0]).toMatchObject({ location: { kind: "pdf", page: 1 } });
    const scan = requests[0].evidence[1];
    if (scan?.kind !== "image") throw new Error("Expected the second page as image evidence.");
    expect(scan).toMatchObject({ page: 2, focus: false });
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
    await jobs.ask({ kind: "source", anchor: { ...first.anchor,
      text: { from: 0, to: quote.length, quote, prefix: "", suffix: "" } } }, "Read the following page.");
    await wait(() => jobs.activeCount === 0);
    expect(requests[1].evidence[0]).toMatchObject({ kind: "text", text: expect.stringContaining(`<focus>${quote}</focus>`) });
    expect(requests[1].evidence[1]).toEqual(scan);

    const region = { version: 1, kind: "pdf-region", source: first.anchor.source, revision: file.revision, pageIndex: 1,
      region: { x: 0.1, y: 0.15, width: 0.7, height: 0.4 }, screenshotId: parseUuid(crypto.randomUUID()) } as const;
    await jobs.ask({ kind: "source", anchor: region }, "Read the selected part of the scanned page.");
    await wait(() => jobs.activeCount === 0);
    expect(requests[2].evidence).toHaveLength(1);
    const focusedPage = requests[2].evidence[0];
    if (focusedPage?.kind !== "image") throw new Error("Expected a focused page image.");
    expect(focusedPage.page).toEqual(2);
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
});

test("PDF requests use saved offsets after reopening, allow a same-Turn override, and preserve the focus", async () => {
  await withStore(async (store, root) => {
    const pageCount = 26;
    const focus = "Focus near the end of the page.";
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
    const jobs = new ForestJobs(reopened, {
      propose: new MockProvider(0).propose,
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
    const branch = await jobs.ask({ kind: "source", anchor: { ...source.anchor,
      text: { from, to: from + focus.length, quote: focus, prefix: "", suffix: "" } } }, "Consider the highlighted sentence.");
    await wait(() => jobs.activeCount === 0);
    const saved = await reopened.readChat(branch.chatId);
    expect(saved.turns).toHaveLength(1);
    expect(saved.turns[0].attempt).toMatchObject({ id: branch.attemptId, status: "completed" });
    expect(requests[1].messages).toEqual(requests[0].messages);
    await jobs.ask(null, "Continue from the saved page window.", branch.chatId);
    await wait(() => jobs.activeCount === 0);
    const pagesIn = (request: ChatProviderRequest) =>
      request.evidence.map(item => item.kind === "text" && item.location?.kind === "pdf" ? item.location.page : undefined);
    expect(requests[0].research?.tools).toContain("request_anchor_context");
    expect(pagesIn(requests[0])).toEqual([24, 25, 26]);
    expect(pagesIn(requests[1])).toEqual(Array.from({ length: 17 }, (_, index) => index + 10));
    expect(pagesIn(requests[2])).toEqual([24, 25, 26]);
    for (const request of requests) {
      expect(request.evidence.at(-1)).toMatchObject({ text: expect.stringContaining(`<focus>${focus}</focus>`) });
    }
    await reopened.updatePdfSourceContext(file.resourceId, { kind: "pdf", mode: "all-pages" }, file.revision);
    const whole = new ForestJobs(await ForestStore.open(root), {
      propose: new MockProvider(0).propose,
      async answer(request) {
        requests.push(request);
        return { status: "completed", answer: { text: "Read the whole PDF.", citations: [] } };
      },
    });
    await whole.ask(null, "Use the saved whole-PDF setting.", branch.chatId);
    await wait(() => whole.activeCount === 0);
    expect(pagesIn(requests[3])).toEqual(Array.from({ length: pageCount }, (_, index) => index + 1));
    await whole.ask(null, "A separate Conversation.");
    await wait(() => whole.activeCount === 0);
    expect(requests[4].research?.tools).not.toContain("request_anchor_context");
  });
});

test("anchored Markdown sends the focused section and whole file and reports supplied ranges", async () => {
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
      text: expect.stringContaining("<focus>Initial claim.</focus>\n\nA second paragraph") }, { id: "source-2", kind: "text",
      location: { kind: "markdown", lines: [1, 9] }, text: document.replace(quote, `<focus>${quote}</focus>`) }]);
    expect(requests[1].evidence).toEqual(requests[0].evidence);
    expect(requests[1].contextStatus).toContain("source-1 line 1–9 (already supplied or empty)");
    expect(requests[1].contextStatus).toHaveLength(4);
    const chat = await store.readChat(receipt.chatId);
    expect(chat.reference).toEqual({ parent: { kind: "markdown", id: file.resourceId }, anchor });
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

test("the hosted follow-up preserves Unicode and math with web and local citations", async () => {
  await withStore(async store => {
    const file = await store.createMarkdown("mixed.md", "# Prompt\n\nInitial question.\n\n## Result\n\nThe trial yielded 24 mm.");
    let hostedRounds = 0, clarificationCalls = 0;
    const answerText = "🌧️ The trial yielded $24$ mm. Research continues.";
    const website = "https://example.org/paper";
    const provider: ModelProvider = {
      propose: new MockProvider(0).propose,
      async answer() {
        throw new Error("Hosted research must start with the web tools");
      },
      async answerHosted(request) {
        hostedRounds++;
        if (hostedRounds === 1) {
          expect(request.evidence.map(item => item.id)).toEqual(["source-1"]);
          return { status: "completed", answer: { text: "", citations: [], research: { answerMarkdown: "", localCitations: [], toolCalls: [
            { name: "expand_source_context", sourceId: "source-1", range: { unit: "line", from: 5, to: 7 } },
          ] }, web: { sources: [], searches: [{ query: "trial results", status: "completed" }],
            activity: [{ kind: "search", queries: ["trial results"], status: "completed", hits: [] }] } } };
        }
        expect(request.evidence[0]).toMatchObject({ id: "source-1", text: expect.stringContaining("24 mm.") });
        const start = Array.from(answerText.slice(0, answerText.indexOf("Research"))).length;
        const answer = hostedAnswer({ status: "completed", output: [{ type: "message", role: "assistant", content: [{
          type: "output_text", text: answerText, annotations: [{ type: "url_citation", url: website, start_index: start, end_index: Array.from(answerText).length }],
        }] }] }, "responses");
        return { status: "completed", answer: { ...answer, research: { answerMarkdown: answerText, toolCalls: [], localCitations: [
          { answerQuote: "The trial yielded $24$ mm.", evidence: [{ sourceId: "source-1", quote: "yielded 24 mm" }] },
          { answerQuote: "Research continues.", evidence: [{ sourceId: "invented-source", quote: "Initial question." }] },
        ] } } };
      },
      async clarifyCitations() { clarificationCalls++; return undefined; },
    };
    const jobs = new ForestJobs(store, provider);
    const { chatId } = await jobs.ask(file.resourceId, "Initial question.");
    await wait(() => jobs.activeCount === 0);
    const attempt = (await store.readChat(chatId)).turns[0].attempt;
    if (attempt.status !== "completed") throw new Error("Expected mixed answer");
    expect(hostedRounds).toBe(2);
    expect(clarificationCalls).toBe(0);
    expect(attempt.answer.text).toBe(answerText);
    expect(attempt.evidence?.searches).toEqual([{ query: "trial results", status: "completed" }]);
    expect(attempt.evidence?.sources.map(source => source.kind)).toEqual(["web", "local"]);
    expect(attempt.evidence?.citations.map(citation => answerText.slice(citation.claim.from, citation.claim.to))).toEqual([
      "Research continues.", "The trial yielded $24$ mm.",
    ]);
  });
});

test("a hosted branch can cite its parent message without reopening the documents it cited", async () => {
  await withStore(async (store, root) => {
    const markdownText = "The baseline group recorded 18 mm. The control group recorded 24 mm.";
    const markdown = await store.createMarkdown("results.md", markdownText);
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
    const requests: ChatProviderRequest[] = [];
    const provider: ModelProvider = {
      propose: new MockProvider(0).propose,
      async answer() { return { status: "completed", answer: { text: "Draft", citations: [] } }; },
      async answerHosted(request) {
        requests.push(request);
        const text = "The earlier answer was provisional. The guide discusses rain.";
        return { status: "completed", answer: { text, citations: [], research: { answerMarkdown: text, toolCalls: [], localCitations: [
          { answerQuote: "The guide discusses rain.", evidence: [{ sourceId: "source-1", quote: "before rain" }] },
          { answerQuote: "The earlier answer was provisional.", evidence: [{ messageRef: "msg-2", quote: parentQuote }] },
        ] } } };
      },
    };
    const jobs = new ForestJobs(store, provider);
    const branch = await jobs.ask({ kind: "branch", anchor: { version: 1, kind: "chat-text", chatId: parent.chatId,
      messageId: parentAttempt.answer.id, revision: parentAttempt.answer.revision,
      text: { from: 0, to: parentQuote.length, quote: parentQuote, prefix: "", suffix: "" } } }, "Compare these findings.");
    await wait(() => jobs.activeCount === 0);
    const saved = await (await ForestStore.open(root)).readChat(branch.chatId);
    expect(requests).toHaveLength(1);
    expect(requests[0].messages[1]).toMatchObject({ role: "assistant", messageRef: "msg-2", text: expect.stringContaining(`<focus>${parentQuote}</focus>`) });
    expect(requests[0].evidence).toEqual([]);
    expect(saved.turns[0].attempt.evidence?.sources).toMatchObject([
      { kind: "chat", anchor: { chatId: parent.chatId, messageId: parentAttempt.answer.id } },
    ]);
  });
});
