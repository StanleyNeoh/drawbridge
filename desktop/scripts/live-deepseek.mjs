// Run via bun scripts/launch.ts --live-deepseek <packaged exe> [--paper] [--follow-up] [--edit].
// Optional follow-up and edit flows also use the public fixtures.
import assert from "node:assert/strict";
import { _electron } from "playwright-core";
import { annotate, selectScannedChart } from "./selected-passage.mjs";
import { openDesktopPanel } from "./workbench-panels.mjs";
import { copyFile, mkdir, mkdtemp, readFile, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
const desktop = path.resolve(import.meta.dirname, "..");
const executablePath = await realpath(process.argv[2]);
const temp = await realpath(tmpdir());
const scratch = await mkdtemp(path.join(temp, "drawbridge-live-"));
const folder = path.join(scratch, "Public fixtures");
const profile = path.join(scratch, "profile");
const paperTest = process.argv.includes("--paper");
const followUp = process.argv.includes("--follow-up");
const editTest = process.argv.includes("--edit");
const source = paperTest ? "attention-is-all-you-need-v7.pdf" : "mixed-scan.pdf";
const cheatsheet = "attention.md";
const question = paperTest
  ? "Which mechanism does the selected passage identify? Give one short answer and cite the supplied excerpt."
  : "What is the median return time in seconds in the selected chart? Give the number in digits and cite the supplied image.";
const answersQuestion = paperTest ? text => /attention/i.test(text) : text => /\b21\b/.test(text);
const { ELECTRON_RUN_AS_NODE, ...env } = process.env;
let app;
async function launch() {
  app = await _electron.launch({ executablePath, args: ["--drawbridge-hidden", "--user-data-dir=" + profile], env });
  const page = await app.firstWindow();
  await page.waitForURL("drawbridge://app/index.html", { waitUntil: "domcontentloaded" });
  return page;
}
try {
  await mkdir(folder);
  await copyFile(path.join(desktop, "fixtures/windows/forest/papers", source), path.join(folder, source));
  const setup = await launch();
  await setup.getByRole("button",{name:"Settings"}).click();
  await setup.getByRole("button",{name:"Chat model",exact:true}).click();
  await setup.getByLabel("Provider", { exact: true }).selectOption("deepseek");
  await setup.getByLabel("DeepSeek API key").focus();
  await app.evaluate(async ({ BrowserWindow }, file) => {
    const wc = BrowserWindow.getAllWindows()[0].webContents;
    if (!await wc.executeJavaScript('document.activeElement.matches("#model-key[type=password]")'))
      throw Error("Expected the password field");
    await wc.insertText(process.getBuiltinModule("fs").readFileSync(file, "utf8").trim());
  }, path.resolve(desktop, "../.apikey"));
  await setup.getByRole("button",{name:"Save model"}).click();
  await setup.locator("#model-status").filter({hasText:"DeepSeek Flash is active."}).waitFor();
  const closed = app.waitForEvent("close");
  await app.evaluate(({ app }) => { setImmediate(() => app.exit(0)); });
  await closed;
  const page = await launch();
  page.setDefaultTimeout(15000);
  assert.equal((await page.evaluate(() => window.drawbridge.getModel())).model, "deepseek-flash");
  await app.evaluate(({ dialog, BrowserWindow }, { folder, paperTest, followUp, editTest }) => {
    BrowserWindow.getAllWindows()[0].setContentSize(1280,1000);
    dialog.showOpenDialog = async () => ({ canceled:false, filePaths:[folder] });
    const transport = globalThis.fetch;
    globalThis.liveResult = { requests:0 };
    const maximumRequests = 8 * (1 + Number(followUp)) + (editTest ? 7 : 0);
    globalThis.fetch = async (url, init) => {
      const result = globalThis.liveResult;
      if (url !== "https://api.deepseek.com/chat/completions" || result.requests >= maximumRequests) throw Error("Request outside test scope");
      const body = JSON.parse(init.body);
      const image = init.body.includes("data:image/png;base64,");
      const editing = body.messages.some(m => typeof m.content === "string" && m.content.includes("Return only a JSON array"));
      const clarification = body.messages[0]?.content?.startsWith("Resolve ambiguous citations for Drawbridge");
      const expectedPhrase = paperTest ? "attention mechanisms" : "median return time";
      const expectedEvidence = editing
        ? !image && body.messages.some(m => typeof m.content === "string" && m.content.includes("[Open conversation]"))
        : clarification || image !== paperTest && body.messages.some(m => typeof m.content === "string" && m.content.includes(expectedPhrase));
      if (body.model !== "deepseek-flash" || !expectedEvidence || init.body.includes(JSON.stringify(folder).slice(1, -1))) throw Error("Unexpected evidence");
      result.requests++;
      const start = Date.now();
      const response = await transport(url, init);
      result.status = response.status;
      const data = await response.clone().json();
      result.elapsedMs = Date.now() - start;
      result.usage = Object.fromEntries(Object.entries(data.usage || {}).filter(([,v])=>typeof v === "number"));
      return response;
    };
  }, { folder, paperTest, followUp, editTest });
  const button = name => page.getByRole("button", {name, exact:true});
  await button("Open forest").click();
  await button(source).click();
  console.log("Opened the public fixture forest.");
  const fixtureReader = page.getByRole("region", { name: source, exact: true });
  let passage;
  if (paperTest) {
    await fixtureReader.getByRole("button", { name: "Ask about this document", exact: true }).and(fixtureReader.locator(":enabled")).waitFor();
    const span = fixtureReader.locator(".wb-text-layer span").filter({ hasText: /attention mechanisms/i }).first();
    await span.evaluate(node => {
      const text = node.firstChild;
      const start = text.textContent.toLowerCase().indexOf("attention mechanisms");
      const range = document.createRange();
      range.setStart(text,start); range.setEnd(text,start+"attention mechanisms".length);
      getSelection().removeAllRanges(); getSelection().addRange(range);
    });
    passage = fixtureReader.locator(".wb-active-mark").first();
    await passage.waitFor();
  } else {
    passage = await selectScannedChart(page, fixtureReader);
  }
  await annotate(page, "Explain this", question, passage);
  const answer = page.locator(".wb-history article[data-passage-message]").first();
  const failure = page.locator(".wb-history .wb-reply-status").filter({ hasText: /^Failed \(/ }).first();
  await answer.or(failure).first().waitFor({ timeout: 70000 }).catch(() => {});
  const reached = await answer.isVisible();
  const content = reached ? await answer.textContent() : "";
  const result = await app.evaluate(()=>globalThis.liveResult);
  if (followUp && reached) {
    const input = page.getByRole("textbox",{name:"Question",exact:true});
    await input.fill(paperTest ? "Restate the mechanism in one short sentence." : "Restate the median return time in seconds in one short sentence.");
    await input.press("Enter");
    const next = page.locator(".wb-history article[data-passage-message]").nth(1);
    await next.waitFor({timeout:70000});
    const second = await app.evaluate(()=>globalThis.liveResult);
    console.log(JSON.stringify({followUp:true, ...second}));
    if (second.requests <= result.requests || second.status !== 200 || !answersQuestion(await next.textContent())) process.exitCode = 1;
  }
  const citation = answer.getByRole("button", { name: /^Citation / }).first();
  let returned = false;
  if (await citation.count()) {
    if (await citation.getAttribute("aria-haspopup") === "dialog") {
      const { panel: evidence } = await openDesktopPanel(app, () => citation.click(), "Citation evidence");
      await evidence.getByRole("button", { name: source, exact: true }).first().click();
    } else await citation.click();
    returned = await page.locator(".wb-region-pulsing:visible").first().waitFor({timeout:5000}).then(()=>true,()=>false);
  }
  const correct = answersQuestion(content);
  console.log(JSON.stringify({ ...result, completed: reached, [paperTest ? "correctMechanism" : "correctMedian"]: correct, citationReturnedToSelection: returned }));
  if (!reached || result.status !== 200 || !correct || !returned) process.exitCode = 1;
  if (reached) {
    const title = question.slice(0, 56);
    if (editTest) {
      await page.getByRole("navigation", { name: "Research forest" }).getByRole("button", { name: title, exact: true }).click();
      const composer = page.getByRole("tabpanel", { name: title, exact: true }).getByRole("textbox", { name: "Question", exact: true });
      await composer.fill("/rasterise Attention summary as " + cheatsheet);
      await composer.press("Enter");
      await page.getByRole("button", { name: "Open cheat sheet", exact: true }).click({ timeout: 90_000 });
      const document = page.getByRole("tabpanel", { name: cheatsheet, exact: true });
      const editor = document.getByRole("textbox", { name: "Markdown editor", exact: true });
      await editor.press("Control+Home");
      await editor.press("Shift+End");
      await editor.press("Shift+F10");
      await document.getByRole("menuitem", { name: "Add task", exact: true }).click();
      const request = document.getByRole("textbox", { name: "Edit request", exact: true });
      const heading = (await readFile(path.join(folder, cheatsheet), "utf8")).match(/^# .+$/m)?.[0];
      assert.ok(heading);
      await request.fill(`Make two independent edits. Replace ${JSON.stringify(heading)} with "# Research notes" and replace "Open conversation" with "Source passage". Keep all other text as written.`);
      await request.press("Control+Enter");
      const first = document.getByRole("button", { name: "Accept edit to Passage 1", exact: true });
      await first.waitFor({ timeout: 70000 });
      const second = document.getByRole("button", { name: "Accept edit to Passage 2", exact: true });
      await second.waitFor();
      const editResult = await app.evaluate(() => globalThis.liveResult);
      assert.equal(editResult.status, 200);
      assert.ok(editResult.requests > result.requests);
      await first.click();
      await second.waitFor();
      console.log(JSON.stringify({ edit: true, ...editResult }));
    }
    await app.close(); app = undefined;
    if (editTest) {
      const persisted = await readFile(path.join(folder, cheatsheet), "utf8");
      assert.match(persisted, /^# Research notes\s*$/m);
      assert.match(persisted, /\[Open conversation\]\(drawbridge:chat\/[a-f0-9-]+\)/);
      console.log("Saved only the accepted live edit and retained the cheatsheet’s conversation link.");
    }
    const reopened = await launch();
    await reopened.locator("#resume-forest").click();
    await reopened.getByRole("navigation", { name: "Research forest" }).getByRole("button", { name: title, exact: true }).click();
    const conversation = reopened.getByRole("tabpanel", { name: title, exact: true });
    const saved = conversation.locator("article[data-passage-message]").first();
    assert.equal(await saved.textContent(), content);
    await conversation.getByRole("button", { name: source, exact: true }).click();
    const reader = reopened.getByRole("region", { name: source, exact: true });
    await reader.locator(".wb-active-mark").first().waitFor();
    assert.equal(await reader.getByRole("spinbutton", { name: "Page number" }).inputValue(), paperTest ? "1" : "2");
    console.log("Reopened the saved live reply and returned to its exact source page.");
  }
} finally {
  await app?.close();
  const target = await realpath(scratch);
  if (path.dirname(target)===temp && path.basename(target).startsWith("drawbridge-live-"))
    await rm(target,{recursive:true,force:true,maxRetries:3});
}
