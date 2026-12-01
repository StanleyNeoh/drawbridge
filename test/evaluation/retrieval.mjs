import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { parseArgs } from "node:util";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import extractor from "../../src/extract.cjs";
import evidence from "../../src/evidence.cjs";

const base = path.dirname(fileURLToPath(import.meta.url));
const load = async file => JSON.parse(await fs.readFile(path.join(base, file), "utf8"));
const { values } = parseArgs({ options: { paper: { type: "string" }, output: { type: "string" }, bundles: { type: "string" }, case: { type: "string" } } });
const manifest = await load("manifest.json");
const spans = new Map(manifest.additionalSpans.map(span => [span.id, span]));
for (const doc of await load("fixtures.json")) {
  for (const [i, page] of doc.pages.entries()) {
    for (const [key, quote] of Object.entries(page.spans)) spans.set(doc.id + "." + key, { page: i + 1, quote });
  }
}
const compact = text => text.normalize("NFKC").replace(/\s/gu, "");
const root = await fs.mkdtemp(path.join(os.tmpdir(), "drawbridge-gold-"));
const documents = new Map();
try {
  for (const doc of manifest.documents) {
    const file = doc.path ? path.join(base, doc.path) : values.paper;
    if (!file) continue;
    const bytes = await fs.readFile(file);
    assert.equal(createHash("sha256").update(bytes).digest("hex"), doc.sha256, "Corpus digest " + doc.id);
    const relativePath = doc.id + ".pdf";
    await fs.copyFile(file, path.join(root, relativePath));
    const task = getDocument({ data: Uint8Array.from(bytes), useSystemFonts: false, isEvalSupported: false, verbosity: 0 });
    try {
      const pdf = await task.promise;
      const pages = [];
      for (let n = 1; n <= pdf.numPages; n++) {
        const page = await pdf.getPage(n);
        pages.push(extractor.indexPage((await page.getTextContent()).items).text);
      }
      documents.set(doc.id, { relativePath, revision: doc.sha256, pages });
    } finally { await task.destroy(); }
  }
  const totals = new Map();
  const bundles = [];
  const misses = [], gaps = [];
  let denied = 0, unanswerable = 0, omitted = 0;
  const cases = await load("cases.json");
  const byId = new Map(cases.map(item => [item.id, item]));
  assert.ok(!values.case || byId.has(values.case), "Unknown case " + values.case);
  for (const item of cases) {
    if (values.case && item.id !== values.case) continue;
    const sourceDoc = item.anchor.split(".")[0];
    const doc = documents.get(sourceDoc);
    if (!doc) { omitted++; continue; }
    const target = spans.get(item.anchor);
    const text = doc.pages[target.page - 1];
    const positions = [];
    let searchable = "";
    for (let i = 0; i < text.length; i++) {
      const unit = compact(text[i]);
      searchable += unit;
      for (let j = 0; j < unit.length; j++) positions.push(i);
    }
    const needle = compact(target.quote);
    const hit = searchable.indexOf(needle);
    const indicesMatch = hit >= 0 && searchable.lastIndexOf(needle) === hit;
    if (!indicesMatch) gaps.push(item.id);
    const start = indicesMatch ? positions[hit] : 0;
    const end = indicesMatch ? positions[hit + needle.length - 1] + 1 : 0;
    const source = { relativePath: doc.relativePath, revision: doc.revision, pageIndex: target.page - 1,
      start, end, quote: text.slice(start, end), prefix: text.slice(Math.max(0, start - 48), start), suffix: text.slice(end, end + 48) };
    const scope = item.kind === "selection" ? "paragraph" : item.kind === "section" ? "section" : "document";
    const history = [];
    for (let parent = byId.get(item.parentCase); parent; parent = byId.get(parent.parentCase)) {
      history.unshift({ role: "user", content: parent.question });
    }
    for (const allow of item.allowedDocument ? [true, false] : [false]) {
      const { evidence: passages, reports } = indicesMatch ? await evidence.gatherEvidence({ root, input: { source, question: item.question, history }, scope,
        access: { allowOtherPdfs: () => allow, canUsePdf: file => allow && file === item.allowedDocument + ".pdf" },
        signal: new AbortController().signal, askOther: Boolean(item.allowedDocument) }) : { evidence: [], reports: [] };
      assert.ok([...reports, ...passages].every(entry => entry.relativePath === doc.relativePath ||
        (allow && entry.relativePath === item.allowedDocument + ".pdf")), "Unexpected evidence in " + item.id);
      if (values.bundles) bundles.push({ id: item.id, deny: Boolean(item.allowedDocument && !allow),
        evidence: passages.map(span => ({ document: path.basename(span.relativePath, ".pdf"), page: span.pageIndex + 1,
          start: span.start, end: span.end, quote: span.quote })) });
      if (item.allowedDocument && !allow) { denied++; continue; }
      if (item.kind === "unanswerable") { unanswerable++; continue; }
      const ids = [...new Set(item.claims.flatMap(claim => claim.support))];
      const missing = ids.filter(id => {
        const span = spans.get(id);
        return !passages.some(result => result.relativePath === id.split(".")[0] + ".pdf" &&
          result.pageIndex === span.page - 1 && compact(result.quote).includes(compact(span.quote)));
      });
      const count = totals.get(item.kind) ?? { kind: item.kind, complete: 0, cases: 0, hits: 0, spans: 0 };
      count.cases++; count.complete += Number(!missing.length); count.hits += ids.length - missing.length; count.spans += ids.length;
      totals.set(item.kind, count);
      if (missing.length) misses.push({ id: item.id, missing });
    }
  }
  const report = JSON.stringify({ results: [...totals.values()], declinedTrials: denied, unanswerableTrials: unanswerable,
    omittedCases: omitted, unlocatedAnchors: gaps, incompleteCases: misses }, null, 2);
  if (values.output) await fs.writeFile(values.output, report + "\n", { flag: "wx" });
  if (values.bundles) await fs.writeFile(values.bundles, JSON.stringify(bundles), { flag: "wx" });
  console.log(report);
} finally {
  await fs.rm(root, { recursive: true, force: true });
}
