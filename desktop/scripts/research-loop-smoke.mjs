import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdtempSync, realpathSync, rmSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { _electron } from "playwright-core";
import { annotate, selectScannedChart } from "./selected-passage.mjs";
import { checkDesktopPanelGeometry, closeDesktopPanel, detachDockedPanel, dockDesktopPanel, openDesktopPanel } from "./workbench-panels.mjs";

const temp = realpathSync(tmpdir());
const profile = mkdtempSync(path.join(temp, "drawbridge-reader-"));
const folder = path.join(profile, "Selected papers");
const desktop = path.resolve(import.meta.dirname, "..");
const candidate = process.argv.slice(2).find(arg=>!arg.startsWith("--"));
const packaged = candidate ? realpathSync(candidate) : undefined;
cpSync(path.join(desktop, "fixtures/windows/forest"), folder, { recursive: true });
const mdPath=path.join(folder,"notes","z-links.md");
const markdownQuote="Return to the saved passage.";
const targetLine="Second experiment with a different source. "+markdownQuote+" Afterward, inspect the reading record.";
const mdContents=["# Navigation fixture","", "A different lead. "+markdownQuote+" The first experimental condition.", "", targetLine,
  "", "[Open source PDF](../papers/two-columns.pdf)"].join("\n");
writeFileSync(mdPath,mdContents);
// This font explicitly maps byte 01 to U+FB01, the fi ligature.
const textStream="BT /F1 24 Tf 42 140 Td (of\\001ce) Tj ET";
const cmap="/CIDInit /ProcSet findresource begin 12 dict begin begincmap /CMapName /Ligature def /CMapType 2 def 1 begincodespacerange <00> <FF> endcodespacerange 1 beginbfchar <01> <FB01> endbfchar 2 beginbfrange <20> <7E> <0020> <A0> <FF> <00A0> endbfrange endcmap CMapName currentdict /CMap defineresource pop end end";
const objects=["<< /Type /Catalog /Pages 2 0 R >>","<< /Type /Pages /Count 1 /Kids [3 0 R] >>",
  "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 320 200] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
  "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding << /Type /Encoding /BaseEncoding /WinAnsiEncoding /Differences [1 /fi] >> /ToUnicode 6 0 R >>",
  ...[textStream,cmap].map(value=>"<< /Length "+value.length+" >>\nstream\n"+value+"\nendstream")];
