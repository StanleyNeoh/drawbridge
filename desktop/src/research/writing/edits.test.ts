import { expect, test } from "bun:test";
import { parseDocumentRevision } from "../../shared/forest-contracts";
import { markdownSelection, parseMarkdownEdits } from "./edits";

const text = "🌿 First result. Repeat.\n🌿 Second result. Repeat.";
const second = text.lastIndexOf("Repeat.");
const document = { text, revision: parseDocumentRevision("sha256:" + "a".repeat(64)) };
const selection = markdownSelection(text, { from: second, to: second + 7, quote: "Repeat." });
const request = { document, selection, messages: [] };

test("Markdown edit tools validate UTF-16 ranges and disambiguate repeated text", () => {
  const reply = (changes: unknown) => parseMarkdownEdits(JSON.stringify(changes), request);
  const change = { before: "Repeat.", replacement: "Refined." };
  expect(reply([change])).toMatchObject({ status: "completed", answer: {
    edits: [{ from: second, to: second + 7, ...change }],
  } });
  const first = text.indexOf(change.before);
  expect(reply([{ ...change, range: { from: first, to: first + 7 } }])).toMatchObject({ status: "completed", answer: {
    edits: [{ from: first, to: first + 7, ...change }],
  } });
  expect(reply([{ ...change, range: { from: second - 1, to: second + 6 } }])).toMatchObject({ status: "failed" });
  expect(() => markdownSelection(text, { from: 1, to: 2, quote: text[1] })).toThrow(/no longer matches/);
  expect(() => markdownSelection(text, "Repeat.")).toThrow(/no longer matches/);
});

test("Markdown extraction refuses overlapping changes and paths outside the forest", () => {
  const reply = (changes: unknown) => parseMarkdownEdits(JSON.stringify(changes), request);
  const proposal = { kind: "extract", before: "Repeat.", path: "sections/results.md" };
  expect(reply([proposal])).toMatchObject({ status: "completed", answer: {
    edits: [], extraction: { from: second, to: second + 7, path: proposal.path, before: proposal.before },
  } });
  expect(reply([proposal, { before: "Repeat.", replacement: "Refined." }])).toMatchObject({ status: "failed" });
  expect(reply([{ ...proposal, path: "../outside.md" }])).toMatchObject({ status: "failed" });
});
