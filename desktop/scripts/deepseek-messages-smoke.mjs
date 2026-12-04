import assert from "node:assert/strict";
import { mkdir, mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { createRequire } from "node:module";
import path from "node:path";
import { _electron } from "playwright-core";

// From desktop, run bun run build and then bun scripts/deepseek-messages-smoke.mjs.
const desktop = path.resolve(import.meta.dirname, "..");
const electron = createRequire(import.meta.url)("electron");
if (process.versions.bun) {
  const run = Bun.spawn([electron, process.argv[1]], { cwd: desktop, env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
    stdout: "inherit", stderr: "inherit" });
  process.exit(await run.exited);
}

const temp = await realpath(tmpdir());
const scratch = await mkdtemp(path.join(temp, "drawbridge-messages-smoke-"));
const forest = path.join(scratch, "forest");
const profile = path.join(scratch, "profile");
const source = "https://example.com/analysis";
const image = "https://example.com/figure.png";
const title = "Hosted Messages research";
const { ELECTRON_RUN_AS_NODE, ...env } = process.env;
const button = (scope, name) => scope.getByRole("button", { name, exact: true });
let app;
const pageErrors = [];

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
  page.on("pageerror", error => pageErrors.push(error.message));
  page.setDefaultTimeout(10000);
  await page.waitForURL("drawbridge://app/index.html", { waitUntil: "domcontentloaded" });
  await app.evaluate(({ BrowserWindow, shell }) => {
    BrowserWindow.getAllWindows()[0].setContentSize(900, 650);
    shell.openExternal = async url => { globalThis.openedMessagesSource = url; };
  });
  return page;
}

async function verifyEvidence(page) {
  const chat = page.getByRole("tabpanel", { name: title, exact: true });
  await chat.getByText("The fixture supports the conclusion.", { exact: true }).waitFor();
  await chat.locator(".wb-research-activity summary").first().press("Enter");
  await chat.getByText("original search query", { exact: true }).waitFor();
  await chat.getByText("Fixture page", { exact: true }).waitFor();
  await chat.locator("button[data-citation-index]").press("Enter");
  assert.equal(await app.evaluate(async () => {
    for (let tries = 0; tries < 50 && !globalThis.openedMessagesSource; tries++)
      await new Promise(resolve => setTimeout(resolve, 20));
    return globalThis.openedMessagesSource;
  }), source);
  const imageSearch = chat.locator(".wb-activity-entry").filter({ hasText: "Image search" });
  await imageSearch.locator(".wb-activity-hits summary").click();
  await imageSearch.getByText("Invalid image address", { exact: true }).waitFor();
  assert.equal(await button(imageSearch, "Open image for Invalid image address").count(), 0);
  const openImage = button(imageSearch, "Open image for Matching figure");
  await openImage.click();
  assert.equal(await app.evaluate(async (_electron, previousSource) => {
    for (let tries = 0; tries < 100 && globalThis.openedMessagesSource === previousSource; tries++)
      await new Promise(resolve => setTimeout(resolve, 50));
    return globalThis.openedMessagesSource;
  }, source), image, [...pageErrors, ...await chat.locator(".wb-research-activity [role=status]").allTextContents()].join(" "));
}

