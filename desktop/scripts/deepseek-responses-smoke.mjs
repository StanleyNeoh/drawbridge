import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { _electron } from "playwright-core";

// From desktop, run bun run build and then bun scripts/deepseek-responses-smoke.mjs.
const desktop = path.resolve(import.meta.dirname, "..");
const electron = createRequire(import.meta.url)("electron");
if (process.versions.bun) {
  const run = Bun.spawn([electron, process.argv[1]], { cwd: desktop, env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
    stdout: "inherit", stderr: "inherit" });
  process.exit(await run.exited);
}

const temp = await realpath(tmpdir());
const scratch = await mkdtemp(path.join(temp, "drawbridge-responses-smoke-"));
const forest = path.join(scratch, "forest");
const profile = path.join(scratch, "profile");
const source = "https://example.com/analysis";
const title = "Hosted Pro research";
const conclusion = "The fixture supports the conclusion.";
const { ELECTRON_RUN_AS_NODE, ...env } = process.env;
const button = (scope, name) => scope.getByRole("button", { name, exact: true });
let app;

async function closeFixture() {
  if (!app) return;
  const closed = app.waitForEvent("close", { timeout: 10000 });
  await app.evaluate(({ app }) => { setTimeout(() => app.exit(0), 50); });
  await closed;
  app = undefined;
}

async function launch() {
  app = await _electron.launch({ executablePath: electron, args: [desktop, "--drawbridge-hidden",
    "--user-data-dir=" + profile], env, timeout: 15000 });
  const page = await app.firstWindow();
  page.setDefaultTimeout(10000);
  await page.waitForURL("drawbridge://app/index.html", { waitUntil: "domcontentloaded" });
  await app.evaluate(({ BrowserWindow, shell }) => {
    BrowserWindow.getAllWindows()[0].setContentSize(900, 650);
    shell.openExternal = async url => { globalThis.openedResponsesSource = url; };
  });
  return page;
}

async function verifyEvidence(page) {
  const chat = page.getByRole("tabpanel", { name: title, exact: true });
  await chat.getByText(conclusion, { exact: true }).waitFor();
  await chat.locator(".wb-research-activity summary").first().press("Enter");
  await chat.getByText("original search query", { exact: true }).waitFor();
  await chat.getByText("Fixture page", { exact: true }).waitFor();
  await chat.locator("button[data-citation-index]").press("Enter");
  assert.equal(await app.evaluate(async () => {
    for (let tries = 0; tries < 50 && !globalThis.openedResponsesSource; tries++)
      await new Promise(resolve => setTimeout(resolve, 20));
    return globalThis.openedResponsesSource;
  }), source);
}

try {
  await mkdir(forest);
  let page = await launch();
  await app.evaluate(({ dialog }, fixture) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [fixture.forest] });
    const event = { type: "response.completed", response: { status: "completed", title: fixture.title,
      usage: { input_tokens: 15, output_tokens: 10 }, output: [
        { type: "web_search_call", id: "query", status: "completed",
          action: { type: "search", query: "original search query" } },
        { type: "web_search_call", id: "page", status: "completed", signature: "fixture-signature",
          action: { type: "open_page", url: fixture.source }, page: { url: fixture.source, title: "Fixture page" } },
        { type: "message", role: "assistant", content: [{ type: "output_text",
          text: fixture.conclusion + '\n<drawbridge>\n{"localCitations":[],"toolCalls":[]}\n</drawbridge>',
          annotations: [{ type: "url_citation", title: "Fixture page", url: fixture.source,
            start_index: 0, end_index: fixture.conclusion.length }],
        }] },
      ] } };
    globalThis.fetch = async (url, init) => {
      if (url !== "https://api.deepseek.com/responses") throw new Error("Unexpected provider route");
      if (new Headers(init.headers).get("authorization") !== "Bearer synthetic-responses-key")
        throw new Error("Unexpected model credential");
      globalThis.responsesWire = JSON.parse(init.body);
      return new Response("data: " + JSON.stringify(event) + "\n\n", { headers: { "content-type": "text/event-stream" } });
    };
  }, { forest, source, title, conclusion });
  await page.locator("#choose-folder").click();
  await page.getByRole("navigation", { name: "Research forest" }).waitFor();
  await button(page, "Settings").click();
  await button(page, "Chat model").click();
  await page.getByLabel("Provider", { exact: true }).selectOption("deepseek");
  await page.getByLabel("Model", { exact: true }).selectOption("deepseek-v4-pro");
  await page.getByLabel("DeepSeek API key").fill("synthetic-responses-key");
  await button(page, "Save model").click();
  await page.getByText("DeepSeek V4 Pro is active.", { exact: true }).waitFor();
  await page.keyboard.press("Escape");
  await button(page, "New chat").click();
  const input = page.getByRole("textbox", { name: "Question", exact: true });
  await input.fill("Search and cite the fixture.");
  await input.press("Enter");
  await verifyEvidence(page);
  const wire = await app.evaluate(() => globalThis.responsesWire);
  assert.deepEqual(wire.tools, [{ type: "web_search" }]);
  assert.deepEqual(wire.text, { format: { type: "text" } });
  assert.equal(wire.stream, true);
  assert.equal(wire.latest_reminder, undefined);

  await closeFixture();
  const settingsPath = path.join(profile, "provider.json");
  const saved = JSON.parse(await readFile(settingsPath, "utf8"));
  await writeFile(settingsPath, JSON.stringify({ ...saved, protocol: "responses", safetyCheck: true, clientContext: true }));
  page = await launch();
  await page.locator("#resume-forest").click();
  await button(page.getByRole("navigation", { name: "Research forest" }), title).click();
  await verifyEvidence(page);
  await button(page, "Settings").click();
  await button(page, "Chat model").click();
  const settings = page.getByRole("tabpanel", { name: "Settings", exact: true });
  assert.equal(await settings.getByLabel("Model", { exact: true }).inputValue(), "deepseek-v4-pro");
  assert.equal(await settings.getByLabel("DeepSeek protocol").count(), 0);
  assert.equal(await settings.getByRole("checkbox").count(), 0);
  assert.deepEqual(JSON.parse(await readFile(settingsPath, "utf8")), saved);
  console.log("Pro hosted routing, title, citation navigation, and Chat model migration passed native Electron checks.");
} finally {
  await closeFixture();
  const resolved = await realpath(scratch);
  if (path.dirname(resolved) === temp && path.basename(resolved).startsWith("drawbridge-responses-smoke-")) {
    await rm(resolved, { recursive: true, force: true, maxRetries: 8, retryDelay: 100 });
  }
}
