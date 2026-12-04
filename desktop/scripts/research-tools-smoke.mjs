import assert from "node:assert/strict";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { _electron } from "playwright-core";
import { annotate } from "./selected-passage.mjs";
import { checkDesktopPanelGeometry, detachDockedPanel, dockDesktopPanel, openDesktopPanel } from "./workbench-panels.mjs";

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
  const answer = "🌧️ The control recorded $24$ mm. The study measured rainfall. " + reports.join(" ");
  await app.evaluate(({ dialog, BrowserWindow, shell }, { forest, answer, opener, branchQuestion, branchAnswer, reports }) => {
    BrowserWindow.getAllWindows()[0].setContentSize(1100, 760);
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [forest] });
    shell.openExternal = async url => { globalThis.openedResearchUrl = url; };
    globalThis.fetch = async (_url, init) => {
      const body = JSON.parse(init.body);
      const content = body.messages.at(-1).content;
      const sources = body.messages.filter(message => message.content?.startsWith?.('{"sourceContext":'))
        .flatMap(message => JSON.parse(message.content).sourceContext);
      const hosted = (text, localCitations) => text + "\n\n<drawbridge>\n" + JSON.stringify({ localCitations, toolCalls: [] }) + "\n</drawbridge>";
      if (!body.tools) throw Error("Expected a single web-enabled request");
      let response;
      if (content === branchQuestion) {
        response = { content: hosted(branchAnswer, [{ answerQuote: branchAnswer, evidence: [{ messageRef: "msg-1", quote: opener }] }]) };
      } else {
        if (!sources.some(item => item.text.includes("24 mm"))) throw Error("Missing local result in hosted request");
        const sourceId = sources[0].sourceId;
        response = { content: hosted(answer, [
          { answerQuote: "The control recorded $24$ mm.", evidence: [{ sourceId, quote: "control recorded 24 mm" }] },
          { answerQuote: "The study measured rainfall.", evidence: [{ sourceId, quote: "The control" }, { sourceId, quote: "of rainfall" }] },
        ]), annotations: reports.map((report, index) => {
          const start = Array.from(answer.slice(0, answer.indexOf(report))).length;
          return { type: "url_citation", url_citation: { url: `https://report${index + 1}.example.org/`, title: `Report ${index + 1}`,
            start_index: start, end_index: start + Array.from(report).length } };
        }), server_tool_calls: [{ calls: [{
          action: { type: "search", query: "field experiment precipitation measurements from several independent research reports" },
          status: "completed", sources: [{ url: "https://report1.example.org/", title: "Report 1" }],
        }, { action: { type: "open_page", url: "https://report2.example.org/" }, status: "failed", page: { url: "https://report2.example.org/", title: "Report 2" } }] }] };
      }
      return Response.json({ choices: [{ finish_reason: "stop", message: response }] });
    };
  }, { forest, answer, opener, branchQuestion, branchAnswer, reports });
  await page.getByRole("button", { name: "Open forest", exact: true }).click();
  await page.getByRole("heading", { name: "Fieldwork", exact: true }).waitFor();
  await page.getByRole("button", { name: "Appearance settings" }).click();
  await page.getByRole("button", { name: "Chat model", exact: true }).click();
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
  assert.equal(await article.getByText(/<drawbridge>/).count(), 0);
  assert.equal(await parent.getByText("Original excerpt", { exact: true }).count(), 0);
  const markdownTab = page.getByRole("tab", { name: "results.md", exact: true });
  await markdownTab.hover();
  await markdownTab.locator(".dv-default-tab-action").click();
  await markdownTab.waitFor({ state: "hidden" });
  await page.getByRole("tab", { name: opener, exact: true }).click();
  const firstWebsite = article.getByRole("button", { name: "Citation 3", exact: true });
  const firstLocal = article.getByRole("button", { name: "Citation 1", exact: true });
  assert.equal(await firstWebsite.getAttribute("data-citation-kind"), "web");
  assert.equal(await firstLocal.getAttribute("data-citation-kind"), "local");
  assert.match(await firstWebsite.textContent(), /↗/);
  await firstWebsite.hover();
  await page.getByRole("tooltip").getByText("https://report1.example.org/", { exact: true }).waitFor();
  await firstWebsite.focus();
  await page.keyboard.press("Enter");
  assert.equal(await app.evaluate(async () => {
    const deadline = Date.now() + 2000;
    while (!globalThis.openedResearchUrl && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 20));
    return globalThis.openedResearchUrl;
  }), "https://report1.example.org/");
  assert.equal(await parent.getByRole("complementary", { name: "Sources", exact: true }).count(), 0);
  assert.equal(await parent.getByRole("button", { name: "Pin sources", exact: true }).count(), 0);
  await parent.locator(".wb-research-activity > summary").click();
  await parent.getByText("Completed", { exact: true }).waitFor();
  await parent.getByText("Failed", { exact: true }).waitFor();
  await parent.getByText("1 result", { exact: true }).click();
  await parent.getByText("Report 1", { exact: true }).waitFor();
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(520, 660));
  await page.getByRole("button", { name: "Appearance settings" }).click();
  await page.getByRole("button", { name: "Appearance", exact: true }).click();
  await page.getByLabel("Color theme").selectOption("dark");
  await page.keyboard.press("Escape");
  assert.equal(await parent.locator(".wb-research-activity").evaluate(node => node.scrollWidth <= node.clientWidth + 1), true);
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1100, 760));
  const { page: evidencePage, panel: evidence } = await openDesktopPanel(app,
    () => article.getByRole("button", { name: "Citation 2", exact: true }).click(), "Citation evidence");
  await evidence.getByRole("table").waitFor();
  assert.equal(await evidence.getByRole("row").count(), 3);
  await checkDesktopPanelGeometry(app, evidencePage, evidence);
  const dockedEvidence = await dockDesktopPanel(app, page, evidencePage, evidence, "Citation evidence");
  assert.equal(await dockedEvidence.getByRole("row").count(), 3);
  const { page: reopenedEvidencePage, panel: reopenedEvidence } = await detachDockedPanel(app, page, dockedEvidence, "Citation evidence");
  const evidenceClosed = reopenedEvidencePage.waitForEvent("close");
  await reopenedEvidence.getByRole("row").filter({ hasText: "of rainfall" }).getByRole("button", { name: "results.md", exact: true }).click();
  await page.waitForFunction(() => [...(CSS.highlights.get("wb-evidence-pulse") ?? [])].some(range => range.toString() === "of rainfall"));
  await evidenceClosed;
  await page.getByRole("tab", { name: opener, exact: true }).click();
  async function verifyMarkdownJump() {
    await article.getByRole("button", { name: "Citation 1", exact: true }).click();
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
  await page.waitForFunction(expected => [...(CSS.highlights.get("wb-evidence-pulse") ?? [])].some(range => range.toString() === expected), opener);
  await page.getByRole("tab", { name: opener, exact: true }).click();
  await writeFile(path.join(forest, "results.md"), "# Results\n\nChanged since the citation.\n", "utf8");
  const { panel: unavailable } = await openDesktopPanel(app,
    () => article.getByRole("button", { name: "Citation 1", exact: true }).click(), "Exact location unavailable");
  await unavailable.getByText("control recorded 24 mm", { exact: true }).waitFor();
  await unavailable.getByRole("button", { name: "Close", exact: true }).click();
  await page.waitForFunction(() => !CSS.highlights.has("wb-evidence-pulse"));
  const parentTab = page.getByRole("tab", { name: opener, exact: true });
  await parentTab.hover();
  await parentTab.locator(".dv-default-tab-action").click();
  await parentTab.waitFor({ state: "hidden" });
  await page.getByRole("tab", { name: branchQuestion, exact: true }).click();
  await branch.getByRole("button", { name: "Citation 1", exact: true }).click();
  await page.waitForFunction(expected => [...(CSS.highlights.get("wb-evidence-pulse") ?? [])].some(range => range.toString() === expected), opener);
  console.log("Hosted answer, exact Markdown/chat jumps, web URL and tooltip, activity, and draggable/resizable citation table passed.");
} finally {
  await app?.close();
  const target = await realpath(profile);
  if (path.dirname(target) === temp && path.basename(target).startsWith("drawbridge-research-tools-")) {
    await rm(target, { recursive: true, force: true });
  }
}
