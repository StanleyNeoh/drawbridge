import assert from "node:assert/strict";
import { cp, mkdir, mkdtemp, realpath, rm, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { _electron } from "playwright-core";
import { annotate, selectScannedChart } from "./selected-passage.mjs";

const desktop = path.resolve(import.meta.dirname, "..");
if (process.versions.bun) {
  const runner = Bun.spawn([createRequire(import.meta.url)("electron"), import.meta.filename, ...process.argv.slice(2)], {
    env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" }, stdout: "inherit", stderr: "inherit",
  });
  process.exit(await runner.exited);
}
const base = await realpath(tmpdir());
const profile = await mkdtemp(path.join(base, "drawbridge-research-smoke-"));
const folder = path.join(profile, "Research forest");
const errors = [];
let app;
try {
  await mkdir(folder);
  await writeFile(path.join(folder, "notes.md"), "# Research\n\nEvidence from a selected file.\n");
  await cp(path.join(desktop, "fixtures/windows/forest/papers/mixed-scan.pdf"), path.join(folder, "source.pdf"));
  const { ELECTRON_RUN_AS_NODE, ...env } = process.env;
  const candidate = process.argv[2] && path.resolve(process.argv[2]);
  app = await _electron.launch({ executablePath: candidate || createRequire(import.meta.url)("electron"),
    args: [...(candidate ? [] : [desktop]), "--drawbridge-hidden", "--user-data-dir=" + profile], env });
  const checkFont = message => {
    if (/standardFontDataUrl|Unable to load font data/i.test(message.text())) errors.push(message.text());
  };
  app.on("console", checkFont);
  const page = await app.firstWindow();
  await page.waitForFunction(() => document.documentElement.dataset.theme);
  page.setDefaultTimeout(12000);
  page.on("pageerror", error => errors.push(String(error)));
  page.on("console", checkFont);
  await app.evaluate(({ dialog }, folder) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [folder] }); }, folder);
  await page.getByRole("button", { name: "Open forest" }).click();
  await page.getByRole("button", { name: "Settings" }).click();
  await page.getByRole("navigation", { name: "Settings pages" }).getByRole("button", { name: "PDF", exact: true }).click();
  await page.getByRole("spinbutton", { name: "Pages after", exact: true }).fill("1");
  await page.getByRole("button", { name: "Save source context" }).click();
  await page.getByText("Source context saved.", { exact: true }).waitFor();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "source.pdf", exact: true }).click();
  await page.getByRole("button", { name: "Ask about this document", exact: true }).click();
  const chat = page.locator(".wb-chat-panel:visible");
  await chat.getByLabel("Question", { exact: true }).fill("Summarize the source.");
  await chat.getByRole("button", { name: "Send question" }).click();
  await chat.locator(".wb-research-activity > summary").click();
  await chat.getByText(/source.pdf p. 2/).waitFor();
  await chat.getByRole("button", { name: "Citation 1", exact: true }).click();
  const mark = page.locator(".wb-reader-mark.wb-region-pulsing:visible").first();
  await mark.waitFor();
  await mark.waitFor({ state: "hidden" });
  const pdfTab = page.getByRole("tab", { name: "source.pdf", exact: true });
  await pdfTab.hover();
  await pdfTab.press("Delete");
  await pdfTab.waitFor({ state: "hidden" });
  await chat.getByRole("button", { name: "Citation 1", exact: true }).click();
  await mark.waitFor();
  await mark.waitFor({ state: "hidden" });
  const manifest = JSON.parse(await readFile(path.join(folder, ".meta/forest.json"), "utf8"));
  const { readdir } = await import("node:fs/promises");
  const [name] = (await readdir(path.join(folder, ".meta", "conversation"))).filter(file => file.endsWith(".json") && file !== "index.json");
  const record = JSON.parse(await readFile(path.join(folder, ".meta", "conversation", name), "utf8"));
  assert.deepEqual(manifest.settings.pageWindow, { before: 0, after: 1 });
  assert.deepEqual(record.turns[0].attempt.requests[0].body.evidence[0].location, { kind: "pdf", page: 1 });
  assert.deepEqual(record.turns[0].attempt.evidence.searches, []);
  assert.ok(record.turns[0].attempt.evidence.citations.length);
  await app.evaluate(() => {
    globalThis.fetch = async (_url, init) => {
      const body = JSON.parse(init.body);
      const answer = "The selected chart contains the measurements.";
      const citation = { answerQuote: answer, evidence: [{ sourceId: "source-1", quote: null }] };
      if (!init.body.includes("data:image/png;base64,")) throw new Error("Expected the selected region");
      if (!body.tools) throw new Error("Expected a web-enabled image request");
      const content = answer + "\n\n<drawbridge>\n" + JSON.stringify({ localCitations: [citation], toolCalls: [] }) + "\n</drawbridge>";
      return Response.json({ choices: [{ finish_reason: "stop", message: { content } }] });
    };
  });
  await page.getByRole("button", { name: "Settings" }).click();
  await page.getByRole("button", { name: "Chat model", exact: true }).click();
  await page.getByLabel("Provider", { exact: true }).selectOption("deepseek");
  await page.getByLabel("DeepSeek API key").fill("synthetic-pdf-region");
  await page.getByRole("button", { name: "Save model" }).click();
  await page.getByText("DeepSeek Flash is active.", { exact: true }).waitFor();
  await page.keyboard.press("Escape");
  const reader = page.getByRole("region", { name: "source.pdf", exact: true });
  const chart = await selectScannedChart(page, reader);
  const question = "Describe the selected chart.";
  await annotate(page, "Explain this", question, chart);
  const chartChat = page.getByRole("tabpanel", { name: question, exact: true });
  await chartChat.getByRole("button", { name: "Citation 1", exact: true }).click();
  await mark.waitFor();
  assert.equal(await reader.getByRole("spinbutton", { name: "Page number" }).inputValue(), "2");
  await mark.waitFor({ state: "hidden" });
  assert.deepEqual(errors, []);
  console.log("Passed forest page window, exact text and image-region PDF citation pulses, open and closed tabs, and scanned-page history.");
} finally {
  await app?.close();
  const target = await realpath(profile);
  if (path.dirname(target) === base && path.basename(target).startsWith("drawbridge-research-smoke-")) await rm(target, { recursive: true, force: true, maxRetries: 3 });
}
