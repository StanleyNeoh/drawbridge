import assert from "node:assert/strict";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { _electron } from "playwright-core";
import { annotate } from "./selected-passage.mjs";

const desktop = path.resolve(import.meta.dirname, "..");
if (process.versions.bun) {
  const electron = createRequire(import.meta.url)("electron");
  const child = Bun.spawn([electron, process.argv[1]], {
    cwd: desktop, env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" }, stdout: "inherit", stderr: "inherit",
  });
  process.exit(await child.exited);
}

const temp = await realpath(tmpdir());
const profile = await mkdtemp(path.join(temp, "drawbridge-research-tools-"));
const forest = path.join(profile, "Fieldwork");
const { ELECTRON_RUN_AS_NODE, ...env } = process.env;
let app;
try {
  await mkdir(forest);
  await writeFile(path.join(forest, "results.md"), "# Results\n\nThe control recorded 24 mm of rainfall.\n", "utf8");
  app = await _electron.launch({ executablePath: process.execPath, args: [desktop, "--drawbridge-hidden", `--user-data-dir=${profile}`], env });
  const page = await app.firstWindow();
  page.setDefaultTimeout(15000);
  await page.waitForFunction(() => document.querySelector("#active-model")?.textContent.trim());
  const opener = "Compare this rainfall result with web sources.";
  const branchQuestion = "Which question opened the parent?";
  const branchAnswer = "You asked about rainfall.";
  const reports = ["An independent report documents the experiment.", "Another report gives the date.",
    "A third report lists the equipment.", "A fourth report explains the method.", "A fifth report adds a table.", "A sixth report archives the findings."];
  const answer = "🌧️ The control recorded $24$ mm. " + reports.join(" ");
  await app.evaluate(({ dialog, BrowserWindow }, { forest, answer, opener, branchQuestion, branchAnswer, reports }) => {
    BrowserWindow.getAllWindows()[0].setContentSize(1100, 760);
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [forest] });
    globalThis.fetch = async (_url, init) => {
      const body = JSON.parse(init.body);
      const content = body.messages.at(-1).content;
      const sources = body.messages.filter(message => message.content?.startsWith?.('{"sourceContext":'))
        .flatMap(message => JSON.parse(message.content).sourceContext);
      let response;
      if (content === branchQuestion) {
        response = { content: body.tools ? branchAnswer : JSON.stringify({ answerMarkdown: "Draft branch answer.", localCitations: [], toolCalls: [] }) };
      } else if (content.startsWith('{"finalMarkdown":') && JSON.parse(content).finalMarkdown === branchAnswer) {
        response = { content: JSON.stringify({ localCitations: [{ answerQuote: branchAnswer, evidence: [{ messageRef: "msg-1", quote: opener }] }] }) };
      } else if (body.tools) {
        if (!sources.some(item => item.text.includes("24 mm"))) throw Error("Missing local result in hosted request");
        response = { content: answer, annotations: reports.map((report, index) => {
          const start = Array.from(answer.slice(0, answer.indexOf(report))).length;
          return { type: "url_citation", url_citation: { url: `https://report${index + 1}.example.org/`, title: `Report ${index + 1}`,
            start_index: start, end_index: start + Array.from(report).length } };
        }) };
      } else if (content.startsWith('{"finalMarkdown":')) {
        if (JSON.parse(content).finalMarkdown !== answer) throw Error("The citation pass changed the answer");
        response = { content: JSON.stringify({ localCitations: [{ answerQuote: "The control recorded $24$ mm.",
          evidence: [{ sourceId: sources[0].sourceId, quote: "control recorded 24 mm" }] }] }) };
      } else {
        if (!sources.some(item => item.text.includes("24 mm"))) throw Error("Missing selected local source");
        response = { content: JSON.stringify({ answerMarkdown: "Draft answer.", localCitations: [], toolCalls: [] }) };
      }
      return Response.json({ choices: [{ finish_reason: "stop", message: response }] });
    };
  }, { forest, answer, opener, branchQuestion, branchAnswer, reports });
  await page.getByRole("button", { name: "Open forest", exact: true }).click();
  await page.getByRole("heading", { name: "Fieldwork", exact: true }).waitFor();
  await page.getByRole("button", { name: "Appearance settings" }).click();
  await page.getByLabel("DeepSeek API key").fill("synthetic-research-tools");
  await page.getByRole("button", { name: "Save model" }).click();
  await page.waitForFunction(() => document.querySelector("#active-model")?.textContent.trim() === "DeepSeek Flash");
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "results.md", exact: true }).click();
  await page.getByRole("button", { name: "Preview", exact: true }).click();
  const passage = page.locator(".wb-markdown-panel:visible .md-preview p").filter({ hasText: "The control recorded 24 mm of rainfall." });
  await passage.evaluate(node => {
    const range = document.createRange();
    range.selectNodeContents(node);
    const selection = window.getSelection();
    selection.removeAllRanges(); selection.addRange(range);
  });
  await annotate(page, "Explain this", opener);
  const parent = page.getByRole("tabpanel", { name: opener, exact: true });
  const article = parent.locator(".wb-history article.md-preview");
  await article.locator(".katex").waitFor();
  assert.match(await article.textContent(), /🌧️ The control recorded/);
  const markdownTab = page.getByRole("tab", { name: "results.md", exact: true });
  await markdownTab.hover();
  await markdownTab.locator(".dv-default-tab-action").click();
  await markdownTab.waitFor({ state: "hidden" });
  await page.getByRole("tab", { name: opener, exact: true }).click();
  await article.getByRole("button", { name: "Citation 2", exact: true }).focus();
  await page.keyboard.press("Enter");
  await page.getByRole("button", { name: "Open website", exact: true }).waitFor();
  const sources = parent.getByRole("complementary", { name: "Sources", exact: true });
  assert.equal(await sources.locator(".wb-source-groups li").count(), 5);
  await article.getByRole("button", { name: "Citation 7", exact: true }).click();
  await sources.getByRole("heading", { name: "Report 6", exact: true }).waitFor();
  await sources.getByRole("button", { name: "Show all", exact: true }).click();
  await sources.getByRole("searchbox", { name: "Filter sources" }).fill("report6.example.org");
  assert.equal(await sources.locator(".wb-source-groups li").count(), 1);
  const pin = page.getByRole("button", { name: "Pin sources", exact: true });
  await pin.click();
  await page.getByRole("button", { name: "Unpin sources", exact: true }).click();
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(520, 660));
  await page.getByRole("button", { name: "Appearance settings" }).click();
  await page.getByLabel("Color theme").selectOption("dark");
  await page.keyboard.press("Escape");
  await pin.waitFor({ state: "hidden" });
  assert.equal(await sources.evaluate(node => node.scrollWidth <= node.clientWidth + 1), true);
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1100, 760));
  await article.getByRole("button", { name: "Citation 1", exact: true }).click();
  async function verifyMarkdownJump() {
    await parent.getByRole("button", { name: "Jump to highlight", exact: true }).click();
    await page.waitForFunction(() => [...(CSS.highlights.get("wb-evidence-pulse") ?? [])].some(range => range.toString() === "control recorded 24 mm"));
    await page.waitForFunction(() => !CSS.highlights.has("wb-evidence-pulse"));
  }
  await verifyMarkdownJump();
  await markdownTab.hover();
  await markdownTab.locator(".dv-default-tab-action").click();
  await markdownTab.waitFor({ state: "hidden" });
  await page.getByRole("tab", { name: opener, exact: true }).click();
  await verifyMarkdownJump();
  await page.getByRole("tab", { name: opener, exact: true }).click();
  await writeFile(path.join(forest, "results.md"), "# Results\n\nChanged since the citation.\n", "utf8");
  await article.getByRole("button", { name: "Citation 1", exact: true }).click();
  await parent.getByRole("button", { name: "Jump to highlight", exact: true }).click();
  await parent.getByText("Exact location unavailable", { exact: true }).waitFor();
  await parent.getByRole("region", { name: "Citation details" }).getByText("control recorded 24 mm", { exact: true }).waitFor();

  const textRun = article.locator("[data-source-range]").filter({ hasText: reports[0] }).first();
  await textRun.evaluate(node => {
    const range = document.createRange();
    range.selectNodeContents(node);
    const selection = window.getSelection();
    selection.removeAllRanges(); selection.addRange(range);
  });
  await annotate(page, "Explain this", branchQuestion);
  const branch = page.getByRole("tabpanel", { name: branchQuestion, exact: true });
  await branch.getByRole("button", { name: "Citation 1", exact: true }).click();
  await branch.getByRole("button", { name: "Jump to highlight", exact: true }).click();
  await page.waitForFunction(expected => [...(CSS.highlights.get("wb-evidence-pulse") ?? [])].some(range => range.toString() === expected), opener);
  await page.waitForFunction(() => !CSS.highlights.has("wb-evidence-pulse"));
  const parentTab = page.getByRole("tab", { name: opener, exact: true });
  await parentTab.hover();
  await parentTab.locator(".dv-default-tab-action").click();
  await parentTab.waitFor({ state: "hidden" });
  await page.getByRole("tab", { name: branchQuestion, exact: true }).click();
  await branch.getByRole("button", { name: "Jump to highlight", exact: true }).click();
  await page.waitForFunction(expected => [...(CSS.highlights.get("wb-evidence-pulse") ?? [])].some(range => range.toString() === expected), opener);
  console.log("Selected Markdown context, hosted answer, rendered math and Unicode, and exact local and web citations passed.");
} finally {
  await app?.close();
  const target = await realpath(profile);
  if (path.dirname(target) === temp && path.basename(target).startsWith("drawbridge-research-tools-")) {
    await rm(target, { recursive: true, force: true });
  }
}
