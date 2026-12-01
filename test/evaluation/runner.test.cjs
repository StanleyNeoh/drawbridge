const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");

test("the evaluation runner sends identical approved evidence to mocked local and hosted transports", async t => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "drawbridge-eval-test-"));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const promptHashes = [];
  for (const backend of ["ollama", "deepseek"]) {
    const preload = `
      import assert from "node:assert/strict";
      import { createHash } from "node:crypto";
      globalThis.fetch = async (url, init = {}) => {
        const model = "qwen3.5:4b";
        if (url === "http://127.0.0.1:11434/api/tags") return Response.json({models:[{name:model, digest:"local-fixture"}]});
        if (url === "http://127.0.0.1:11434/api/show") return Response.json({model_info:{"general.parameter_count":10}});
        assert.equal(url, ${JSON.stringify(backend === "ollama" ? "http://127.0.0.1:11434/v1/chat/completions" : "https://api.deepseek.com/chat/completions")});
        const body = JSON.parse(init.body);
        assert.ok(body.messages.at(-1).content.includes("evidence"));
        assert.ok(!init.body.includes("onDecline") && !init.body.includes(".pdf"));
        const hash = createHash("sha256").update(JSON.stringify(body.messages)).digest("hex");
        return new Response('data: ' + JSON.stringify({choices:[{delta:{content:hash},finish_reason:"stop"}]}) +
          '\\n\\ndata: ' + JSON.stringify({choices:[],usage:{prompt_tokens:77,completion_tokens:8}}) + '\\n\\ndata: [DONE]\\n\\n');
      };
    `;
    const output = path.join(directory, backend + ".jsonl");
    execFileSync(process.execPath, ["--import", "data:text/javascript," + encodeURIComponent(preload),
      path.join(__dirname, "run-model.mjs"), "--backend", backend, "--condition", "gold", "--case", "D04", "--output", output],
    { env: { ...process.env, DEEPSEEK_API_KEY: "mock-only" } });
    const [header, allowed, denied] = (await fs.readFile(output, "utf8")).trim().split("\n").map(row => JSON.parse(row));
    assert.equal(header.run.backend, backend);
    assert.equal(allowed.status, "completed");
    assert.equal(denied.deny, true);
    assert.ok(allowed.evidence.some(span => span.document === "protocol"));
    assert.ok(denied.evidence.every(span => span.document === "tide"));
    assert.deepEqual(denied.usage, { inputTokens: 77, outputTokens: 8 });
    promptHashes.push([allowed.answer, denied.answer]);
  }
  assert.deepEqual(promptHashes[0], promptHashes[1]);
});
