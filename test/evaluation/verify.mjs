import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { fileURLToPath } from "node:url";

const base = path.dirname(fileURLToPath(import.meta.url));
const jsonFile = name => JSON.parse(readFileSync(path.join(base, name), "utf8"));
const manifest = jsonFile("manifest.json");
const cases = jsonFile("cases.json");
const { values } = parseArgs({ options: { paper: { type: "string" }, case: { type: "string" }, deny: { type: "boolean" }, bundles: { type: "boolean" } } });
const bundledPoppler = path.join(process.env.ProgramFiles ?? "", "Git/mingw64/bin/pdftotext.exe");
const extractor = process.env.PDFTOTEXT || (process.platform === "win32" && existsSync(bundledPoppler) ? bundledPoppler : "pdftotext");
const normalize = text => text.replace(/\s+/gu, " ").trim();
const textByDocument = new Map();
const spans = new Map();
const skipped = [];

for (const doc of manifest.documents) {
  const file = doc.path ? path.join(base, doc.path) : values.paper;
  if (!file) { skipped.push(doc.id); continue; }
  assert.equal(createHash("sha256").update(readFileSync(file)).digest("hex"), doc.sha256, doc.id + " PDF digest differs");
  const result = spawnSync(extractor, ["-raw", "-enc", "UTF-8", file, "-"], { encoding: "utf8" });
  if (result.error) throw new Error("Install Poppler pdftotext or set PDFTOTEXT to its executable path.", { cause: result.error });
  assert.equal(result.status, 0, result.stderr);
  assert.ok(!result.stderr.includes("Syntax Error:"), doc.id + " PDF parser reported structural damage");
  const pages = result.stdout.split("\f");
  if (!pages.at(-1).trim()) pages.pop();
  assert.equal(pages.length, doc.pages, doc.id + " physical page count");
  textByDocument.set(doc.id, pages.map(normalize));
}

function recordSpan(id, page, quote) {
  const document = id.split(".")[0];
  assert.ok(!spans.has(id), "Duplicate span " + id);
  const text = textByDocument.get(document)?.[page - 1];
  let start;
  if (!skipped.includes(document)) {
    assert.ok(typeof text === "string", "Missing page for " + id);
    start = text.indexOf(quote);
    assert.ok(start >= 0 && start === text.lastIndexOf(quote), "Gold quote must match exactly once on its page: " + id);
  }
  spans.set(id, { document, page, start, end: start === undefined ? undefined : start + quote.length, quote });
}
for (const doc of jsonFile("fixtures.json")) {
  for (const [i, page] of doc.pages.entries()) {
    for (const [id, quote] of Object.entries(page.spans)) recordSpan(doc.id + "." + id, i + 1, quote);
  }
}
for (const { id, page, quote } of manifest.additionalSpans) recordSpan(id, page, quote);
for (const diagnostic of manifest.visualDiagnostics) {
  if (!skipped.includes(diagnostic.document)) {
    assert.equal(Boolean(textByDocument.get(diagnostic.document)[diagnostic.page - 1]), diagnostic.selectable);
  }
}

const byId = new Map();
const counts = {};
for (const item of cases) {
  assert.ok(!byId.has(item.id), "Duplicate case " + item.id);
  const anchor = spans.get(item.anchor);
  assert.ok(anchor && item.claims.length && item.question.trim(), item.id);
  const evidence = item.claims.flatMap(claim => {
    assert.ok(claim.expected.trim() && claim.support.length, item.id);
    return claim.support.map(id => {
      const span = spans.get(id);
      assert.ok(span && span.document !== "excluded", item.id + " refers to unavailable evidence " + id);
      return span;
    });
  });
  const documents = new Set(evidence.map(span => span.document));
  if (item.kind === "cross-document") {
    assert.deepEqual(documents, new Set([anchor.document, item.allowedDocument]), item.id);
    assert.ok(documents.size === 2 && item.onDecline.trim(), item.id);
  } else {
    assert.deepEqual(documents, new Set([anchor.document]), item.id);
  }
  if (item.kind === "cross-page") assert.ok(new Set(evidence.map(span => span.page)).size >= 2, item.id);
  if (item.kind === "branch") {
    assert.ok(byId.has(item.parentCase) && item.outsideBranch.length, item.id);
    assert.ok(item.outsideBranch.every(id => byId.has(id)), item.id);
  }
  counts[item.kind] = (counts[item.kind] ?? 0) + 1;
  byId.set(item.id, item);
}
assert.deepEqual(counts, { selection: 16, section: 10, "cross-page": 10, branch: 8, "cross-document": 8, unanswerable: 8 });

function goldBundle(item, denied) {
  const documents = new Set([spans.get(item.anchor).document]);
  if (item.allowedDocument && !denied) documents.add(item.allowedDocument);
  const ids = new Set([item.anchor, ...item.claims.flatMap(claim => claim.support)]);
  const evidence = [...ids].filter(id => documents.has(spans.get(id).document)).map(id => ({ id, ...spans.get(id) }));
  const history = [];
  for (let parent = byId.get(item.parentCase); parent; parent = byId.get(parent.parentCase)) {
    assert.ok(!item.outsideBranch.includes(parent.id), item.id + " includes an excluded branch");
    history.unshift({ question: parent.question, answer: parent.claims.map(claim => claim.expected).join(" ") });
  }
  return { question: item.question, history, evidence };
}
for (const item of cases) {
  for (const denied of item.kind === "cross-document" ? [false, true] : [false]) {
    const bundle = goldBundle(item, denied);
    assert.ok(bundle.evidence.every(span => span.document !== "excluded" && (!denied || span.document !== item.allowedDocument)));
  }
}

if (values.bundles) {
  const bundles = [];
  for (const item of cases) {
    for (const deny of item.kind === "cross-document" ? [false, true] : [false]) {
      const bundle = goldBundle(item, deny);
      if (bundle.evidence.every(span => span.start !== undefined)) bundles.push({ id: item.id, deny, ...bundle });
    }
  }
  console.log(JSON.stringify(bundles));
} else if (values.case) {
  const item = byId.get(values.case);
  assert.ok(item, "Unknown case " + values.case);
  assert.ok(!values.deny || item.kind === "cross-document", "--deny applies to cross-document cases");
  const bundle = goldBundle(item, values.deny);
  assert.ok(bundle.evidence.every(span => span.start !== undefined), "Pass --paper with the pinned arXiv PDF for this case.");
  console.log(JSON.stringify(bundle, null, 2));
} else {
  console.log("Verified " + textByDocument.size + " PDF hashes and page counts, " +
    [...spans.values()].filter(span => span.start !== undefined).length + " exact gold spans, 60 case definitions and 8 paired permission bundles.");
  if (skipped.length) console.log("External paper omitted. Pass --paper <file> to verify its PDF and gold locations.");
}
