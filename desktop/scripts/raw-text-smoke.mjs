import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, readdir, realpath, rename, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { _electron } from "playwright-core";
import { checkDesktopPanelGeometry, closeDesktopPanel, closeDockedPanel, detachDockedPanel, openDesktopPanel, openDockedPanel } from "./workbench-panels.mjs";

// From desktop, run bun run build and then bun scripts/raw-text-smoke.mjs [built-app-directory].
const executablePath = createRequire(import.meta.url)("electron");
const desktop = path.resolve(import.meta.dirname, "..");
if (process.versions.bun) {
  const run = Bun.spawn([executablePath, process.argv[1], ...process.argv.slice(2)], {
    cwd: desktop, env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" }, stdout: "inherit", stderr: "inherit",
  });
  process.exit(await run.exited);
}

const temp = await realpath(tmpdir());
const scratch = await mkdtemp(path.join(temp, "drawbridge-raw-text-"));
const folder = path.join(scratch, "forest");
const { ELECTRON_RUN_AS_NODE, ...env } = process.env;
const samples = [
  {
    prefix: "Short embedded text",
    text: 'Short embedded text {"kind":"forest","nested":{"example":"# Nested Markdown\\n\\nSee [1,2] next."}} ending.',
    pieces: ["Short embedded text ", " ending."],
    fragments: 1,
  },
  {
    prefix: "Long plain text",
    text: "Long plain text\n" + "Unabridged line of source material. ".repeat(8) + "\nPlain ending.",
    fragments: 0,
  },
  {
    prefix: "Multiple fragments",
    text: 'Multiple fragments {"hello":"world","nested":[1,2]}\n' +
      "Context between the fragments. ".repeat(8) + '[{"another":"value"},{"end":true}]\nFull ending.',
    pieces: ["Multiple fragments ", "\n" + "Context between the fragments. ".repeat(8), "\nFull ending."],
    fragments: 2,
  },
];

let app;
async function closeFixture() {
  if (!app) return;
  const closed = app.waitForEvent("close", { timeout: 10000 });
  await app.evaluate(({ app }) => { setTimeout(() => app.exit(0), 50); });
  await closed;
  app = undefined;
}
async function launch() {
  app = await _electron.launch({ executablePath, args: [path.resolve(process.argv[2] ?? desktop), "--drawbridge-hidden",
    "--user-data-dir=" + path.join(scratch, "profile")], env, timeout: 15000 });
  const page = await app.firstWindow();
  page.setDefaultTimeout(10000);
  await page.waitForURL("drawbridge://app/index.html", { waitUntil: "domcontentloaded" });
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(900, 650));
  return page;
}

const control = (scope, name) => scope.getByRole("button", { name, exact: true });
async function checkText(raw, sample) {
  const trigger = raw.getByRole("button", { name: new RegExp("^Inspect text: \"" + sample.prefix) });
  const { page, panel } = await openDockedPanel(await app.firstWindow(), () => trigger.press("Enter"), "Text viewer");
  await control(panel, "Raw text").waitFor();
  assert.equal(await panel.getByRole("button", { name: /^JSON (object|array)/ }).count(), sample.fragments);
  await control(panel, "Raw text").click();
  assert.equal(await panel.locator(".wb-verbatim").textContent(), sample.text);
  return { page, panel };
}

