import assert from "node:assert/strict";
import { cp, mkdtemp, mkdir, readFile, realpath, rm, readdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { _electron } from "playwright-core";
import { annotate, selectScannedChart } from "./selected-passage.mjs";

const desktop = path.resolve(import.meta.dirname, "..");
const executablePath = path.resolve(process.argv[2]);
const temp = await realpath(tmpdir());
const scratch = await mkdtemp(path.join(temp, "drawbridge-release-"));
const forest = path.join(scratch, "Research");
const moved = path.join(scratch, "Moved - café");
const sheet = "attention.md";
const paper = "attention-is-all-you-need-v7.pdf";
const scanFile = "mixed-scan.pdf";
const paperNote = "Selected from the original abstract.";
const scanNote = "Chart and median equation.";
const scanQuestion = "Read the scanned chart";
const { ELECTRON_RUN_AS_NODE, ...env } = process.env;
let app, page;
const button = name => page.getByRole("button", { name, exact: true });
async function launch(profile) {
  app = await _electron.launch({ executablePath, args: ["--drawbridge-hidden", "--user-data-dir=" + path.join(scratch, profile)], env });
  page = await app.firstWindow();
  page.setDefaultTimeout(10000);
  await page.waitForURL("drawbridge://app/index.html", { waitUntil: "domcontentloaded" });
  await button("Open forest").waitFor();
}
async function choose(folder) {
  await app.evaluate(({ dialog }, root) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [root] }); }, folder);
  await button("Open forest").click();
  await page.getByRole("heading", { name: path.basename(folder), exact: true }).waitFor();
}
async function select(node, substring) {
  await node.evaluate((element, quote) => {
    const text = document.createTreeWalker(element, NodeFilter.SHOW_TEXT).nextNode();
    const index = text.textContent.toLowerCase().indexOf(quote.toLowerCase());
    if (index < 0) throw new Error("Fixture passage unavailable");
    const range = document.createRange();
    range.setStart(text, index); range.setEnd(text, index + quote.length);
    const selection = window.getSelection();
    selection.removeAllRanges(); selection.addRange(range);
  }, substring);
}
async function submit(question) {
  const panel = page.locator(".wb-chat-panel:visible").last();
  await panel.getByRole("textbox", { name: "Question", exact: true }).fill(question);
  await panel.getByRole("button", { name: "Send question", exact: true }).click();
}
async function visitNote(text) {
  const explorer = page.getByRole("navigation", { name: "Research forest" });
  await explorer.getByRole("button", { name: "Markdown document · " + text, exact: true }).click();
  const returnToSource = page.getByRole("button", { name: "Jump to anchor", exact: true });
  const note = page.locator(".wb-markdown-panel:visible").filter({ has: returnToSource });
  await note.locator(".cm-content").getByText(text, { exact: true }).waitFor();
  await note.getByRole("button", { name: "Jump to anchor", exact: true }).click();
}
try {
  await mkdir(forest);
  for (const file of [paper, scanFile]) {
    await cp(path.join(desktop, "fixtures/windows/forest/papers", file), path.join(forest, file));
  }
  await launch("Clean profile"); await choose(forest);
  await button(paper).click();
  const run = page.locator(".wb-text-layer:visible span").filter({ hasText: /attention mechanisms/i }).first();
  await run.waitFor();
  await button("Ask about this document").click({ trial: true });
  await select(run, "attention mechanisms");
  await annotate(page, "Add Markdown document", paperNote);
  await select(run, "attention mechanisms");
  await annotate(page, "Explain this", "What mechanism does the paper use?");
  const answer = page.locator(".wb-chat-panel:visible article[data-passage-message]").filter({ hasText: /Mock response/ }).first();
  await answer.waitFor();
  await select(answer, "Mock response");
  await annotate(page,"Explain this","What should the cheatsheet cover?");
  await page.locator(".wb-chat-panel:visible").getByText(/Mock response to.*cheatsheet/).first().waitFor();
  await submit("/rasterise Attention summary as " + sheet);
  await button("Open cheat sheet").click();
  await page.getByRole("heading", { name: sheet, exact: true }).waitFor();
  const doc = page.locator(".wb-markdown-panel:visible");
  const editor = doc.getByRole("textbox", { name: "Markdown editor", exact: true });
  await editor.press("Control+Home"); await editor.press("Shift+End");
  const taskMenuItem = doc.getByRole("menuitem", { name: "Add task", exact: true });
  await editor.press("Shift+F10");
  const passage = page.getByRole("menu",{name:"Selected passage"});
  assert.equal(await passage.getByRole("menuitem", { name: "Add Markdown document" }).evaluate(item=>item===document.activeElement),true);
  await page.keyboard.press("ArrowDown");
  assert.equal(await passage.getByRole("menuitem", { name: "Explain this" }).evaluate(item=>item===document.activeElement),true);
  await page.keyboard.press("Escape");
  const firstLine = editor.locator(".cm-line").first();
  await firstLine.click({ button: "right", position: { x: 24, y: 6 } });
  await taskMenuItem.click();
  assert.equal(await doc.locator(".md-context blockquote").textContent(), "# Attention summary");
  await doc.getByRole("textbox", { name: "Edit request" }).fill('Replace "Attention summary" with "Attention notes" and replace "Conversation summary (unverified)" with "Conversation recap".');
  await doc.getByRole("button", { name: "Send", exact: true }).click();
  await doc.getByRole("status").getByText(/Suggested edits in Passage 1 and Passage 2/).waitFor();
  await doc.getByRole("textbox", { name: "Refine the edits" }).fill('Replace "Attention summary" with "Research notes" and replace "Conversation summary (unverified)" with "Research recap".');
  await doc.getByRole("button", { name: "Refine", exact: true }).click();
  await doc.getByText("Research notes", { exact: true }).waitFor();
  await doc.getByRole("button", { name: "Accept edit to Passage 1" }).click();
  await doc.getByRole("status").getByText(/Accepted the edit/).waitFor();
  assert.match(await firstLine.textContent(), /^# Research notes$/);
  await editor.press("Control+z");
  assert.match(await firstLine.textContent(), /^# Attention summary$/);
  await editor.getByText("Conversation summary (unverified)", { exact: true }).scrollIntoViewIfNeeded();
  await editor.getByRole("button", { name: "Accept edit to Passage 2" }).waitFor();
  // Exercise Windows profile encryption and cancellation without contacting an external server.
  await button("Settings").click();
  await button("Chat model").click();
  await page.getByLabel("Provider", { exact: true }).selectOption("deepseek");
  await page.getByLabel("DeepSeek API key").fill("synthetic-release-key");
  await button("Save model").click();
  await page.locator("#model-status").filter({ hasText: /is active\./ }).waitFor();
  await page.keyboard.press("Escape");
  await app.evaluate(() => {
    globalThis.fetch = async (_url, { signal }) => {
      globalThis.releaseCall = "running";
      return new Promise((_resolve, reject) => signal.addEventListener("abort", () => {
        globalThis.releaseCall = "canceled"; reject(new Error("Canceled fixture transport"));
      }, { once: true }));
    };
  });
  await doc.getByRole("textbox", { name: "Refine the edits" }).fill("Refine once more");
  await doc.getByRole("button", { name: "Refine", exact: true }).click();
  for (let tries = 0; tries < 50 && await app.evaluate(() => globalThis.releaseCall) !== "running"; tries++)
    await new Promise(resolve => setTimeout(resolve, 100));
  assert.equal(await app.evaluate(() => globalThis.releaseCall), "running");
  await doc.getByRole("button", { name: "Cancel request" }).click();
  for (let tries = 0; tries < 50 && await app.evaluate(() => globalThis.releaseCall) !== "canceled"; tries++)
    await new Promise(resolve => setTimeout(resolve, 100));
  assert.equal(await app.evaluate(() => globalThis.releaseCall), "canceled");
  await button("Settings").click();
  await page.getByLabel("Provider", { exact: true }).selectOption("mock");
  await button("Save model").click();
  await page.getByText("Local mock is active.", { exact: true }).waitFor();
  await page.keyboard.press("Escape");
  await doc.getByRole("textbox", { name: "Refine the edits" }).fill('Replace "Attention summary" with "Research notes" and replace "Conversation summary (unverified)" with "Research recap".');
  await doc.getByRole("button", { name: "Refine", exact: true }).click();
  await editor.press("Control+Home");
  await editor.getByRole("button", { name: "Accept edit to Passage 1" }).click();
  await doc.getByRole("status").getByText(/Accepted the edit to Passage 1/).waitFor();
  assert.match(await firstLine.textContent(), /^# Research notes$/);
  await doc.getByRole("button", { name: /Open conversation/ }).click();
  await button(sheet).click();
  await editor.press("Control+Home");
  const heading = "# Research notes";
  for (let index = 0; index < heading.length; index++) await editor.press("Shift+ArrowRight");
  assert.equal(await page.evaluate(() => getSelection().toString()), heading);
  await annotate(page, "Explain this", "Study this cheatsheet independently");
  await page.locator(".wb-chat-panel:visible").getByText(/Mock response to.*independently/).first().waitFor();

  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1280, 1000));
  await button(scanFile).click();
  const reader = page.getByRole("region", { name: scanFile, exact: true });
  const chart = await selectScannedChart(page, reader);
  await annotate(page, "Add Markdown document", scanNote, chart);
  await annotate(page, "Explain this", scanQuestion, chart);
  const scanChat = page.getByRole("tabpanel", { name: scanQuestion, exact: true });
  await scanChat.getByText(/mock model cannot interpret the selected page image/i).waitFor();
  await button("Settings").click();
  await page.getByRole("navigation", { name: "Settings pages" }).getByRole("button", { name: "PDF", exact: true }).click();
  await page.getByRole("spinbutton", { name: "Pages after", exact: true }).fill("1");
  await button("Save source context").click();
  await page.getByText("Source context saved.", { exact: true }).waitFor();
  await button("Appearance").click();
  await page.getByLabel("Color theme").selectOption("dark");
  await page.keyboard.press("Escape");
  assert.equal(await page.locator("html").getAttribute("data-theme"), "dark");
  assert.deepEqual(await page.evaluate(() => window.drawbridge.getModel()), { model: "mock", hasKey: true });
  await app.close(); app = undefined;

  const originalProfile = await readdir(path.join(scratch, "Clean profile"));
  assert.ok(originalProfile.includes("provider.json") && originalProfile.some(file => file.endsWith(".layout.json")));
  await cp(forest, moved, { recursive: true });
  const transferred = await readdir(moved, { recursive: true });
  assert.ok(!transferred.some(file => /(?:^|[/\\])(?:provider|recent-forest)\.json$|\.layout\.json$/.test(file)));
  const screenshots = path.join(".meta", "image-store");
  const images = (await readdir(path.join(forest, screenshots))).filter(file => file.endsWith(".png"));
  assert.ok(images.length > 0);
  for (const file of images) {
    assert.deepEqual(await readFile(path.join(moved, screenshots, file)), await readFile(path.join(forest, screenshots, file)));
  }
  const manifest = JSON.parse(await readFile(path.join(moved, ".meta/forest.json"), "utf8"));
  assert.equal(manifest.trees.filter(tree => tree.root.kind === "markdown").length, 1);
  assert.deepEqual(manifest.settings.pageWindow, { before: 0, after: 1 });
  const savedCheatsheet = await readFile(path.join(moved, sheet), "utf8");
  assert.match(savedCheatsheet, /^# Research notes/);
  assert.match(savedCheatsheet, /^## Conversation summary \(unverified\)$/m);
  assert.doesNotMatch(savedCheatsheet, /^## Saved source$/m);
  await launch("Second clean profile"); await choose(moved);
  assert.deepEqual(await page.evaluate(() => window.drawbridge.getModel()), { model: "mock", hasKey: false });
  assert.equal(await page.locator("html").getAttribute("data-theme"), "light");
  assert.equal(await page.getByRole("tab", { name: scanQuestion, exact: true }).count(), 0);
  await visitNote(paperNote);
  await page.locator(".wb-reader-mark.wb-active-mark:visible").first().waitFor();
  await visitNote(scanNote);
  const movedReader = page.getByRole("region", { name: scanFile, exact: true });
  await movedReader.locator(".wb-active-mark").first().waitFor();
  assert.equal(await movedReader.getByRole("spinbutton", { name: "Page number" }).inputValue(), "2");
  await button("Search").click();
  const search = page.getByRole("tabpanel", { name: "Search", exact: true });
  await search.getByLabel("Match type").selectOption("Opening question");
  await search.getByRole("searchbox").fill(scanQuestion);
  await search.getByRole("button", { name: "Opening question · " + scanQuestion, exact: true }).click();
  const movedScanChat = page.getByRole("tabpanel", { name: scanQuestion, exact: true });
  await movedScanChat.getByText(/mock model cannot interpret the selected page image/i).waitFor();
  await page.waitForFunction(question => getSelection()?.toString() === question, scanQuestion);
  await button("Settings").click();
  await page.getByRole("navigation", { name: "Settings pages" }).getByRole("button", { name: "PDF", exact: true }).click();
  assert.equal(await page.getByRole("spinbutton", { name: "Pages after", exact: true }).inputValue(), "1");
  await page.keyboard.press("Escape");
  console.log(`Copied forest passed on one Windows installation: notes and exact search jump, ${images.length} byte-identical PNG(s), portable source context and separate app profile.`);
  if (process.argv.includes("--export-forest")) {
    const release = path.join(desktop, "release");
    await mkdir(release, { recursive: true });
    const transfer = await mkdtemp(path.join(release, "Portable-forest-"));
    await cp(forest, transfer, { recursive: true });
    console.log("Exported the public-fixture forest for the second-machine check to " + transfer);
  }
  await button(sheet).click();
  await page.getByRole("button", { name: /Open conversation/ }).click();
  await page.locator(".wb-chat-panel:visible").getByText(/Mock response to.*cheatsheet/).first().waitFor();
  await page.getByRole("tabpanel", { name: "What should the cheatsheet cover?", exact: true })
    .getByRole("button", { name: "Jump to anchor", exact: true }).click();
  await page.waitForFunction(() => getSelection()?.toString() === "Mock response");
  await page.getByRole("tabpanel", { name: "What mechanism does the paper use?", exact: true })
    .getByRole("button", { name: "Jump to anchor", exact: true }).click();
  await page.locator(".wb-reader-mark.wb-active-mark:visible").first().waitFor();
  const second = await _electron.launch({ executablePath, args: ["--drawbridge-hidden", "--user-data-dir=" + path.join(scratch, "Concurrent profile")], env });
  try {
    const other = await second.firstWindow();
    await other.waitForURL("drawbridge://app/index.html", { waitUntil: "domcontentloaded" });
    await second.evaluate(({ dialog }, dir) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [dir] }); }, moved);
    await other.getByRole("button", { name: "Open forest" }).click();
    await other.getByText(/already open in another Drawbridge process/).waitFor();
  } finally { await second.close(); }
  await button(sheet).click();
  const conflictFile = path.join(moved, sheet);
  await writeFile(conflictFile, "External document revision", "utf8");
  const movedEditor = page.locator(".wb-markdown-panel:visible").getByRole("textbox", { name: "Markdown editor", exact: true });
  await movedEditor.press("Control+End"); await movedEditor.press("End"); await movedEditor.press("x");
  await page.getByRole("status").getByText(/Your draft was saved in/).waitFor();
  assert.equal(await readFile(conflictFile, "utf8"), "External document revision");
  const recoveryFile = (await readdir(moved)).find(name => name.startsWith("attention.recovered-"));
  assert.ok(recoveryFile);
  assert.match(await readFile(path.join(moved, recoveryFile), "utf8"), /x$/);
  await button("Settings").click();
  await button("Chat model").click();
  await page.getByLabel("Provider", { exact: true }).selectOption("deepseek");
  await page.getByLabel("DeepSeek API key").fill("synthetic-interruption-key");
  await button("Save model").click();
  await page.locator("#model-status").filter({ hasText: /is active\./ }).waitFor();
  await page.keyboard.press("Escape");
  await app.evaluate(({ dialog }) => {
    globalThis.fetch = () => { globalThis.fixtureRequestStarted = true; return new Promise(() => {}); };
    dialog.showMessageBox = async () => { globalThis.closePromptSeen = true; return { response: 0 }; };
  });
  await button("New chat").click();
  await submit("Interrupt this fixture");
  for (let tries = 0; tries < 60 && !await app.evaluate(() => globalThis.fixtureRequestStarted); tries++)
    await new Promise(resolve => setTimeout(resolve, 100));
  assert.ok(await app.evaluate(() => globalThis.fixtureRequestStarted));
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close());
  for (let tries = 0; tries < 60 && !await app.evaluate(() => globalThis.closePromptSeen); tries++)
    await new Promise(resolve => setTimeout(resolve, 100));
  assert.ok(await app.evaluate(() => globalThis.closePromptSeen));
  const pid = await app.evaluate(() => process.pid);
  assert.notEqual(pid, process.pid);
  process.kill(pid, "SIGKILL");
  for (let tries = 0; tries < 50; tries++) {
    try { process.kill(pid, 0); } catch { break; }
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  app = undefined;
  await launch("Second clean profile");
  await page.locator("#resume-forest").click();
  await button("Interrupt this fixture").click();
  await page.getByText("interrupted", { exact: true }).waitFor();
  await button("Settings").click();
  await button("Chat model").click();
  await page.getByLabel("Provider", { exact: true }).selectOption("mock");
  await button("Save model").click();
  await page.locator("#model-status").filter({ hasText: /is active\./ }).waitFor();
  await page.keyboard.press("Escape");
  await button("Retry").click();
  await page.locator(".wb-chat-panel:visible").getByText(/Mock response to.*Interrupt this fixture/).first().waitFor();
  console.log("Normal close prompted, force-terminated request recovered as interrupted and retried in place.");
  console.log("Concurrent forest writer refused; external file and reader draft both recovered.");
  console.log("Packaged build passed public PDF → note → question → branch → cheatsheet → refined edits → undo → new tree → copied forest and source link.");
} catch (error) {
  console.error(error);
  console.error((await page?.locator("body").innerText())?.slice(-4000));
  if (app) {
    const pid = await app.evaluate(() => process.pid).catch(() => null);
    if (pid && pid !== process.pid) process.kill(pid, "SIGKILL");
  }
  app = undefined;
  throw error;
} finally {
  await app?.close();
  const target = await realpath(scratch);
  if (path.dirname(target) === temp && path.basename(target).startsWith("drawbridge-release-")) await rm(target, { recursive: true, force: true, maxRetries: 4 });
}
