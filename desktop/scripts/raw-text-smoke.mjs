import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { _electron } from "playwright-core";
import { checkDesktopPanelGeometry, closeDesktopPanel, detachDockedPanel, dockDesktopPanel, openDesktopPanel } from "./workbench-panels.mjs";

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
    text: 'Short embedded text {"kind":"forest","nested":{"count":2}} ending.',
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
async function launch() {
  app = await _electron.launch({ executablePath, args: [path.resolve(process.argv[2] ?? desktop), "--drawbridge-hidden",
    "--user-data-dir=" + path.join(scratch, "profile")], env, timeout: 15000 });
  const page = await app.firstWindow();
  page.setDefaultTimeout(10000);
  await page.waitForURL("drawbridge://app/index.html", { waitUntil: "domcontentloaded" });
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(900, 650));
  return page;
}

async function checkText(raw, sample, kind = "link") {
  const trigger = raw.getByRole(kind, { name: new RegExp("^Inspect text: " + sample.prefix) });
  const { page, panel } = await openDesktopPanel(app, () => trigger.press("Enter"), "Text viewer");
  await panel.locator(".wb-text-contents > *").first().waitFor();
  const trees = panel.getByRole("tree", { name: /Embedded JSON/ });
  if (sample.fragments) {
    assert.equal(await trees.count(), sample.fragments);
    assert.deepEqual(await panel.locator(".wb-text-contents > pre, .wb-text-fragment > pre").allTextContents(), sample.pieces);
    await trees.first().getByRole("button", { expanded: false }).click();
    await panel.getByText("Original text", { exact: true }).click();
    assert.equal(await panel.locator("details pre").textContent(), sample.text);
  } else {
    assert.equal(await panel.locator("pre").textContent(), sample.text);
    assert.equal(await trees.count(), 0);
  }
  return { page, panel };
}

async function openRaw(page, trigger, title) {
  await trigger.click();
  return (await openDesktopPanel(app, () => page.getByRole("menuitem", { name: "View raw", exact: true }).click(), title)).panel;
}

try {
  await mkdir(folder);
  let page = await launch();
  await app.evaluate(({ dialog }, fixture) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [fixture.folder] });
    globalThis.fetch = async () => Response.json({ choices: [{ finish_reason: "stop", message: {
      content: 'Raw text test answer.\n\n<drawbridge>\n{"localCitations":[],"toolCalls":[]}\n</drawbridge>',
      samples: fixture.samples.map(content => ({ content })),
    } }] });
  }, { folder, samples: samples.map(sample => sample.text) });
  await page.getByRole("button", { name: "Open forest", exact: true }).click();
  await page.getByRole("button", { name: "Appearance settings", exact: true }).click();
  await page.getByRole("button", { name: "Chat model", exact: true }).click();
  await page.getByLabel("DeepSeek API key").fill("synthetic-raw-text-fixture");
  await page.getByLabel("Chat model").selectOption("deepseek-flash");
  await page.getByRole("button", { name: "Save model" }).click();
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
    await rawRequest.getByRole("button", { name: "Expand all", exact: true }).click();
    const { panel: text } = await checkText(rawRequest, sample);
    await closeDesktopPanel(text);
    await closeDesktopPanel(rawRequest);
  }

  const rawResponse = await openRaw(page, answers.last().getByRole("button", { name: "More", exact: true }), "Raw response");
  await rawResponse.getByText("JSON source", { exact: true }).click();
  const source = rawResponse.locator("details");
  const sourceText = await source.locator("pre").textContent();
  await rawResponse.getByRole("button", { name: "Collapse all", exact: true }).click();
  assert.equal(await source.getAttribute("open"), "");
  await rawResponse.getByRole("button", { name: "Expand all", exact: true }).click();
  assert.equal(await source.getAttribute("open"), "");
  assert.equal(await source.locator("pre").textContent(), sourceText);
  for (const sample of samples) {
    const text = await checkText(rawResponse, sample);
    if (sample.fragments === 2) {
      await checkDesktopPanelGeometry(app, text.page, text.panel);
      const docked = await dockDesktopPanel(app, page, text.page, text.panel, "Text viewer");
      const detached = await detachDockedPanel(app, page, docked, "Text viewer");
      assert.equal(await detached.panel.locator("details").getAttribute("open"), "");
      assert.equal(await detached.panel.locator("details pre").textContent(), sample.text);
      await detached.panel.getByRole("tree", { name: "Embedded JSON 1" }).getByRole("button", { expanded: true }).waitFor();
      await closeDesktopPanel(detached.panel);
    } else await closeDesktopPanel(text.panel);
  }
  await closeDesktopPanel(rawResponse);
  console.log("Both raw inspectors passed embedded and long-string checks. The text viewer retained expanded JSON and original text through resizing, docking, and detachment.");
  await app.close();
  app = undefined;

  const chats = path.join(folder, ".chats");
  const [file] = (await readdir(chats)).filter(name => name.endsWith(".json"));
  const target = path.join(chats, file);
  const chat = JSON.parse(await readFile(target, "utf8"));
  chat.turns[0].attempt.requests[0].response = JSON.stringify(samples[2].text);
  chat.turns[1].attempt.requests[0].response = samples[1].text;
  await writeFile(target, JSON.stringify(chat));
  page = await launch();
  await page.locator("#resume-forest").click();
  await page.getByRole("navigation", { name: "Research forest" })
    .getByRole("button", { name: new RegExp(samples[0].prefix) }).click();
  const reopenedAnswers = page.getByRole("log").getByRole("group", { name: "Assistant", exact: true });
  for (const [index, sample] of [samples[2], samples[1]].entries()) {
    const answer = reopenedAnswers.nth(index);
    await answer.getByText("Raw text test answer.", { exact: true }).hover();
    const raw = await openRaw(page, answer.getByRole("button", { name: "More", exact: true }), "Raw response");
    const { panel } = await checkText(raw, sample, "button");
    await closeDesktopPanel(panel);
    await closeDesktopPanel(raw);
  }
  console.log("Raw request and response text passed: short embedded JSON, long plain text, multiple JSON fragments, top-level strings, and native window transitions.");
} finally {
  await app?.close();
  const verified = await realpath(scratch);
  if (path.dirname(verified) === temp && path.basename(verified).startsWith("drawbridge-raw-text-")) {
    await rm(verified, { recursive: true, force: true, maxRetries: 3 });
  }
}