async function checkRecursive(text) {
  await control(text, "Pretty text").click();
  const { panel: json } = await openDockedPanel(text.page(), () => control(text, "JSON object (2)").click(), "JSON viewer");
  await control(json, "Raw JSON").click();
  assert.match(await json.locator(".wb-verbatim").textContent(), /"kind":"forest"/);
  await control(json, "Structured JSON").click();
  await control(json, "Expand all").click();
  await json.getByRole("button", { name: /^Inspect text: "# Nested Markdown/ }).click();
  const nested = text.page().getByRole("tabpanel", { name: "Text viewer", exact: true }).filter({
    has: text.page().getByRole("heading", { name: "Nested Markdown", exact: true }),
  });
  await nested.getByRole("heading", { name: "Nested Markdown" }).waitFor();
  await control(nested, "JSON array (2)").click();
  const array = text.page().getByRole("tabpanel", { name: "JSON viewer", exact: true }).last();
  await control(array, "Raw JSON").click();
  assert.equal(await array.locator(".wb-verbatim").textContent(), "[1,2]");
  for (const panel of [array, nested, json]) await closeDockedPanel(panel);
  await control(text, "Raw text").waitFor();
}

async function openRaw(page, trigger, title) {
  await trigger.click();
  return (await openDesktopPanel(app, () => page.getByRole("menuitem", { name: "View " + title.toLowerCase(), exact: true }).click(), "Provider traffic")).panel;
}

try {
  await mkdir(folder);
  let page = await launch();
  await app.evaluate(({ dialog }, fixture) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [fixture.folder] });
    globalThis.rawTitleRequests = [];
    globalThis.fetch = async (url, options) => {
      if (url !== "https://api.deepseek.com/chat/completions") throw new Error("Unexpected native smoke request");
      const request = JSON.parse(options.body);
      globalThis.rawTitleRequests.push(request.title?.enabled ?? false);
      if (request.safety_check !== undefined) throw new Error("Unexpected optional safety review");
      return Response.json({
        usage: { prompt_tokens: 17, completion_tokens: 10, total_tokens: 27, prompt_cache_hit_tokens: 5, prompt_cache_miss_tokens: 12,
          completion_tokens_details: { safety_tokens: 2 } },
        choices: [{ finish_reason: "stop", message: {
          content: 'Raw text test answer.\n\n<drawbridge>\n{"localCitations":[],"toolCalls":[]}\n</drawbridge>',
          samples: fixture.samples.map(content => ({ content })),
          ...(request.title?.enabled && { title: "Inspectable research" }),
        } }],
      });
    };
  }, { folder, samples: samples.map(sample => sample.text) });
  await page.getByRole("button", { name: "Open forest", exact: true }).click();
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByRole("button", { name: "Chat model", exact: true }).click();
  await page.getByLabel("Provider", { exact: true }).selectOption("deepseek");
  await page.getByLabel("DeepSeek API key").fill("synthetic-raw-text-fixture");
  await page.getByRole("button", { name: "Save model" }).click();
  await page.getByText("DeepSeek Flash is active.", { exact: true }).waitFor();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "New chat", exact: true }).click();
  const questions = page.getByRole("log").getByRole("button", { name: "Question options" });
  const answers = page.getByRole("log").getByRole("group", { name: "Assistant", exact: true });
  const input = page.getByRole("textbox", { name: "Question" });
  for (const [index, sample] of samples.entries()) {
    await input.fill(sample.text);
    await input.press("Enter");
    await answers.nth(index).getByText("Raw text test answer.", { exact: true }).waitFor();
    const rawRequest = await openRaw(page, questions.nth(index), "Raw request");
    if (index === 0) {
      const cached = rawRequest.getByText("Cached input tokens", { exact: true });
      await cached.waitFor();
      assert.equal(await cached.evaluate(label => label.nextElementSibling.textContent), new Intl.NumberFormat().format(5));
    }
    await rawRequest.getByRole("button", { name: "Expand all", exact: true }).click();
    const { panel: text } = await checkText(rawRequest, sample);
    if (index === 0) await checkRecursive(text);
    await closeDockedPanel(text);
    if (index === 0) {
      const selected = rawRequest.locator("button[data-call-id][aria-pressed='true']");
      const callId = await selected.getAttribute("data-call-id");
      await page.locator("#debug").click();
      await page.getByRole("menuitem", { name: "Provider traffic", exact: true }).click();
      await rawRequest.getByText("Selected call", { exact: true }).waitFor({ state: "hidden" });
      await rawRequest.getByRole("table", { name: "Provider traffic" }).getByRole("row").nth(1).waitFor();
      await questions.nth(index).click();
      await page.getByRole("menuitem", { name: "View raw request", exact: true }).click();
      await rawRequest.getByText("Selected call", { exact: true }).waitFor();
      assert.equal(await selected.getAttribute("data-call-id"), callId);
    }
    await closeDesktopPanel(rawRequest);
  }
  assert.deepEqual(await app.evaluate(() => globalThis.rawTitleRequests), [true, false, false]);

  const rawResponse = await openRaw(page, answers.last().getByRole("button", { name: "More", exact: true }), "Raw response");
  await control(rawResponse, "Raw JSON").click();
  const sourceText = await rawResponse.locator(".wb-verbatim").textContent();
  assert.equal(await rawResponse.getByRole("group", { name: "Payload JSON" }).count(), 0);
  assert.match(sourceText, /"choices"/);
  await control(rawResponse, "Structured JSON").click();
  await control(rawResponse, "Expand all").click();
  for (const sample of samples) {
    const text = await checkText(rawResponse, sample);
    if (sample.fragments === 2) {
      const detached = await detachDockedPanel(app, page, text.panel, "Text viewer");
      await checkDesktopPanelGeometry(app, detached.page, detached.panel);
      assert.equal(await detached.panel.locator(".wb-verbatim").textContent(), sample.text);
      await control(detached.panel, "Pretty text").click();
      assert.equal(await detached.panel.getByRole("button", { name: /^JSON (object|array)/ }).count(), 2);
      await closeDesktopPanel(detached.panel);
    } else await closeDockedPanel(text.panel);
  }
  await closeDesktopPanel(rawResponse);
  const { panel: docs } = await openDockedPanel(page, () => control(page, "Documentation").click(), "Documentation");
  await control(docs, "Create Markdown file").click();
  await control(docs, "Raw JSON").click();
  assert.match(await docs.locator(".wb-verbatim").textContent(), /"properties"/);
  await control(docs, "Structured JSON").click();
  await control(docs, "Expand all").click();
  const schemaString = docs.getByRole("button", { name: /^Inspect text:/ }).first();
  const { panel: schemaText } = await openDockedPanel(page, () => schemaString.click(), "Text viewer");
  await control(schemaText, "Raw text").click();
  assert.ok(await schemaText.locator(".wb-verbatim").textContent());
  await closeDockedPanel(schemaText);
  await closeDockedPanel(docs);
  console.log("Both raw inspectors and the documentation schema passed the shared viewer checks.");
  await closeFixture();

  await rename(path.join(folder, ".meta", "provider-traffic"), path.join(scratch, "current-traffic"));
  const chats = path.join(folder, ".meta", "conversation");
  const [file] = (await readdir(chats)).filter(name => name.endsWith(".json") && name !== "index.json");
  const target = path.join(chats, file);
  const chat = JSON.parse(await readFile(target, "utf8"));
  chat.turns[0].attempt.requests[0].response = JSON.stringify(samples[2].text);
  chat.turns[1].attempt.requests[0].response = samples[1].text;
  delete chat.turns[2].attempt.requests;
  await writeFile(target, JSON.stringify(chat));
  page = await launch();
  await page.locator("#resume-forest").click();
  await page.getByRole("navigation", { name: "Research forest" })
    .getByRole("button", { name: "Inspectable research", exact: true }).click();
  const imported = await page.evaluate(async () => {
    const { sessionId } = await window.drawbridge.restoreForest();
    return (await window.drawbridge.listModelCalls(sessionId)).filter(entry => entry.source === "legacy");
  });
  assert.ok(imported.length >= 3);
  const reopenedAnswers = page.getByRole("log").getByRole("group", { name: "Assistant", exact: true });
  for (const [index, sample] of [samples[2], samples[1]].entries()) {
    const answer = reopenedAnswers.nth(index);
    await answer.getByText("Raw text test answer.", { exact: true }).hover();
    const raw = await openRaw(page, answer.getByRole("button", { name: "More", exact: true }), "Raw response");
    if (index === 0) {
      const { panel } = await checkText(raw, sample);
      await closeDockedPanel(panel);
    } else {
      await control(raw, "Raw text").click();
      assert.equal(await raw.locator(".wb-verbatim").textContent(), sample.text);
    }
    await closeDesktopPanel(raw);
  }
  await reopenedAnswers.last().getByText("Raw text test answer.", { exact: true }).hover();
  const legacy = await openRaw(page, reopenedAnswers.last().getByRole("button", { name: "More", exact: true }), "Raw response");
  assert.equal(await control(legacy, "Request").isDisabled(), true);
  await legacy.getByRole("region", { name: "Text", exact: true }).getByText("Raw text test answer.").waitFor();
  await closeDesktopPanel(legacy);
  console.log("Raw request and response text passed: short embedded JSON, long plain text, multiple JSON fragments, top-level strings, and native window transitions.");
  await app.evaluate(() => {
    globalThis.fetch = async () => Response.json({ choices: [{ finish_reason: "content_filter", message: { content: "" } }] });
  });
  await control(page, "New chat").click();
  const refused = page.getByRole("textbox", { name: "Question", exact: true });
  await refused.fill("Test a provider refusal");
  await refused.press("Enter");
  await page.getByText("DeepSeek declined this request.", { exact: true }).waitFor();
  console.log("Native provider titles, refusals, and cache usage appeared in the workbench.");
} finally {
  await closeFixture();
  const verified = await realpath(scratch);
  if (path.dirname(verified) === temp && path.basename(verified).startsWith("drawbridge-raw-text-")) {
    await rm(verified, { recursive: true, force: true, maxRetries: 3 });
  }
}