try {
  await mkdir(forest);
  let page = await launch();
  await app.evaluate(({ dialog }, fixture) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [fixture.forest] });
    const conclusion = "The fixture supports the conclusion.";
    const events = [
      { type: "content_block_start", index: 0, content_block: { type: "server_tool_use", id: "query",
        name: "deepseek_web_search", input: { action: "search", queries: ["original search query"] } } },
      { type: "content_block_start", index: 1, content_block: { type: "web_search_tool_result", tool_use_id: "query",
        content: [{ type: "web_search_result", url: fixture.source, title: "Search match" }] } },
      { type: "content_block_start", index: 2, content_block: { type: "server_tool_use", id: "page",
        name: "deepseek_read_url", input: { action: "read_link", url: fixture.source } } },
      { type: "content_block_start", index: 3, content_block: { type: "web_fetch_tool_result", tool_use_id: "page",
        signature: "fixture-signature", content: { type: "web_fetch_result", url: fixture.source,
          content: { type: "document", title: "Fixture page" } } } },
      { type: "content_block_start", index: 4, content_block: { type: "text", text: conclusion } },
      { type: "content_block_delta", index: 4, delta: { type: "citations_delta", citation: {
        type: "web_search_result_location", url: fixture.source, cited_text: conclusion, title: "Fixture page",
      } } },
      { type: "content_block_start", index: 5, content_block: { type: "text",
        text: '\n<drawbridge>\n{"localCitations":[],"toolCalls":[]}\n</drawbridge>' } },
      { type: "content_block_start", index: 6, content_block: { type: "server_tool_use", id: "visual",
        kind: "deep_image_search", name: "deepseek_web_search", input: { action: "search", queries: [] } } },
      { type: "content_block_start", index: 7, content_block: { type: "web_search_tool_result", tool_use_id: "visual",
        content: [
          { type: "web_search_result", url: fixture.source, image_url: fixture.image, title: "Matching figure" },
          { type: "web_search_result", url: fixture.source, image_url: "file:///unavailable.png", title: "Invalid image address" },
        ] } },
      { type: "message_delta", delta: { stop_reason: "end_turn", title: fixture.title } },
      { type: "message_stop" },
    ];
    globalThis.fetch = async (url, init) => {
      if (url !== "https://api.deepseek.com/anthropic/v1/messages") throw new Error("Unexpected provider route");
      if (new Headers(init.headers).get("x-api-key") !== "synthetic-messages-key") throw new Error("Unexpected model credential");
      globalThis.messagesWire = JSON.parse(init.body);
      return new Response(events.map(event => "data: " + JSON.stringify(event) + "\n\n").join(""),
        { headers: { "content-type": "text/event-stream" } });
    };
  }, { forest, source, image, title });
  await page.locator("#choose-folder").click();
  await page.getByRole("navigation", { name: "Research forest" }).waitFor();
  await button(page, "Settings").click();
  await button(page, "Chat model").click();
  await page.getByLabel("Provider", { exact: true }).selectOption("deepseek");
  await page.getByLabel("Model", { exact: true }).selectOption("deepseek-flash");
  await page.getByLabel("DeepSeek protocol").selectOption("messages");
  await page.getByLabel("DeepSeek API key").fill("synthetic-messages-key");
  await button(page, "Save model").click();
  await page.getByText("DeepSeek Flash is active.", { exact: true }).waitFor();
  await page.keyboard.press("Escape");
  await button(page, "New chat").click();
  const input = page.getByRole("textbox", { name: "Question", exact: true });
  await input.fill("Search and cite the fixture.");
  await input.press("Enter");
  await verifyEvidence(page);
  const wire = await app.evaluate(() => globalThis.messagesWire);
  assert.deepEqual(wire.tools, [
    { type: "deepseek_web_search", name: "deepseek_web_search" },
    { type: "deepseek_read_url", name: "deepseek_read_url" },
  ]);
  assert.equal(wire.stream, true);
  await closeFixture();
  page = await launch();
  await page.locator("#resume-forest").click();
  await button(page.getByRole("navigation", { name: "Research forest" }), title).click();
  await verifyEvidence(page);
  console.log("Messages hosted web and image search activity, page activity, source navigation, and saved evidence passed native Electron checks.");
} finally {
  await closeFixture();
  const resolved = await realpath(scratch);
  if (path.dirname(resolved) === temp && path.basename(resolved).startsWith("drawbridge-messages-smoke-")) {
    await rm(resolved, { recursive: true, force: true, maxRetries: 8, retryDelay: 100 });
  }
}