let ligaturePdf="%PDF-1.4\n";
const offsets=["0000000000 65535 f "];
for(const [i,obj] of objects.entries()) {
  offsets.push(String(ligaturePdf.length).padStart(10,"0")+" 00000 n ");
  ligaturePdf+=(i+1)+" 0 obj\n"+obj+"\nendobj\n";
}
const xref=ligaturePdf.length;
ligaturePdf+="xref\n0 7\n"+offsets.join("\n")+"\ntrailer\n<< /Size 7 /Root 1 0 R >>\nstartxref\n"+xref+"\n%%EOF\n";
writeFileSync(path.join(folder,"papers","ligature.pdf"),ligaturePdf,"ascii");
const { ELECTRON_RUN_AS_NODE, ...env } = process.env;
let app;
const errors = [];
async function launch() {
  const args = ["--drawbridge-hidden", "--user-data-dir=" + profile];
  if (!packaged) args.unshift(desktop);
  app = await _electron.launch({ executablePath: packaged ?? process.execPath, args, env });
  const page = await app.firstWindow();
  page.setDefaultTimeout(7000);
  page.on("pageerror", error => errors.push(String(error)));
  await page.waitForFunction(() => document.querySelector("#active-model")?.textContent.trim());
  return page;
}
function button(page, name) { return page.getByRole("button", { name, exact:true }); }
async function completedAttempt(page, sessionId, chat) {
  const expires = Date.now() + 12000;
  while (Date.now() < expires) {
    const attempt = await page.evaluate(async ({ sessionId, chat }) =>
      (await window.drawbridge.readChat(sessionId, chat)).turns.at(-1).attempt, { sessionId, chat });
    if (attempt.status === "completed") return attempt;
    if (!["queued", "running"].includes(attempt.status)) throw new Error(`Fixture request ended with ${attempt.status}`);
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error("Timed out waiting for the fixture reply");
}
async function verifyPdfWheel(page) {
  const reader = page.getByRole("region", { name: "papers/mixed-scan.pdf", exact: true });
  const zoom = reader.getByLabel("Zoom", { exact: true });
  const pageNumber = reader.getByLabel("Page number", { exact: true });
  const mode = reader.getByLabel("Mouse wheel behavior", { exact: true });
  const scroll = reader.locator(".wb-reader-scroll");
  const ready = () => reader.locator('button[aria-label="Ask about source"]:enabled').waitFor();
  await ready();
  await zoom.selectOption("2");
  await ready();
  await scroll.hover();
  await page.mouse.wheel(0, 120);
  await page.waitForFunction(() => document.querySelector('[aria-label="papers/mixed-scan.pdf"] .wb-reader-scroll')?.scrollTop > 0);
  assert.equal(await pageNumber.inputValue(), "1");
  async function zoomInAndOut(expectedPage) {
    await scroll.hover();
    await page.keyboard.down("Control");
    try {
      await page.mouse.wheel(0, -120);
      await page.waitForFunction(() => document.querySelector('[aria-label="papers/mixed-scan.pdf"] [aria-label="Zoom"]').value === "3");
      await ready();
      assert.equal(await zoom.inputValue(), "3");
      assert.equal(await pageNumber.inputValue(), expectedPage);
      await page.mouse.wheel(0, 120);
      await page.waitForFunction(() => document.querySelector('[aria-label="papers/mixed-scan.pdf"] [aria-label="Zoom"]').value === "2");
      await ready();
      assert.equal(await zoom.inputValue(), "2");
      assert.equal(await pageNumber.inputValue(), expectedPage);
    } finally { await page.keyboard.up("Control"); }
  }
  await zoomInAndOut("1");
  await mode.selectOption("pages");
  await scroll.hover();
  await page.mouse.wheel(0, 120);
  await reader.getByRole("img", { name: "papers/mixed-scan.pdf, page 2" }).waitFor();
  await ready();
  await zoomInAndOut("2");
  await page.mouse.wheel(0, -120);
  await reader.getByRole("img", { name: "papers/mixed-scan.pdf, page 1" }).waitFor();
  assert.equal(await pageNumber.inputValue(), "1");
}
async function verifyRootContext(page) {
  const seeded = await page.evaluate(async () => {
    const host = window.drawbridge;
    const { sessionId, forest } = await host.restoreForest();
    const pdf = forest.resources.find(file => file.relativePath === "papers/mixed-scan.pdf").resourceId;
    const markdown = forest.resources.find(file => file.relativePath === "notes/reading-drift.md").resourceId;
    const receipt = await host.ask(sessionId, null, "Root discussion for scope testing");
    return { sessionId, pdf, markdown, chat: receipt.chatId };
  });
  const completed = chat => completedAttempt(page, seeded.sessionId, chat);
  const original = await completed(seeded.chat);
  await button(page, "Appearance settings").click();
  const settings = page.getByRole("navigation", { name: "Settings pages" });
  await button(settings, "PDF").click();
  const root = page.getByRole("region", { name: "PDF", exact: true }).getByLabel("Root node", { exact: true });
  const scope = page.locator(".root-source-settings:visible").getByLabel("Scope", { exact: true });
  await root.selectOption({ label: "papers/mixed-scan.pdf" });
  await scope.selectOption("range");
  const start = page.getByLabel("Start page", { exact: true });
  const end = page.getByLabel("End page", { exact: true });
  const save = button(page, "Save root scope");
  await end.locator('xpath=self::*[@max="2"]').waitFor();
  await assert.rejects(page.evaluate(({ sessionId, pdf }) => window.drawbridge.setPdfSourceContext(sessionId, pdf, { kind: "pdf", from: 1, to: 3 }), seeded), /End page must be 2/);
  await start.fill("2");
  await end.fill("2");
  await save.click();
  await page.getByText("Root scope saved.", { exact: true }).waitFor();
  await root.selectOption({ label: "papers/two-columns.pdf" });
  assert.equal(await scope.inputValue(), "page-window");
  await button(settings, "Markdown").click();
  await page.getByText("The whole Markdown file will be sent as context for Markdown roots.", { exact: true }).waitFor();
  await button(settings, "Conversation").click();
  await page.locator(".root-source-settings:visible").getByLabel("Root node", { exact: true })
    .selectOption({ label: "Root discussion for scope testing" });
  assert.equal(await scope.inputValue(), "default");
  await scope.selectOption("selected-message");
  await save.click();
  await page.getByText("Root scope saved.", { exact: true }).waitFor();
  await page.keyboard.press("Escape");
  const quote = original.answer.text.slice(0, 13);
  const branchReceipt = await page.evaluate(async ({ seeded, answer, quote }) => {
    const { sessionId, chat } = seeded;
    const host = window.drawbridge;
    return host.askTarget(sessionId, { kind: "branch", anchor: { version: 1, kind: "chat-text", chatId: chat,
      messageId: answer.id, revision: answer.revision, text: { from: 0, to: quote.length, quote, prefix: "", suffix: "" } } }, "Check the selected bubble");
  }, { seeded, answer: original.answer, quote });
  const branch = await completed(branchReceipt.chatId);
  assert.deepEqual(branch.requests[0].body.messages.map(message => message.role), ["assistant", "user"]);
  assert.ok(branch.requests[0].body.messages[0].text.startsWith(`<focus>${quote}</focus>`));
  const pdfChat = await page.evaluate(({ sessionId, pdf }) => window.drawbridge.ask(sessionId, pdf, "Check the configured PDF page"), seeded);
  const pdf = await completed(pdfChat.chatId);
  assert.deepEqual(pdf.requests[0].body.evidence, []);
  assert.deepEqual(pdf.evidence.skipped, ["papers/mixed-scan.pdf p. 2 (no text layer)"]);
  const markdownChat = await page.evaluate(({ sessionId, markdown }) => window.drawbridge.ask(sessionId, markdown, "Check the whole Markdown file"), seeded);
  const markdown = await completed(markdownChat.chatId);
  const { content } = await page.evaluate(({ sessionId, markdown }) => window.drawbridge.readResource(sessionId, markdown), seeded);
  assert.equal(markdown.requests[0].body.evidence[0].text, content);
}

async function verifyToolSettings(page) {
  await button(page, "Appearance settings").click();
  const settings = page.getByRole("navigation", { name: "Settings pages" });
  const web = page.getByRole("checkbox", { name: "Search the web", exact: true });
  await button(settings, "Markdown").click();
  await web.uncheck();
  await page.getByText("Tool preference saved.", { exact: true }).waitFor();
  const info = button(page, "About Search the web");
  const docs = await openDesktopPanel(app, () => info.click(), "Documentation");
  await docs.panel.getByRole("heading", { name: "How it is called" }).waitFor();
  await button(docs.panel, "Raw JSON").click();
  const schema = JSON.parse(await docs.panel.locator(".wb-verbatim").textContent());
  assert.deepEqual(schema.anyOf[0].properties.tools.prefixItems.map(item => item.properties.type.const), ["deepseek_web_search", "deepseek_read_url"]);
  const closed = docs.page.waitForEvent("close");
  await button(docs.panel, "Close").click();
  await closed;
  if (!await settings.isVisible()) await button(page, "Appearance settings").click();
  for (const kind of ["PDF", "Conversation"]) {
    await button(settings, kind).click();
    assert.ok(await web.isChecked());
  }
  await page.keyboard.press("Escape");
  const { sessionId, forest } = await page.evaluate(() => window.drawbridge.restoreForest());
  for (const kind of ["markdown", "pdf", "chat"]) {
    const id = kind === "chat" ? null : forest.resources.find(file => file.kind === kind).resourceId;
    const receipt = await page.evaluate(({ sessionId, id, kind }) => window.drawbridge.ask(sessionId, id, `Check ${kind} tools`), { sessionId, id, kind });
    const attempt = await completedAttempt(page, sessionId, receipt.chatId);
    const research = attempt.requests[0].body.research;
    assert.equal(research.kind, kind);
    assert.equal(research.tools.includes("web_search"), kind !== "markdown");
  }
}

async function verifyDocumentation(page) {
  const docs = await openDesktopPanel(app, () => button(page, "Documentation").click(), "Documentation");
  const navigation = docs.panel.getByRole("navigation", { name: "Documentation pages" });
  const search = navigation.getByRole("searchbox", { name: "Search documentation" });
  const tools = navigation.getByRole("region", { name: "Tools", exact: true });
  const guide = navigation.getByRole("region", { name: "User guide", exact: true });
  await button(guide, "Workbench controls").click();
  await docs.panel.getByRole("article").getByRole("heading", { name: "Workbench controls", exact: true }).waitFor();
  const labels = await tools.getByRole("button").allTextContents();
  assert.ok(labels.length >= 4);
  const schemas = new Map();
  async function rawSchema(panel) {
    await button(panel, "Raw JSON").click();
    return JSON.parse(await panel.locator(".wb-verbatim").textContent());
  }
  for (const label of labels) {
    await button(tools, label).click();
    assert.equal(await button(tools, label).getAttribute("aria-current"), "page");
    const schema = await rawSchema(docs.panel);
    assert.ok(typeof schema === "object");
    schemas.set(label, schema);
    await search.fill(label);
    await button(tools, label).click();
    assert.deepEqual(await rawSchema(docs.panel), schema);
    await search.clear();
  }
  await search.fill("no_such_drawbridge_tool");
  await navigation.getByRole("status").getByText("No matching pages.", { exact: true }).waitFor();
  await search.clear();

  await button(page, "Views").click();
  await page.getByRole("menuitem", { name: "Documentation", exact: true }).click();
  assert.equal(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length), 2);
  const docked = await dockDesktopPanel(app, page, docs.page, docs.panel, "Documentation");
  assert.equal(await docked.getByRole("article").getByRole("heading").first().textContent(), labels.at(-1));
  await button(docked, "Close").click();

  const settings = page.getByRole("navigation", { name: "Settings pages" });
  for (const [label, schema] of schemas) {
    if (!await settings.isVisible()) await button(page, "Appearance settings").click();
    let info;
    for (const kind of ["Markdown", "PDF", "Conversation"]) {
      await button(settings, kind).click();
      const candidate = button(page, `About ${label}`);
      if (await candidate.isVisible()) { info = candidate; break; }
    }
    assert.ok(info, `Missing Settings information button for ${label}`);
    const opened = await openDesktopPanel(app, () => info.click(), "Documentation");
    await opened.panel.getByRole("article").getByRole("heading", { name: label, exact: true }).waitFor();
    assert.deepEqual(await rawSchema(opened.panel), schema);
    await closeDesktopPanel(opened.panel);
  }
}
async function verifyIconTooltips(page) {
  const tooltip = page.locator(".db-icon-tooltip:popover-open");
  const bookmark = button(page, "Bookmark page");
  await bookmark.hover();
  await tooltip.filter({ hasText: /^Bookmark page$/ }).waitFor();
  await bookmark.click();
  await tooltip.filter({ hasText: /^Remove page bookmark$/ }).waitFor();
  assert.equal(await bookmark.getAttribute("aria-pressed"), "true");
  await bookmark.click();
  assert.equal(await bookmark.getAttribute("aria-pressed"), "false");
  await page.mouse.move(1, 1);
  await page.getByLabel("Zoom", { exact: true }).focus();
  await page.keyboard.press("Tab");
  await tooltip.filter({ hasText: /^Bookmark page$/ }).waitFor();
  await page.keyboard.press("Escape");
  await tooltip.waitFor({ state: "hidden" });
  assert.ok(await bookmark.evaluate(node => node === document.activeElement));

  const tabClose = page.getByRole("tab", { name: "two-columns.pdf", exact: true }).locator(".dv-default-tab-action");
  await tabClose.hover();
  assert.equal(await tooltip.textContent(), await tabClose.getAttribute("aria-label"));

  await button(page, "Appearance settings").click();
  await page.getByLabel("Color theme").selectOption("dark");
  await button(page, "Chat model").click();
  await button(page, "Save model").hover();
  await tooltip.filter({ hasText: /^Save model$/ }).waitFor();
  await page.keyboard.press("Escape");

  await button(page, "Search").click();
  const search = page.getByRole("dialog", { name: "Search", exact: true });
  const close = button(search, "Close Search");
  await close.hover();
  await search.locator(".db-icon-tooltip:popover-open").filter({ hasText: /^Close Search$/ }).waitFor();
  await close.click();
  await search.waitFor({ state: "hidden" });
}
async function verifyRegionContext(page, scan) {
  await page.keyboard.press("Shift+F10");
  const menu = page.getByRole("menu", { name: "Selected passage" });
  assert.equal(await menu.getByRole("menuitem", { name: "Add note" }).evaluate(node => node === document.activeElement), true);
  await page.keyboard.press("ArrowDown");
  assert.equal(await menu.getByRole("menuitem", { name: "Explain this" }).evaluate(node => node === document.activeElement), true);
  await page.keyboard.press("Escape");
  assert.equal(await scan.locator(".wb-reader-page").evaluate(node => node === document.activeElement), true);
}
async function send(page, question) {
  await page.getByRole("textbox", {name:"Question",exact:true}).fill(question);
  await button(page,"Send question").click();
  await page.locator(".wb-history:visible").getByText("Mock response to “"+question+"”.",{exact:false}).waitFor();
}
async function selectText(locator, start, length) {
  return locator.evaluate((node, bounds) => {
    const text = document.createTreeWalker(node, NodeFilter.SHOW_TEXT).nextNode();
    const range = document.createRange();
    range.setStart(text,bounds.start); range.setEnd(text,Math.min(text.length,bounds.start + bounds.length));
    const selection = window.getSelection(); selection.removeAllRanges(); selection.addRange(range);
    return range.toString();
  }, {start,length});
}
async function selectPhrase(layer, phrase) {
  return layer.evaluate((node, phrase) => {
    const from = node.textContent.indexOf(phrase);
    if (from < 0) throw new Error("Could not find " + phrase);
    const range = document.createRange(), walk=document.createTreeWalker(node,NodeFilter.SHOW_TEXT);
    let position=0, started=false;
    for(let text=walk.nextNode();text;text=walk.nextNode()) {
      const end=position+text.length;
      if(!started && from<end) {range.setStart(text,from-position);started=true;}
      if(started && from+phrase.length<=end) {range.setEnd(text,from+phrase.length-position);break;}
      position=end;
    }
    const selection=getSelection(); selection.removeAllRanges(); selection.addRange(range);
    return selection.toString();
  },phrase);
}
async function size(page, key, dimension) {
  const workspace = page.getByRole("region",{name:"Forest workbench",exact:true});
  const measure = () => page.locator(".dv-groupview.dv-active-group").boundingBox();
  const before = (await measure())[dimension];
  await workspace.getByRole("button",{name:"Explorer",exact:true}).focus(); await page.keyboard.press("Alt+Shift+" + key);
  await page.waitForFunction(({before,dimension}) => Math.abs(document.querySelector(".dv-groupview.dv-active-group").getBoundingClientRect()[dimension] - before) > 3, {before,dimension});
  return (await measure())[dimension];
}
async function verifyBackground(page) {
  await button(page,"New chat").click();
  const draft=page.getByRole("tabpanel",{name:"New chat",exact:true});
  const background="Continue reading during this answer";
  await draft.getByRole("textbox",{name:"Question"}).fill(background);
  await button(draft,"Send question").evaluate(send=>{
    send.click();
    // Switch before the asynchronous job receipt can arrive, even on fast hosts.
    document.querySelector('.wb-tree-item[aria-label="two-columns.pdf"]').click();
    if (!document.activeElement.closest(".wb-paper-panel")) throw new Error("The requested reader did not receive focus on opening.");
    document.activeElement.setAttribute("data-background-focus-probe","true");
  });
  const unread=page.locator(".wb-tree-item[data-unread]").filter({hasText:background});
  await unread.waitFor();
  assert.equal(await page.locator(".dv-active-group .wb-paper-panel").getAttribute("aria-label"),"papers/two-columns.pdf");
  assert.equal(await page.evaluate(()=>document.activeElement.getAttribute("data-background-focus-probe")),"true");
  await unread.click();
  await page.locator(".wb-history:visible").getByText(/Mock response to “Continue reading/).waitFor();
  assert.equal(await unread.count(),0);

}
async function verifyExplorerPanel(page) {
  const title = "File Explorer";
  const panel = page.getByRole("dialog", { name: title, exact: true });
  const toggle = button(page, "Explorer");
  const selected = button(panel, "two-columns.pdf");
  assert.equal(await panel.getAttribute("data-edge"), "left");
  assert.equal(await selected.getAttribute("aria-current"), "page");
  const notes = panel.locator('details[data-folder-path="notes"] > summary');
  await notes.click();
  assert.equal(await notes.evaluate(node => node.parentElement.open), false);
  await selected.focus();

  const { page: detachedPage, panel: detached } = await detachDockedPanel(app, page, panel, title);
  detachedPage.on("pageerror", error => errors.push(String(error)));
  await panel.waitFor({ state: "detached" });
  const detachedSelected = button(detached, "two-columns.pdf");
  assert.equal(await detachedSelected.getAttribute("aria-current"), "page");
  assert.equal(await detachedSelected.evaluate(node => node.ownerDocument.activeElement === node), true);
  const detachedNotes = detached.locator('details[data-folder-path="notes"] > summary');
  assert.equal(await detachedNotes.evaluate(node => node.parentElement.open), false);
  await checkDesktopPanelGeometry(app, detachedPage, detached, { dx: -35 });
  await detachedNotes.click();
  const markdown = button(detached, "reading-drift.md");
  await markdown.click();
  const documentTab = page.getByRole("tab", { name: "reading-drift.md", exact: true });
  assert.equal(await documentTab.getAttribute("aria-selected"), "true");
  assert.equal(await markdown.getAttribute("aria-current"), "page");

  await markdown.focus();
  await markdown.press("Shift+F10");
  const menu = detachedPage.getByRole("menu", { name: "Explorer actions", exact: true });
  await menu.getByRole("menuitem", { name: "Add folder", exact: true }).press("End");
  const remove = menu.getByRole("menuitem", { name: "Delete file", exact: true });
  assert.equal(await remove.evaluate(node => node.ownerDocument.activeElement === node), true);
  await remove.press("Escape");
  assert.equal(await markdown.evaluate(node => node.ownerDocument.activeElement === node), true);
  await markdown.press("Shift+F10");
  await menu.getByRole("menuitem", { name: "Rename file", exact: true }).click();
  const rename = detachedPage.getByRole("dialog", { name: "Rename file", exact: true });
  assert.equal(await rename.getByLabel("File name").inputValue(), "reading-drift.md");
  assert.equal(await rename.getByLabel("File name").evaluate(node => node.ownerDocument.activeElement === node), true);
  await button(rename, "Cancel").click();
  await rename.waitFor({ state: "hidden" });
  assert.equal(await markdown.evaluate(node => node.ownerDocument.activeElement === node), true);

  const papers = detached.locator('details[data-folder-path="papers"] > summary');
  const dataTransfer = await detachedPage.evaluateHandle(() => new DataTransfer());
  try {
    await markdown.dispatchEvent("dragstart", { dataTransfer });
    await papers.dispatchEvent("dragover", { dataTransfer });
    await papers.dispatchEvent("drop", { dataTransfer });
  } finally { await dataTransfer.dispose(); }
  await detached.locator('[title="papers/reading-drift.md"]').waitFor();
  assert.ok(existsSync(path.join(folder, "papers", "reading-drift.md")));
  assert.equal(await markdown.getAttribute("aria-current"), "page");
  assert.equal(await markdown.evaluate(node => node.ownerDocument.activeElement === node), true);

  const docked = await dockDesktopPanel(app, page, detachedPage, detached, title, "left");
  assert.equal(await button(docked, "reading-drift.md").getAttribute("aria-current"), "page");
  await button(docked, "two-columns.pdf").click();
  assert.equal(await button(docked, "two-columns.pdf").getAttribute("aria-current"), "page");
  await button(docked, "Close").click();
  assert.equal(await toggle.getAttribute("aria-expanded"), "false");
}

