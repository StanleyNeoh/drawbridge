const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { createHash } = require("node:crypto");
const { extractPdf, citations, webUrl } = require("../src/evidence.cjs");
const { generateWithEvidence } = require("../src/generation.cjs");
const { words } = require("../src/extract.cjs");
const { indexPage, selectPassages } = require("../src/extract.cjs");

const root = path.join(__dirname, "fixtures", "project");
const relativePath = "papers/Mixed pages.pdf";
const fixture = path.join(root, relativePath);
const question = "What crossed the west channel after noon?";
const missing = () => { throw new Error("Unexpected permission request"); };
const access = { allowOtherPdfs: missing, searchWeb: missing, canUsePdf: () => false, watch: () => () => {} };
const signal = new AbortController().signal;

test("geometric gaps split table cells while citations retain exact webview offsets", () => {
  const cell = (str, x) => ({ str, width: 30, height: 10, transform: [10, 0, 0, 10, x, 50] });
  const page = indexPage([cell("First", 10), cell("Second", 160)]);
  assert.equal(page.text, "FirstSecond");
  assert.equal(page.gap, true);
  assert.deepEqual(page.lines.map(({ start, end }) => [start, end]), [[0, 5], [5, 11]]);
  const ranked = selectPassages([{ pageIndex: 0, start: 0, end: 90, score: 7 },
    { pageIndex: 0, start: 5, end: 91, score: 6 }, { pageIndex: 1, start: 0, end: 50, score: 5 }], 2);
  assert.deepEqual(ranked.map(span => span.pageIndex), [0, 1]);
});

test("section scope with no outline reports the selected-page fallback", async () => {
  const source = { pageIndex: 0, start: 0, end: 15, quote: "River crossings" };
  const report = await extractPdf(await fs.readFile(fixture), source, "section", "river", signal);
  assert.equal(report.sectionFallback, true);
  assert.deepEqual(report.examined, [0]);
});

test("versioned evidence preserves physical pages, document labels, columns, scan gaps and exact jump offsets", async () => {
  const result = await extractPdf(await fs.readFile(fixture), null, "document", question, signal);
  assert.equal(result.version, 1);
  assert.deepEqual(result.examined, [0, 1, 2]);
  assert.deepEqual(result.skipped, [1]);
  const west = result.passages.find(item => item.pageIndex === 2 && /West channel|One boat crossed|after noon/.test(item.quote));
  assert.ok(west);
  assert.equal(west.label, "2");
  assert.equal(west.end - west.start, west.quote.length);
  assert.doesNotMatch(west.quote, /East channel/);
  assert.deepEqual(words("con-\nnection and ﬁsh"), ["connection", "and", "fish"]);
});

test("model expansion stays inside the selected PDF and meters both calls, routing only supplied citations", async t => {
  const bytes = await fs.readFile(fixture);
  const quote = "River crossings";
  const source = { relativePath, revision: createHash("sha256").update(bytes).digest("hex"), quote, pageIndex: 0,
    start: 0, end: quote.length, prefix: "", suffix: "" };
  const requests = [], details = {};
  t.mock.method(globalThis, "fetch", async (url, options) => {
    requests.push(JSON.parse(options.body));
    const text = requests.length === 1 ? "[[EXPAND]]" : "A boat crossed after noon [E1]. Unknown [E999].";
    return new Response([
      { choices: [{ delta: { content: text }, finish_reason: "stop" }] },
      { choices: [], usage: { prompt_tokens: 12, completion_tokens: 6 } }
    ].map(value => "data: " + JSON.stringify(value) + "\n\n").join("") + "data: [DONE]\n\n");
  });
  let answer = "";
  for await (const text of generateWithEvidence({ question, source }, {
    provider: "deepseek", scope: "document", requestAccess: {}, signal,
    recordDetails: data => Object.assign(details, data)
  }, { access, root, apiKey: "local-test" })) answer += text;
  assert.equal(requests.length, 2);
  assert.doesNotMatch(answer, /EXPAND/);
  assert.match(requests[0].messages[0].content, /EXPAND/);
  assert.doesNotMatch(requests[1].messages[0].content, /EXPAND/);
  assert.ok(details.provenance.reports.at(-1).skipped.includes(1));
  assert.deepEqual(details.usage, { inputTokens: 24, outputTokens: 12 });
  assert.deepEqual(citations(answer, details.evidence).map(item => item.id), ["E1"]);
  assert.doesNotMatch(JSON.stringify(requests), /Mixed pages\.pdf|local-test|papers\//);
  for (const bad of ["command:workbench.action.reloadWindow", "file:///secret", "https://a:b@example.com"]) assert.equal(webUrl(bad), undefined);
});
