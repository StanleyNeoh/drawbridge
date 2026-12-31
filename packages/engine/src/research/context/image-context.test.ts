import { expect, test } from "bun:test";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { parseUuid, type ImageRegionAnchorV1 } from "../../shared/forest-contracts";
import type { ChatProviderRequest } from "../../shared/provider-contracts";
import { ForestStore } from "../../store/forest-store";
import { ConversationJobs } from "../../jobs/conversation-attempts";
import { prepareWritingContext } from "../writing/suggestions";
import { parseHostedResearchResponse, parseResearchResponse } from "../prompts/research-reply";

async function withImage(run: (store: ForestStore, root: string, png: Buffer) => Promise<void>) {
  const root = await mkdtemp(join(tmpdir(), "drawbridge-image-conversation-"));
  try {
    const canvas = createCanvas(120, 80);
    const context = canvas.getContext("2d");
    context.fillStyle = "#123456";
    context.fillRect(0, 0, 120, 80);
    context.fillStyle = "#fedcba";
    context.fillRect(30, 20, 60, 40);
    const png = canvas.toBuffer("image/png");
    await writeFile(join(root, "diagram.png"), png);
    const store = await ForestStore.open(root);
    await store.explorerSnapshot();
    await run(store, root, png);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

async function waitForAnswer(jobs: ConversationJobs) {
  const deadline = Date.now() + 4500;
  while (jobs.activeCount && Date.now() < deadline) await Bun.sleep(5);
  expect(jobs.activeCount).toBe(0);
}

async function imagePixels(bytes: Uint8Array) {
  const image = await loadImage(Buffer.from(bytes));
  const canvas = createCanvas(image.width, image.height);
  const context = canvas.getContext("2d");
  context.drawImage(image, 0, 0);
  return {
    size: [image.width, image.height],
    pixel: (x: number, y: number) => Array.from(context.getImageData(x, y, 1, 1).data),
  };
}

test("Image Conversations receive the entire Image with a red boundary only when anchored", async () => {
  await withImage(async (store, root, png) => {
    const diagram = (await store.readManifest()).resources.find(file => file.relativePath === "diagram.png")!;
    const requests: ChatProviderRequest[] = [];
    const jobs = new ConversationJobs(store, {
      async answer(request) {
        requests.push(request);
        const text = "The diagram has two colors.";
        return { status: "completed", answer: { text, citations: [], research: { answerMarkdown: text, toolCalls: [],
          localCitations: [{ answerQuote: text, evidence: [{ sourceId: request.evidence[0].id, quote: null }] }] } } };
      },
    });

    const unanchored = await jobs.sendQuestion({ target: { kind: "document", resourceId: diagram.resourceId }, question: "Describe the entire diagram." });
    await waitForAnswer(jobs);
    const anchor: ImageRegionAnchorV1 = {
      version: 1, kind: "image-region",
      source: { kind: "image", resourceId: diagram.resourceId, relativePath: diagram.relativePath },
      revision: diagram.revision, screenshotId: parseUuid(randomUUID()),
      region: { x: 0.25, y: 0.25, width: 0.5, height: 0.5 },
    };
    const crop = createCanvas(60, 40);
    await store.saveScreenshot(anchor.screenshotId, crop.toBuffer("image/png"), anchor);
    const anchored = await jobs.sendQuestion({ target: { kind: "source", anchor }, question: "Describe the outlined area." });
    await waitForAnswer(jobs);

    expect((await store.readChat(unanchored.chatId)).turns[0].attempt).toMatchObject({
      status: "completed", answer: { text: "The diagram has two colors." }, evidence: { citations: [] },
    });
    const evidence = (await store.readChat(anchored.chatId)).turns[0].attempt.evidence;
    expect(evidence?.sources).toMatchObject([{ kind: "local", anchor }]);
    expect(evidence?.citations).toMatchObject([{ evidenceIds: [evidence?.sources[0].id] }]);
    const whole = requests[0].evidence[0];
    const marked = requests[1].evidence[0];
    expect(whole).toMatchObject({ kind: "image", focus: false });
    expect(marked).toMatchObject({ kind: "image", focus: true });
    const draft = await store.createMarkdownBranch({ parent: { kind: "image", id: diagram.resourceId },
      anchor, title: "Description", body: "Draft" });
    if (draft.status !== "saved") throw new Error("Expected a Markdown Branch from the Image");
    await store.updateResearchSettings(null, { markdownSuggestion: { mode: "full", before: 800, after: 800, includeParent: true } });
    const suggestion = await prepareWritingContext(store, draft.id, "Draft", "", new AbortController().signal);
    expect(suggestion.parent?.evidence).toEqual(requests[1].evidence);
    if (whole?.kind !== "image" || marked?.kind !== "image") throw new Error("Missing Image context");
    const unmarked = await imagePixels(whole.bytes);
    const focused = await imagePixels(marked.bytes);
    expect(unmarked.size).toEqual([120, 80]);
    expect(focused.size).toEqual([120, 80]);
    expect(unmarked.pixel(30, 40)).toEqual([254, 220, 186, 255]);
    expect(focused.pixel(30, 40)).toEqual([255, 0, 0, 255]);
    expect(focused.pixel(10, 10)).toEqual([18, 52, 86, 255]);
    expect(focused.pixel(60, 40)).toEqual([254, 220, 186, 255]);
    expect(await readFile(join(root, "diagram.png"))).toEqual(Buffer.from(png));
  });
}, 20_000);

test("OCR from an Image Conversation saves a Markdown branch of the Image and preserves its region after reopening", async () => {
  await withImage(async (store, root) => {
    const diagram = (await store.readManifest()).resources.find(file => file.relativePath === "diagram.png")!;
    await store.updateResearchSettings(null, { webSearch: "automatic" });
    const region = { x: 0.25, y: 0.25, width: 0.5, height: 0.5 };
    const anchor: ImageRegionAnchorV1 = {
      version: 1, kind: "image-region",
      source: { kind: "image", resourceId: diagram.resourceId, relativePath: diagram.relativePath },
      revision: diagram.revision, screenshotId: parseUuid(randomUUID()), region,
    };
    await store.saveScreenshot(anchor.screenshotId, createCanvas(60, 40).toBuffer("image/png"), anchor);
    const ocrInputs: Awaited<ReturnType<typeof imagePixels>>[] = [];
    const recognize = async (png: Uint8Array) => {
      const input = await imagePixels(png);
      ocrInputs.push(input);
      return input.size[0] === 120 ? "## Whole Image\n\nAll recognized text." : "## Region\n\nRecognized text from the selection.";
    };
    const wholeJobs = new ConversationJobs(store, {
      async answer(request) {
        const research = parseResearchResponse(JSON.stringify({ answerMarkdown: "", localCitations: [],
          toolCalls: [{ name: "ocr_to_markdown", region: null }] }), new Set(), request.research?.tools);
        return { status: "completed", answer: { text: research.answerMarkdown, citations: [], research } };
      },
    }, recognize);
    const whole = await wholeJobs.sendQuestion({ target: { kind: "document", resourceId: diagram.resourceId }, question: "Save OCR of the entire Image." },
      undefined, { confirmPublication: async proposal => proposal.action === "ocr" && proposal.content.includes("All recognized text.") });
    await waitForAnswer(wholeJobs);

    const partialJobs = new ConversationJobs(store, {
      async answer() { throw new Error("Expected the hosted reply"); },
      async answerHosted(request) {
        const research = parseHostedResearchResponse('Saved the selected text.\n<drawbridge>{"localCitations":[],"toolCalls":[{"name":"ocr_to_markdown","region":"anchor"}]}</drawbridge>',
          new Set(), request.research?.tools);
        return { status: "completed", answer: { text: research.answerMarkdown, citations: [], research } };
      },
    }, recognize);
    const partial = await partialJobs.sendQuestion({ target: { kind: "source", anchor }, question: "Save OCR of this selection." },
      undefined, { confirmPublication: async proposal => proposal.action === "ocr" && proposal.content.includes("Recognized text from the selection.") });
    await waitForAnswer(partialJobs);

    expect(ocrInputs.map(input => input.size)).toEqual([[120, 80], [60, 40]]);
    expect(ocrInputs[1].pixel(0, 0)).toEqual([254, 220, 186, 255]);

    const reopened = await ForestStore.open(root);
    const forest = await reopened.explorerSnapshot();
    for (const [receipt, body, expectedRegion] of [
      [whole, "## Whole Image\n\nAll recognized text.", undefined],
      [partial, "## Region\n\nRecognized text from the selection.", region],
    ] as const) {
      const attempt = (await reopened.readChat(receipt.chatId)).turns[0].attempt;
      if (attempt.status !== "completed" || !attempt.markdownFile) throw new Error("OCR Markdown was not saved");
      expect(forest.links[diagram.resourceId]).toContainEqual(expect.objectContaining({ id: attempt.markdownFile.resourceId }));
      const saved = await reopened.readResource(attempt.markdownFile.resourceId);
      if (saved.resource.kind !== "markdown") throw new Error("OCR output was not a Markdown Document");
      expect(saved.content).toBe(body);
      expect(saved.resource.parent).toEqual({ kind: "image", id: diagram.resourceId });
      if (expectedRegion) {
        expect(saved.resource.anchor).toMatchObject({ kind: "image-region", source: anchor.source, revision: anchor.revision, region });
      } else {
        expect(saved.resource.anchor).toBeUndefined();
      }
    }
  });
}, 30_000);
