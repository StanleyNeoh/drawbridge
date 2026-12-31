import { expect, test } from "bun:test";
import { formatMarkdownTag } from "../../shared/markdown-anchors";
import { parseDocumentRevision, parseForestRelativePath, parseUuid, type EvidenceSource } from "../../shared/forest-contracts";
import { resolveLocalCitations, type MessageEvidence } from "./citations";

const id = parseUuid("10000000-0000-4000-8000-000000000001");
const messageId = parseUuid("10000000-0000-4000-8000-000000000002");
const revision = parseDocumentRevision("sha256:" + "a".repeat(64));
const path = parseForestRelativePath("samples.md");
const document = "First **north bed** dried. Later north bed flooded.";
const source = { id: "source-1", kind: "local", lines: [3, 3], anchor: {
  version: 1, kind: "markdown-text", source: { resourceId: id, relativePath: path, kind: "markdown" }, revision,
  text: { from: 10, to: 10 + document.length, quote: document, prefix: "", suffix: "" },
} } satisfies EvidenceSource;

test("local citations map formatted text to exact distinct ranges and reuse the same evidence ID", async () => {
  const messages = new Map<string, MessageEvidence>([["msg-1", { chatId: id, role: "assistant",
    record: { id: messageId, revision, text: "The **first trial** succeeded.", createdAt: "2026-12-04" } }]]);
  const result = await resolveLocalCitations("It dried. It flooded. The trial mattered.", [
    { answerQuote: "It dried.", evidence: [{ sourceId: "source-1", quote: "north bed dried" }] },
    { answerQuote: "It flooded.", evidence: [{ sourceId: "source-1", quote: "north bed flooded" }] },
    { answerQuote: "The trial mattered.", evidence: [{ sourceId: "source-1", quote: "north bed dried" }, { messageRef: "msg-1", quote: "first trial" }] },
    { answerQuote: "Absent claim", evidence: [{ sourceId: "source-1", quote: "north bed" }] },
  ], [source], messages);
  expect(result.sources).toHaveLength(3);
  expect(result.sources[0]).toMatchObject({ kind: "local", anchor: { revision, text: { from: 18, quote: "north bed** dried", visibleQuote: "north bed dried" } } });
  expect(result.sources[1].id).not.toBe(result.sources[0].id);
  expect(result.sources[2]).toMatchObject({ kind: "chat", anchor: { messageId, revision, text: { quote: "first trial" } } });
  expect(result.citations[2].evidenceIds).toEqual([result.sources[0].id, result.sources[2].id]);
});

test("formatted quotes across Anchor Tags retain raw offsets and count toward ambiguity", async () => {
  const tag = formatMarkdownTag(".meta/redirects/386a3349-54b7-4400-8e30-aa6f5141ac8e.json");
  const passage = `**north bed**${tag} dried.`;
  const resolve = async (quote: string, needle = "north bed dried") => {
    const tagged = { ...source, anchor: { ...source.anchor, text: { ...source.anchor.text, quote, to: 10 + quote.length } } };
    const result = await resolveLocalCitations("Dry.", [
      { answerQuote: "Dry.", evidence: [{ sourceId: "source-1", quote: needle }] },
    ], [tagged], new Map());
    return result.sources[0];
  };
  expect(await resolve(passage + " Later north bed dried.")).toMatchObject({ kind: "unavailable" });
  const file = formatMarkdownTag("Paper.pdf", "file:386a3349-54b7-4400-8e30-aa6f5141ac8e");
  expect(await resolve(passage + file, "drawbridge")).toMatchObject({ kind: "unavailable" });
  expect(await resolve(passage)).toMatchObject({ kind: "local", anchor: {
    text: { from: 12, quote: `north bed**${tag} dried`, visibleQuote: "north bed dried" },
  } });
});

test("one clarification request resolves repeated quotes and accepts only supplied candidates", async () => {
  const evidence = ["Flooded.", "Dried."].map(answerQuote => ({ answerQuote, evidence: [{ sourceId: "source-1", quote: "north bed" }] }));
  let calls = 0;
  const confirmed = await resolveLocalCitations("Flooded. Dried.", evidence, [source], new Map(), async requests => {
    calls++;
    expect(requests).toMatchObject([
      { citationId: "citation-1", claim: "Flooded.", source: "source-1", quote: "north bed" },
      { citationId: "citation-2", claim: "Dried.", source: "source-1", quote: "north bed" },
    ]);
    expect(requests[0].candidates[1].after).toStartWith(" flooded");
    return '{"matches":[{"citationId":"citation-1","matchId":"match-2"},{"citationId":"citation-2","matchId":"match-1"}]}';
  });
  expect(calls).toBe(1);
  expect(confirmed.sources[0]).toMatchObject({ kind: "local", anchor: { text: { from: 10 + document.lastIndexOf("north bed") } } });
  expect(confirmed.sources[1]).toMatchObject({ kind: "local", anchor: { text: { from: 10 + document.indexOf("north bed") } } });
  for (const reply of ['{"matches":[{"citationId":"citation-1","matchId":null}]}',
    '{"matches":[{"citationId":"citation-1","matchId":"unknown"}]}', '{',
    '{"matches":[{"citationId":"unknown","matchId":"match-2"}]}',
    '{"matches":[{"citationId":"citation-1","matchId":"match-2","extra":true}]}']) {
    const ambiguous = await resolveLocalCitations("Flooded.", evidence, [source], new Map(), async () => reply);
    expect(ambiguous.sources[0]).toMatchObject({ kind: "unavailable", excerpt: "north bed", revision });
  }
  const missing = await resolveLocalCitations("Flooded.", [{ ...evidence[0], evidence: [{ sourceId: "source-1", quote: "missing" }] }], [source], new Map());
  expect(missing.sources[0]).toMatchObject({ kind: "unavailable", excerpt: "missing" });
});

test("PDF citations map a quote across a line wrap to the stored text-layer offsets", async () => {
  const pdf = parseForestRelativePath("paper.pdf");
  const result = await resolveLocalCitations("Rain increased.", [{ answerQuote: "Rain increased.", evidence: [{ sourceId: "pdf", quote: "more rain" }] }], [{
    id: "pdf", kind: "local", excerpt: "Then more\nrain fell.", anchor: { version: 1, kind: "pdf-text", pageIndex: 2,
      source: { resourceId: id, relativePath: pdf, kind: "pdf" }, revision, extractionVersion: "pdfjs-textlayer-v1",
      text: { from: 0, to: 19, quote: "Then morerain fell.", prefix: "", suffix: "" } },
  }], new Map());
  expect(result.sources[0]).toMatchObject({ kind: "local", anchor: { pageIndex: 2, text: { from: 5, to: 13, quote: "morerain", visibleQuote: "more rain" } } });
});