async function verifyViewsMenu(page) {
  const title = "File Explorer";
  const trigger = button(page.locator(".app-header"), "Views");
  const menu = page.getByRole("menu", { name: "Views", exact: true });
  const item = menu.getByRole("menuitem", { name: title, exact: true });
  const docked = page.getByRole("dialog", { name: title, exact: true });
  const selected = "two-columns.pdf";
  async function showExplorer() {
    await trigger.click();
    await item.click();
    await menu.waitFor({ state: "hidden" });
  }
  async function checkDocked() {
    await docked.waitFor();
    assert.equal(await docked.count(), 1);
    assert.equal(await docked.getAttribute("data-edge"), "left");
    assert.equal(await docked.evaluate(node => node.ownerDocument.activeElement === node), true);
    assert.equal(await button(docked, selected).getAttribute("aria-current"), "page");
  }

  await trigger.press("Enter");
  await item.waitFor();
  await page.waitForFunction(() => document.activeElement?.getAttribute("role") === "menuitem");
  assert.equal(await trigger.getAttribute("aria-expanded"), "true");
  await page.keyboard.press("Escape");
  await menu.waitFor({ state: "hidden" });
  assert.equal(await trigger.evaluate(node => node.ownerDocument.activeElement === node), true);
  await showExplorer();
  await checkDocked();
  assert.equal(app.windows().length, 1);

  await button(docked, "Close").click();
  await docked.waitFor({ state: "detached" });
  await showExplorer();
  await checkDocked();

  const { page: child, panel: detached } = await detachDockedPanel(app, page, docked, title);
  child.on("pageerror", error => errors.push(String(error)));
  const native = await app.browserWindow(child);
  try {
    await native.evaluate(window => {
      const focus = window.focus.bind(window);
      window.focusedFromViews = false;
      window.focus = () => { window.focusedFromViews = true; focus(); };
    });
    await button(detached, selected).focus();
    await showExplorer();
    assert.equal(await detached.evaluate(node => node.ownerDocument.activeElement === node), true);
    assert.equal(await native.evaluate(window => window.focusedFromViews), true);
    assert.equal(app.windows().length, 2);
    assert.equal(await docked.count(), 0);
    assert.equal(await button(detached, selected).getAttribute("aria-current"), "page");
    const closed = child.waitForEvent("close");
    await native.evaluate(window => window.close());
    await closed;
  } finally { await native.dispose(); }
  await page.waitForFunction(() => document.querySelector('button[aria-label="Explorer"]')?.getAttribute("aria-expanded") === "false");
  await showExplorer();
  await checkDocked();
  assert.equal(app.windows().length, 1);
}

