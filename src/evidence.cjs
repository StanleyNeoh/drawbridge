const path = require("node:path");
const { Worker } = require("node:worker_threads");
const { readPdf, projectPdfPaths, samePath } = require("./project.cjs");

function extractPdf(bytes, source, scope, question, signal, context = "") {
  signal.throwIfAborted();
  const worker = new Worker(require.resolve("./extract.cjs"), {
    workerData: { drawbridgeExtraction: true, input: { bytes, source, scope, question, context } }, stdout: true, stderr: true
  });
  // A parser warning may contain a local path or document text. Surface the
  // worker's structured extraction status to the reader instead.
  worker.stdout.resume();
  worker.stderr.resume();
  const abort = () => { void worker.terminate(); };
  signal.addEventListener("abort", abort, { once: true });
  return new Promise((resolve, reject) => {
    worker.once("message", result => result.error ? reject(new Error(result.error)) : resolve(result));
    worker.once("error", reject);
    worker.once("exit", () => reject(signal.reason ?? new Error("PDF extraction ended before returning evidence.")));
  }).finally(() => {
    signal.removeEventListener("abort", abort);
    return worker.terminate();
  });
}

function webUrl(value) {
  try {
    const url = new URL(value);
    return ["https:", "http:"].includes(url.protocol) && !url.username && !url.password ? url.href : undefined;
  } catch { return undefined; }
}

function citations(text, evidence) {
  const used = new Set(Array.from(text.matchAll(/\[([EW]\d+)\]/g), match => match[1]));
  return evidence.filter(item => used.has(item.id) && (item.kind === "pdf" || webUrl(item.url)));
}

async function gatherEvidence({ root, input, scope, access, askOther, signal }) {
  const reports = [], evidence = [], otherPassages = [];
  const source = input.source;
  // Resolve follow-up references using context already authorized for this
  // conversation. Only local ranking sees this auxiliary query text.
  const context = [source?.quote, input.selectedAnswer,
    ...(input.history ?? []).filter(message => message.role === "user").slice(-2).map(message => message.content)]
    .filter(value => typeof value === "string").map(value => value.slice(0, 800)).join("\n");
  const currentPath = source?.relativePath;
  async function addPdf(file, anchor, limit) {
    signal.throwIfAborted();
    const allowed = canonical => !signal.aborted && (anchor ? samePath(file, canonical) : access.canUsePdf(canonical));
    const document = await readPdf(root, path.join(root, ...file.split("/")), allowed);
    if (!allowed(document.relativePath)) return;
    if (anchor && document.revision !== anchor.revision) throw new Error("The saved PDF has changed.");
    const revoked = new AbortController();
    const unwatch = !anchor && access.watch?.(() => { if (!allowed(document.relativePath)) revoked.abort(); });
    let extraction;
    try {
      extraction = await extractPdf(document.bytes, anchor, limit, input.question,
        anchor ? signal : AbortSignal.any([signal, revoked.signal]), context);
    } finally { if (unwatch) unwatch(); }
    if (!allowed(document.relativePath)) return;
    const { passages, ...report } = extraction;
    reports.push({ ...report, relativePath: document.relativePath, revision: document.revision, other: !anchor });
    for (const span of passages) {
      (anchor ? evidence : otherPassages).push({ ...span, kind: "pdf", other: !anchor,
        relativePath: document.relativePath, revision: document.revision });
    }
  }
  if (source && scope !== "selection") {
    try {
      // A reader jump can rebind a moved source. Generation only reads the known
      // path here; searching the project for matching content would read other PDFs.
      await addPdf(currentPath, source, scope);
    } catch {
      signal.throwIfAborted();
      reports.push({ relativePath: source.relativePath, unavailable: true });
    }
  }
  if (source && !evidence.some(item => item.pageIndex === source.pageIndex && item.start <= source.start && item.end >= source.end)) {
    evidence.unshift({ ...source, id: "E0", kind: "pdf", other: false, relativePath: currentPath });
  }
  if (askOther && await access.allowOtherPdfs()) {
    let read = 0;
    for await (const file of projectPdfPaths(root, { includeDirectory: access.canUseDirectory })) {
      signal.throwIfAborted();
      if ((currentPath && samePath(file, currentPath)) || !access.canUsePdf(file)) continue;
      if (++read > 12) { reports.push({ limitedResources: true }); break; }
      try { await addPdf(file, null, "document"); }
      catch { signal.throwIfAborted(); if (access.canUsePdf(file)) reports.push({ relativePath: file, other: true, unavailable: true }); }
    }
  }
  const eligible = otherPassages.filter(item => access.canUsePdf(item.relativePath));
  eligible.sort((a, b) => b.score - a.score || a.relativePath.localeCompare(b.relativePath));
  return { evidence: [...evidence, ...eligible].slice(0, 12).map(({ score, ...item }, i) => ({ ...item, id: "E" + (i + 1) })), reports };
}

module.exports = { extractPdf, gatherEvidence, citations, webUrl };
