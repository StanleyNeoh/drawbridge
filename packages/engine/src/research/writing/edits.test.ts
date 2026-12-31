import { expect, test } from "bun:test";
import { parseDocumentRevision } from "../../shared/forest-contracts";
import { formatMarkdownTag } from "../../shared/markdown-anchors";
import { editInline } from "../../shared/tool-contracts/edit-inline";
import { markdownSelection, parseMarkdownEdits, prepareConversationMarkdownEdit } from "./edits";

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
  expect(() => markdownSelection("Unique", "Unique")).toThrow(/no longer matches/);
});

test("edits preserve cursor tags between words and at the ends of passages", () => {
  const redirect = formatMarkdownTag(".meta/redirects/386a3349-54b7-4400-8e30-aa6f5141ac8e.json");
  const file = "[\u2693](Paper.pdf)<!--drawbridge:file:386a3349-54b7-4400-8e30-aa6f5141ac8e-->";
  const source = { ...document, text: "First" + file + " word" + redirect };
  const edit = prepareConversationMarkdownEdit(source, { name: "edit_inline", changes: [{ before: "First word", replacement: "Updated" }] });
  expect(edit.edits).toMatchObject([{ before: "First" + file + " word", replacement: "Updated" + file }]);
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

test("the initial Markdown insertion requires a blank file, a single change, and position zero", () => {
  const insert = { before: "", range: { from: 0, to: 0 }, replacement: "# First heading" };
  const call = (changes: unknown) => editInline.schema.parse({ name: "edit_inline", changes });
  const blank = { ...document, text: "" };
  expect(() => call([{ ...insert, range: { from: 1, to: 1 } }])).toThrow();
  expect(() => call([{ ...insert, replacement: "  " }])).toThrow();
  expect(() => prepareConversationMarkdownEdit(blank, call([insert, insert]))).toThrow(/single change/);
  expect(() => prepareConversationMarkdownEdit(document, call([insert]))).toThrow(/blank Markdown document/);
});