async function verifyPanelCollapse(page) {
  const title = "File Explorer";
  const panel = page.getByRole("dialog", { name: title, exact: true });
  const layout = page.locator(".wb-panel-layout:visible");
  const collapse = button(panel, "Collapse " + title);
  const tab = button(panel, "Expand " + title);
  const tree = panel.getByRole("navigation", { name: "Research forest", exact: true });
  const scrollable = panel.getByRole("complementary", { name: "Explorer", exact: true });
  const original = await tree.elementHandle();
  const summary = tree.locator('details[data-folder-path="notes"] > summary');
  const view = ["left", "right", "top", "bottom"];
  async function verifyCompactHeader(panel) {
    const result = await panel.evaluate(node => {
      const previous = node.style.getPropertyValue("--wb-panel-size");
      node.style.setProperty("--wb-panel-size", "110px");
      const { left, right, width } = node.getBoundingClientRect();
      const controls = Array.from(node.querySelectorAll(".wb-panel-header-actions button"), control => {
        const rect = control.getBoundingClientRect();
        return rect.left >= left && rect.right <= right;
      });
      if (previous) node.style.setProperty("--wb-panel-size", previous);
      else node.style.removeProperty("--wb-panel-size");
      return { width, controls };
    });
    assert.equal(result.width, 110);
    assert.deepEqual(result.controls, [true, true, true, true]);
  }
  async function drag(handle, x, y) {
    const { x: left, y: top, width, height } = await handle.boundingBox();
    await page.mouse.move(left + width / 2, top + height / 2);
    await page.mouse.down();
    await page.mouse.move(x, y);
    await page.mouse.up();
  }
  try {
    await verifyCompactHeader(panel);
    for (const edge of view) {
      const horizontal = edge === "left" || edge === "right";
      const far = edge === "right" || edge === "bottom";
      const dimension = horizontal ? "width" : "height";
      const axis = horizontal ? "x" : "y";
      const area = await layout.boundingBox();
      if (edge !== "left") {
        const x = area.x + (horizontal ? area.width - 30 : area.width / 2);
        const y = area.y + (horizontal ? area.height / 2 : far ? area.height - 30 : 30);
        await drag(panel.locator(".wb-overlay-header h2"), x, y);
      }
      assert.equal(await panel.getAttribute("data-edge"), edge);
      const grip = panel.locator(".wb-panel-resize");
      const bounds = await grip.boundingBox();
      const decrease = far ? 24 : -24;
      const before = (await panel.boundingBox())[dimension];
      await drag(grip, bounds.x + bounds.width / 2 + (horizontal ? decrease : 0),
        bounds.y + bounds.height / 2 + (horizontal ? 0 : decrease));
      const restoredSize = (await panel.boundingBox())[dimension];
      assert.ok(restoredSize < before - 15);

      const folderOpen = await summary.evaluate(element => element.parentElement.open);
      const scrollTop = await scrollable.evaluate(element => { element.scrollTop = 120; return element.scrollTop; });
      assert.ok(scrollTop > 0);
      await collapse.click();
      assert.equal(await tab.textContent(), title);
      assert.equal(await tab.getAttribute("aria-expanded"), "false");
      assert.equal(await tab.evaluate(node => node.ownerDocument.activeElement === node), true);
      assert.equal(await tree.count(), 0);
      const collapsed = await panel.boundingBox();
      assert.ok(collapsed[dimension] <= 30);
      assert.ok(Math.abs(collapsed[axis] + (far ? collapsed[dimension] : 0) -
        (area[axis] + (far ? area[dimension] : 0))) < 1);
      if (edge === "left") {
        await button(page.locator(".app-header"), "Views").click();
        await page.getByRole("menuitem", { name: title, exact: true }).click();
      } else await tab.press("Enter");

      assert.equal(await panel.getAttribute("data-collapsed"), null);
      assert.equal(await panel.evaluate(node => node.ownerDocument.activeElement === node), true);
      assert.equal((await panel.boundingBox())[dimension], restoredSize);
      assert.equal(await summary.evaluate(element => element.parentElement.open), folderOpen);
      assert.equal(await scrollable.evaluate(element => element.scrollTop), scrollTop);
      assert.equal(await button(tree, "two-columns.pdf").getAttribute("aria-current"), "page");
      assert.ok(await tree.evaluate((current, initial) => current === initial, original));
    }
  } finally { await original.dispose(); }

  await button(page, "New chat").click();
  const input = page.getByRole("textbox", { name: "Question", exact: true });
  await input.fill("Keep the raw JSON source expanded.");
  await input.press("Enter");
  await button(page, "Question options").click();
  const raw = await openDesktopPanel(app,
    () => page.getByRole("menuitem", { name: "View raw", exact: true }).click(), "Raw request");
  assert.equal(await button(raw.panel, "Collapse Raw request").count(), 0);
  const dockedRaw = await dockDesktopPanel(app, page, raw.page, raw.panel, "Raw request");
  await verifyCompactHeader(dockedRaw);
  await button(dockedRaw, "Raw JSON").click();
  const source = await dockedRaw.locator(".wb-verbatim").textContent();
  await button(dockedRaw, "Collapse Raw request").click();
  await button(dockedRaw, "Expand Raw request").click();
  await button(dockedRaw, "Structured JSON").waitFor();
  assert.equal(await dockedRaw.locator(".wb-verbatim").textContent(), source);
}

