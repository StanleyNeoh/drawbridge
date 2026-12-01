import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import deepseek from "../../src/deepseek.cjs";

const { values } = parseArgs({ options: {
  backend: { type: "string" }, condition: { type: "string" }, model: { type: "string" }, case: { type: "string" },
  all: { type: "boolean" }, paper: { type: "string" }, output: { type: "string" }, preview: { type: "boolean" }
} });
assert.ok(["ollama", "deepseek"].includes(values.backend), "Choose --backend ollama or --backend deepseek.");
assert.ok(["gold", "retrieved"].includes(values.condition), "Choose --condition gold or --condition retrieved.");
assert.ok(Boolean(values.case) !== Boolean(values.all), "Choose one --case ID or --all.");
assert.ok(!values.all || values.paper, "The full run requires --paper with the pinned public paper.");
assert.ok(values.preview || values.output, "Specify a new JSONL path with --output, or use --preview.");
assert.ok(!(values.model && values.backend === "deepseek"), "The Drawbridge adapter uses deepseek-flash.");

const base = path.dirname(fileURLToPath(import.meta.url));
const paper = values.paper ? ["--paper", values.paper] : [];
const run = (script, args, stdio) => execFileSync(process.execPath, [path.join(base, script), ...args], {
  encoding: "utf8", maxBuffer: 8 * 1024 * 1024, stdio
});
let bundles = JSON.parse(run("verify.mjs", [...paper, "--bundles"]));
if (values.case) bundles = bundles.filter(item => item.id === values.case);
assert.ok(bundles.length, "Unknown case or missing verified external PDF.");
if (values.condition === "retrieved") {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "drawbridge-eval-bundles-"));
  try {
    const file = path.join(directory, "retrieved.json");
    run("retrieval.mjs", [...paper, ...(values.case ? ["--case", values.case] : []), "--bundles", file], "ignore");
    const retrieved = JSON.parse(await fs.readFile(file, "utf8"));
    bundles = bundles.map(item => {
      const found = retrieved.find(record => record.id === item.id && record.deny === item.deny);
      assert.ok(found, "No retrieval record for " + item.id);
      return { ...item, evidence: found.evidence };
    });
  } finally { await fs.rm(directory, { recursive: true, force: true }); }
}
const model = values.backend === "ollama" ? values.model ?? "qwen3.5:4b" : "deepseek-flash";
if (values.preview) {
  console.log(JSON.stringify({ backend: values.backend, model, condition: values.condition,
    trials: bundles.map(item => ({ id: item.id, deny: item.deny, evidenceSpans: item.evidence.length })) }, null, 2));
  process.exit(0);
}

const local = "http://127.0.0.1:11434";
const metadata = { backend: values.backend, condition: values.condition, model, node: process.version,
  platform: process.platform, architecture: process.arch, outputTokenLimit: 4096, thinking: false,
  started: new Date().toISOString(), digests: {} };
for (const file of ["cases.json", "manifest.json", "fixtures.json"]) {
  metadata.digests[file] = createHash("sha256").update(await fs.readFile(path.join(base, file))).digest("hex");
}
let fetchImpl;
if (values.backend === "ollama") {
  const options = { redirect: "error", signal: AbortSignal.timeout(10000) };
  const list = await fetch(local + "/api/tags", options);
  assert.ok(list.ok, "Could not list models at the loopback Ollama runtime.");
  const tag = (await list.json()).models?.find(tag => tag.name === model);
  assert.ok(tag?.digest && !model.endsWith(":cloud") && !model.endsWith("-cloud"), "Choose a model already installed locally.");
  const show = await fetch(local + "/api/show", { ...options, method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ model }) });
  assert.ok(show.ok, "Could not inspect the installed model.");
  const details = await show.json();
  assert.ok(!details.remote_host && !details.remote_model && details.model_info?.["general.parameter_count"] > 0, "Select local model weights.");
  metadata.modelDigest = tag.digest;
  metadata.quantization = tag.details?.quantization_level;
  fetchImpl = (_url, request) => {
    const { messages, stream_options, max_tokens } = JSON.parse(request.body);
    return fetch(local + "/v1/chat/completions", { method: "POST", signal: request.signal, redirect: "error",
      headers: { "content-type": "application/json" }, body: JSON.stringify({ model, messages, stream: true, stream_options, max_tokens, reasoning_effort: "none" }) });
  };
} else assert.ok(process.env.DEEPSEEK_API_KEY?.trim(), "Set DEEPSEEK_API_KEY for an explicitly hosted evaluation.");

const output = await fs.open(values.output, "wx");
try {
  await output.writeFile(JSON.stringify({ run: metadata }) + "\n");
  for (const trial of bundles) {
    const record = { id: trial.id, deny: trial.deny, evidence: trial.evidence.map((span, index) => ({
      id: "E" + (index + 1), document: span.document, page: span.page, start: span.start, end: span.end
    })), firstTextMs: null, usage: null, answer: "" };
    const start = performance.now();
    try {
      const input = { question: trial.question, history: trial.history.flatMap(turn => [
        { role: "user", content: turn.question }, { role: "assistant", content: turn.answer }
      ]) };
      const stream = deepseek.deepseekAnswer(input, {
        apiKey: values.backend === "ollama" ? "loopback" : process.env.DEEPSEEK_API_KEY,
        fetchImpl, timeoutMs: values.backend === "ollama" ? 300000 : 120000,
        evidence: trial.evidence.map((span, index) => ({ id: record.evidence[index].id, text: span.quote })),
        onUsage: usage => { record.usage = usage; }
      });
      for await (const chunk of stream) {
        if (record.firstTextMs === null && chunk.trim()) record.firstTextMs = Math.round(performance.now() - start);
        record.answer += chunk;
      }
      record.status = "completed";
    } catch (error) {
      record.status = "failed";
      record.error = error.message;
    }
    record.completionMs = Math.round(performance.now() - start);
    await output.writeFile(JSON.stringify(record) + "\n");
    await output.sync();
    console.log(trial.id + (trial.deny ? " declined" : "") + " · " + record.status);
    if (record.status === "failed") { process.exitCode = 1; break; }
  }
} finally { await output.close(); }