function seedPdfDeletion() {
  const portable = path.join(desktop, "fixtures/portable-forest");
  for (const dir of [".meta", ".chats"]) cpSync(path.join(portable, dir), path.join(folder, dir), { recursive: true });
  const relativePath = "papers/two-columns.pdf";
  const pdfPath = path.join(folder, relativePath);
  const revision = "sha256:" + createHash("sha256").update(readFileSync(pdfPath)).digest("hex");
  const source = { kind: "pdf", resourceId: "10000000-0000-4000-8000-000000000004", relativePath, revision };
  const manifestPath = path.join(folder, ".meta", "forest.json");
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  manifest.resources.push(source);
  writeFileSync(manifestPath, JSON.stringify(manifest));
  const chatFolder = path.join(folder, ".chats");
  const affected = readdirSync(chatFolder).sort().slice(0, 4).map((name, index) => {
    const file = path.join(chatFolder, name);
    const record = JSON.parse(readFileSync(file, "utf8"));
    if (index === 0 || index === 3) {
      const from = index * 4;
      record.parent = { kind: "source", anchor: { version: 1, kind: "pdf-text", source, revision,
        pageIndex: 0, extractionVersion: "test-v1", text: { from, to: from + 4, quote: "Keep", prefix: "", suffix: "" } } };
    }
    record.label = `PDF deletion fixture ${index + 1}`;
    writeFileSync(file, JSON.stringify(record));
    return { file, title: record.label };
  });
  return { pdfPath, affected, chatFolder };
}
try {
  if (process.argv.includes("--collapse-panels")) {
    for (let index = 0; index < 44; index++)
      writeFileSync(path.join(folder, "notes", `collapse-fixture-${index}.md`), "# Panel scrolling fixture\n");
  }
  const pdfDeletion = process.argv.includes("--pdf-deletion") ? seedPdfDeletion() : undefined;
  let page = await launch();
  if (process.argv.includes("--documentation")) {
    const docs = await openDesktopPanel(app, () => button(page, "Documentation").click(), "Documentation");
    await docs.panel.getByRole("heading", { name: "Install and open Drawbridge", exact: true }).waitFor();
    await closeDesktopPanel(docs.panel);
  }
  await app.evaluate(({dialog}, root) => { dialog.showOpenDialog = async () => ({canceled:false,filePaths:[root]}); }, folder);
  await button(page,"Open forest").click();
  await button(page,"two-columns.pdf").click();
  if (pdfDeletion) {
    const { pdfPath, affected, chatFolder } = pdfDeletion;
    const navigation = page.getByRole("navigation", { name: "Research forest" });
    const pdfItem = button(navigation, "two-columns.pdf");
    const deleteDialog = page.getByRole("dialog", { name: "Delete file" });
    async function preview() {
      await pdfItem.click({ button: "right" });
      await page.getByRole("menuitem", { name: "Delete file", exact: true }).click();
      for (const chat of affected) await deleteDialog.getByText("Conversation · " + chat.title, { exact: true }).waitFor();
    }
    await preview();
    await button(deleteDialog, "Cancel").click();
    assert.ok(existsSync(pdfPath) && affected.every(chat => existsSync(chat.file)));
    await preview();
    await button(deleteDialog, "Delete file").click();
    await pdfItem.waitFor({ state: "detached" });
    assert.ok(!existsSync(pdfPath) && affected.every(chat => !existsSync(chat.file)));
    await app.close(); app = undefined;
    page = await launch();
    await page.locator("#resume-forest").click();
    const reopened = page.getByRole("navigation", { name: "Research forest" });
    await reopened.waitFor();
    for (const title of ["two-columns.pdf", ...affected.map(chat => chat.title)]) assert.equal(await button(reopened, title).count(), 0);
    assert.equal(readdirSync(chatFolder).length, 1);
    assert.deepEqual(errors, []);
    console.log("PDF deletion preview, cancellation, anchored conversations, and reopening passed.",
      await page.evaluate(() => ({ width: innerWidth, height: innerHeight, dpr: devicePixelRatio })));
  } else if (process.argv.includes("--pdf-wheel")) {
    await button(page, "mixed-scan.pdf").click();
    await verifyPdfWheel(page);
    console.log("PDF scroll, page turning, and Ctrl+wheel zoom in both modes passed.");
  } else if (process.argv.includes("--settings-pages")) {
    await button(page, "Appearance settings").click();
    const nav = page.getByRole("navigation", { name: "Settings pages" });
    assert.equal(await button(nav, "Appearance").getAttribute("aria-current"), "page");
    await page.getByLabel("Color theme").selectOption("dark");
    await button(nav, "Chat model").click();
    assert.equal(await button(nav, "Chat model").getAttribute("aria-current"), "page");
    assert.equal(await page.getByRole("combobox", { name: "Chat model", exact: true }).inputValue(), "mock");
    await button(nav, "PDF").click();
    assert.equal(await page.getByLabel("Pages before").inputValue(), "0");
    assert.equal(await page.getByLabel("Pages after").inputValue(), "0");
    assert.equal(await page.getByLabel("All pages").isChecked(), false);
    await page.getByLabel("Pages after").fill("1");
    await page.getByLabel("All pages").check();
    assert.equal(await page.getByLabel("Pages before").isDisabled(), true);
    assert.equal(await page.getByLabel("Pages after").isDisabled(), true);
    await button(page, "Save source context").click();
    await page.getByText("Source context saved.", { exact: true }).waitFor();
    await button(nav, "Conversation").click();
    await page.getByLabel("Scope", { exact: true }).selectOption("selected-message");
    await button(page, "Save source context").click();
    await page.getByRole("region", { name: "Conversation", exact: true }).getByText("Source context saved.", { exact: true }).waitFor();
    await page.getByRole("checkbox", { name: "Search the web", exact: true }).uncheck();
    await page.getByText("Tool preference saved.", { exact: true }).waitFor();
    await page.keyboard.press("Escape");
    await app.close(); app = undefined;
    page = await launch();
    await page.locator("#resume-forest").click();
    await button(page, "Appearance settings").click();
    assert.equal(await page.getByLabel("Color theme").inputValue(), "dark");
    const reopenedNav = page.getByRole("navigation", { name: "Settings pages" });
    await button(reopenedNav, "PDF").click();
    assert.equal(await page.getByLabel("Pages after").inputValue(), "1");
    assert.equal(await page.getByLabel("All pages").isChecked(), true);
    assert.equal(await page.getByLabel("Pages after").isDisabled(), true);
    assert.equal(await page.getByRole("checkbox", { name: "Search the web", exact: true }).isChecked(), true);
    await button(reopenedNav, "Conversation").click();
    assert.equal(await page.getByLabel("Scope", { exact: true }).inputValue(), "selected-message");
    assert.equal(await page.getByRole("checkbox", { name: "Search the web", exact: true }).isChecked(), false);
    console.log("Settings navigation between groups, active page, and saved preferences passed.");
  } else if (process.argv.includes("--root-context")) {
    await verifyRootContext(page);
    await app.close(); app = undefined;
    page = await launch();
    await page.locator("#resume-forest").click();
    await button(page, "Appearance settings").click();
    const nav = page.getByRole("navigation", { name: "Settings pages" });
    await button(nav, "PDF").click();
    const root = page.locator(".root-source-settings:visible").getByLabel("Root node", { exact: true });
    await root.selectOption({ label: "papers/mixed-scan.pdf" });
    assert.equal(await page.getByLabel("Start page").inputValue(), "2");
    assert.equal(await page.getByLabel("End page").inputValue(), "2");
    await button(nav, "Conversation").click();
    await root.selectOption({ label: "Root discussion for scope testing" });
    assert.equal(await page.locator(".root-source-settings:visible").getByLabel("Scope", { exact: true }).inputValue(), "selected-message");
    console.log("Independent root settings, validated PDF range, whole Markdown, selected chat history, and reopening passed.");
  } else if (process.argv.includes("--explorer-panel")) {
    await verifyExplorerPanel(page);
    await app.close(); app = undefined;
    page = await launch();
    await page.locator("#resume-forest").click();
    const toggle = button(page, "Explorer");
    await toggle.waitFor();
    await page.waitForFunction(() => document.querySelector('button[aria-label="Explorer"]')?.getAttribute("aria-expanded") === "false");
    assert.equal(await page.getByRole("dialog", { name: "File Explorer" }).count(), 0);
    await toggle.click();
    assert.equal(await page.getByRole("dialog", { name: "File Explorer" }).getAttribute("data-edge"), "left");
    assert.deepEqual(errors, []);
    console.log("File Explorer default left dock, native move and resize, detached navigation and file actions, selection, and saved visibility passed.");
  } else if (process.argv.includes("--views-menu")) {
    await verifyViewsMenu(page);
    assert.deepEqual(errors, []);
    console.log("Views keyboard navigation, focus without duplicates, and File Explorer reopen after docked and native closure passed.");
  } else if (process.argv.includes("--collapse-panels")) {
    await verifyPanelCollapse(page);
    assert.deepEqual(errors, []);
    console.log("Panel collapse and restoration passed at every edge, including Views focus and the Raw request JSON source.");
  } else if (process.argv.includes("--edit-tool-gate")) {
    const results = await page.evaluate(async () => {
      const host = window.drawbridge;
      const { sessionId, forest } = await host.restoreForest();
      const id = forest.resources.find(file => file.relativePath === "notes/reading-drift.md").resourceId;
      const { resource } = await host.readResource(sessionId, id);
      const setTool = value => host.researchSettings(sessionId, null, { toolPreferences: { markdown: { propose_markdown_edits: value } } });
      const propose = () => host.proposeMarkdown(sessionId, id, resource.revision, "The baseline used eight sessions.", "State the sample size.", crypto.randomUUID());
      await setTool(false);
      const disabled = await propose().then(() => "", error => error.message);
      await setTool(true);
      return { disabled, enabled: (await propose()).edits };
    });
    assert.match(results.disabled, /Enable Markdown edit proposals in Settings/);
    assert.equal(results.enabled.length, 1);
    console.log("Disabled Markdown edit tool prevented dispatch, and enabling it allowed proposals.");
  } else if (process.argv.includes("--tool-settings")) {
    await verifyToolSettings(page);
    await app.close(); app = undefined;
    page = await launch();
    await page.locator("#resume-forest").click();
    await button(page, "Appearance settings").click();
    const settings = page.getByRole("navigation", { name: "Settings pages" });
    const web = page.getByRole("checkbox", { name: "Search the web", exact: true });
    await button(settings, "Markdown").click();
    assert.equal(await web.isChecked(), false);
    for (const kind of ["PDF", "Conversation"]) {
      await button(settings, kind).click();
      assert.ok(await web.isChecked());
    }
    console.log("Per-kind tool preferences affected requests and persisted across reopening. The tool information window matched the hosted schema.");
  } else if (process.argv.includes("--documentation")) {
    await verifyDocumentation(page);
    console.log("Documentation opened from Home and the workbench. Every tool page matched across browsing, search, and its Settings information button. Views reused the window and docking preserved its page.");
  } else if (process.argv.includes("--icon-tooltips")) {
    await button(page, "Ask about source").waitFor();
    await verifyIconTooltips(page);
    console.log("Icon tooltip hover, keyboard focus, toggle labels, and modal controls passed.");
  } else if (process.argv.includes("--region-menu")) {
    await button(page, "mixed-scan.pdf").click();
    const scan = page.getByRole("region", { name: "papers/mixed-scan.pdf", exact: true });
    const chart = await selectScannedChart(page, scan);
    await verifyRegionContext(page, scan);
    await annotate(page, "Add note", "Chart region", chart);
    await button(page, "Note · Chart region").waitFor();
    console.log("PDF image region: keyboard menu, vertical navigation, focus restoration, and retained region passed.");
  } else if(process.argv.includes("--focus")) {
    await page.getByRole("region",{name:"papers/two-columns.pdf"}).waitFor(); await verifyBackground(page);
    console.log("Background focus and unread passed.");
  } else {
  const layer = page.locator(".wb-text-layer:visible");
  const firstRun = layer.locator("span").filter({hasText:/\S/}).first();
  await firstRun.waitFor();
  await button(page, "Ask about source").click({ trial: true });
  const repeated = layer.locator("span").filter({hasText:"Keep the source passage in view."});
  assert.equal(await repeated.count(),2);
  const quote = await selectText(repeated.last(), 0, 32);
  await annotate(page,"Add note","Return to this exact passage.");
  const noteMarker = page.locator("button.wb-reader-mark:visible").first();
  await noteMarker.hover();
  await page.getByRole("tooltip").filter({hasText:"Return to this exact passage."}).waitFor();
  await firstRun.click();
  await page.getByRole("tooltip").waitFor({state:"hidden"});
  await button(page,"Highlight").waitFor({state:"hidden"});
  assert.ok(await noteMarker.isVisible());
  await selectText(repeated.last(), 0, 32);
  await annotate(page,"Explain this","Explain this PDF passage");
  const chat = page.locator(".wb-chat-panel:visible");
  const answer = chat.locator("article[data-passage-message]").first();
  const answerQuote = await selectText(answer,0,11);
  await annotate(page,"Explain this","Explain the branch");
  const branchPane=page.getByRole("tabpanel",{name:"The branch",exact:true});
  await branchPane.locator("summary").filter({hasText:"Ancestor path"}).click();
  await button(branchPane,"This PDF passage").waitFor();
  await button(branchPane,"The branch").click();
  await branchPane.getByLabel("Conversation label").fill("Follow-up branch");
  await button(branchPane,"Save conversation label").click();
  await page.getByRole("navigation",{name:"Research forest"}).getByRole("button",{name:"Follow-up branch"}).waitFor();
  const renamedBranch=page.getByRole("tabpanel",{name:"Follow-up branch",exact:true});
  await button(renamedBranch,"Bookmark conversation").click();
  await button(renamedBranch,"Bookmark conversation").and(page.locator('[aria-pressed="true"]')).waitFor();
  await button(renamedBranch,"Jump to anchored source").click();
  assert.equal(await page.evaluate(() => getSelection().toString()),answerQuote);
  await button(page.getByRole("tabpanel",{name:"This PDF passage",exact:true}),"Jump to anchored source").click();
  await page.locator(".wb-reader-mark.wb-active-mark:visible").first().waitFor();
  await button(page,"Bookmark page").click();
  await page.getByLabel("Zoom", { exact:true }).selectOption("2");
  await layer.locator("span").filter({hasText:/\S/}).first().waitFor();
  await page.locator(".wb-reader-mark.wb-active-mark:visible").first().waitFor();
  const horizontal = await size(page,"ArrowLeft","width");
  await page.keyboard.press("Control+Alt+ArrowDown");
  await app.evaluate(({BrowserWindow}) => BrowserWindow.getAllWindows()[0].setContentSize(656,650));
  await page.waitForFunction(() => document.querySelector(".wb-dock").clientWidth < 570 && Math.abs(document.querySelector(".wb-dock").clientHeight - Math.max(...Array.from(document.querySelectorAll(".dv-groupview"),group => group.offsetHeight))) < 3);
  const vertical = await size(page,"ArrowUp","height");
  assert.equal(await page.locator(".wb-dock").evaluate(el => el.clientWidth),496);
  assert.ok(await page.locator(".wb-reader-scroll:visible").evaluate(el => {el.scrollLeft = 9999; return el.scrollLeft > 0;}));
  await page.waitForTimeout(250);
  await app.close(); app = undefined;
  page = await launch();
  await page.locator('#resume-forest').click();
  await app.evaluate(({BrowserWindow}) => BrowserWindow.getAllWindows()[0].setContentSize(656,650));
  await page.getByRole("heading",{name:"Selected papers"}).waitFor();
  await page.locator(".wb-reader-mark:visible").first().waitFor();
  assert.ok(await page.locator(".wb-reader-mark:visible").first().evaluate(el => parseFloat(el.style.left)>el.closest(".wb-reader-page").offsetWidth/2),"Saved duplicate must resolve to the right-hand column");
  assert.equal(await page.getByLabel("Zoom",{exact:true}).inputValue(),"2");
  assert.equal(await button(page,"Bookmark page").getAttribute("aria-pressed"),"true");
  const height = (await page.locator(".dv-groupview.dv-active-group").boundingBox()).height;
  assert.ok(Math.abs(height-vertical)<8, "Restored group height " + height + ", expected " + vertical);
  const relative = readdirSync(folder,{recursive:true}).filter(p => p.endsWith(".json"));
  assert.ok(relative.some(file => readFileSync(path.join(folder,file),"utf8").includes(quote)));
  await app.evaluate(({BrowserWindow}) => BrowserWindow.getAllWindows()[0].setContentSize(1280,1000));
  await button(page,"mixed-scan.pdf").click();
  const scan=page.getByRole("region",{name:"papers/mixed-scan.pdf",exact:true});
  const chart = await selectScannedChart(page, scan);
  await verifyRegionContext(page, scan);
  await annotate(page,"Add note","Chart and median equation.", chart);
  await button(scan,"Ask about source").click();
  await page.getByRole("tabpanel",{name:"Source chat",exact:true}).waitFor();
  await send(page,"Describe this scanned detail");
  await page.getByText(/mock model cannot interpret the selected page image/i).waitFor();
  assert.ok(readdirSync(folder,{recursive:true}).some(file => file.endsWith(".png")));
  const explorer = page.getByRole("navigation",{name:"Research forest"});
  await button(explorer,"Note · Return to this exact passage.").click();
  await page.getByLabel("Note title").fill("Follow-up anchor");
  await button(page,"Save note").click();
  await button(explorer,"This PDF passage").click({button:"right"});
  await page.getByRole("menuitem",{name:"Delete conversation"}).click();
  const confirm=page.getByRole("dialog",{name:"Confirm deletion"});
  await confirm.getByText("Conversation · Follow-up branch").waitFor();
  await button(confirm,"Cancel").click();
  await app.close(); app=undefined;
  page = await launch();
  await page.locator('#resume-forest').click();
  await page.getByRole("heading",{name:"Selected papers"}).waitFor();
  await button(page,"Describe this scanned detail").click();
  await button(page,"papers/mixed-scan.pdf").click();
  const restoredScan=page.getByRole("region",{name:"papers/mixed-scan.pdf",exact:true});
  await restoredScan.locator(".wb-active-mark").first().waitFor();
  assert.equal(await restoredScan.getByLabel("Page number").inputValue(),"2");
  assert.equal(await restoredScan.getByLabel("Zoom").inputValue(),"0.5");
  await button(page,"Note · Follow-up anchor").waitFor();
  await button(page,"Note · Chart and median equation.").waitFor();
  const researchFile="attention-is-all-you-need-v7.pdf";
  if (existsSync(path.join(folder,"papers",researchFile))) {
    await button(page,researchFile).click();
    const paper=page.getByRole("region",{name:"papers/"+researchFile,exact:true});
    await paper.locator("input[max]").waitFor();
    await button(paper,"Ask about source").and(paper.locator("button:enabled")).waitFor();
    const abstract="based solely on attention mechanisms";
    assert.equal(await selectPhrase(paper.locator(".wb-text-layer"),abstract),abstract);
    await annotate(page,"Explain this");
    await page.locator(".wb-history:visible").getByText(/Mock response to “Explain this”/).waitFor();
    await button(page,"papers/"+researchFile).click();
    await paper.locator(".wb-active-mark").first().waitFor();
    const phrase=await paper.locator(".wb-text-layer").evaluate(layer=>layer.textContent.match(/\b\w*(?:ffi|fi|fl|ﬁ|ﬂ)\w*\b/i)?.[0]);
    assert.ok(phrase,"Expected an fi/fl word in the research paper");
    assert.equal(await selectPhrase(paper.locator(".wb-text-layer"),phrase),phrase);
    await annotate(page,"Add note");
    console.log("Verified published-paper abstract, immediate explanation and selection in",phrase);
  } else console.log("Published-paper check skipped; see fixtures/windows/README.md for the pinned PDF.");
  await button(page,"ligature.pdf").click();
  const ligature=page.getByRole("region",{name:"papers/ligature.pdf",exact:true});
  const word=ligature.locator(".wb-text-layer span").filter({hasText:/of(fi|ﬁ)ce/}).first();
  await word.waitFor();
  await button(ligature,"Ask about source").and(ligature.locator("button:enabled")).waitFor();
  assert.equal((await selectText(word,0,8)).normalize("NFKC"),"office");
  await ligature.locator(".wb-active-mark").first().waitFor();
  await annotate(page,"Add note");
  await verifyBackground(page);
  const navigation=page.getByRole("navigation",{name:"Research forest"});
  await button(navigation,"Follow-up branch").click();
  const reopenedBranch = page.getByRole("tabpanel",{name:"Follow-up branch",exact:true});
  await button(reopenedBranch,"Follow-up branch").waitFor();
  assert.equal(await button(reopenedBranch,"Bookmark conversation").getAttribute("aria-pressed"),"true");
  await button(navigation,"z-links.md").click();
  const md=page.getByRole("tabpanel",{name:"z-links.md",exact:true});
  const editor=md.getByRole("textbox",{name:"Markdown editor",exact:true});
  await editor.evaluate((node,quote)=>{
    const view=node.cmTile.root.view;
    const from=view.state.doc.toString().lastIndexOf(quote);
    view.dispatch({selection:{anchor:from,head:from+quote.length},scrollIntoView:true});view.focus();
  },markdownQuote);
  await editor.press("Shift+F10");
  await page.getByRole("menuitem", { name: "Explain this", exact: true }).click();
  const passage = page.getByRole("dialog",{name:"Selected passage"});
  await passage.getByLabel("Note or question").fill("Which experiment is this?");
  await button(passage,"Explain this").click();
  const savedChat=page.getByRole("tabpanel",{name:"Which experiment is this?",exact:true});
  await savedChat.locator("article[data-passage-message]").first().waitFor();
  const changed="# Added preface\n\n"+mdContents;
  writeFileSync(mdPath,changed);
  await button(savedChat,"Jump to anchored source").click();
  await page.waitForFunction(({from,quote})=>Array.from(document.querySelectorAll(".cm-content")).some(node=>{
    const state=node.cmTile?.root.view.state;
    return state && state.selection.main.from===from && state.sliceDoc(state.selection.main.from,state.selection.main.to)===quote;
  }),{from:changed.lastIndexOf(markdownQuote),quote:markdownQuote});
  await md.locator(".md-saved-passage").first().hover();
  await page.getByRole("tooltip").filter({hasText:"Which experiment is this?"}).waitFor();
  await page.mouse.move(0,0);
  await page.getByRole("tooltip").waitFor({state:"hidden"});
  writeFileSync(mdPath,changed+"\n\n"+targetLine);
  await button(savedChat,"Jump to anchored source").click();
  await md.getByText("Original location unavailable. Saved excerpt: "+markdownQuote).waitFor();
  await editor.evaluate(node=>{
    const view=node.cmTile.root.view, at=view.state.doc.toString().indexOf("Open source PDF")+1;
    view.dispatch({selection:{anchor:at},scrollIntoView:true});view.focus();
  });
  await editor.press("Alt+Enter");
  await page.waitForFunction(()=>document.querySelector(".dv-active-group .wb-paper-panel")?.getAttribute("aria-label")==="papers/two-columns.pdf");
  assert.deepEqual(errors,[]);
  console.log("Passed PDF text and region anchors, repeated quotes, ligature, linked notes, exact branch jumps, unread focus, saved labels and bookmarks, Markdown relocation and keyboard file links.", {horizontal,vertical,height});
  }
} catch (reason) {
  console.error(reason);
  console.log("Renderer errors",errors);
  if(app) console.log("Shell status",await (await app.firstWindow()).locator("body").innerText());
  throw reason;
} finally {
  await app?.close();
  const target = realpathSync(profile);
  if (path.dirname(target) === temp && path.basename(target).startsWith("drawbridge-reader-")) rmSync(target,{recursive:true,force:true,maxRetries:3});
}
