import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdtempSync, realpathSync, rmSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { _electron } from "playwright-core";
import { annotate, selectScannedChart } from "./selected-passage.mjs";
import { checkDesktopPanelGeometry, closeDesktopPanel, closeDockedPanel, detachDockedPanel, dockDesktopPanel, explorerPanel, openDesktopPanel, openDockedPanel, panelGroup } from "./workbench-panels.mjs";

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
if (process.argv.includes("--tool-settings")) {
  writeFileSync(path.join(folder, "chart.png"), Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aY1sAAAAASUVORK5CYII=", "base64"));
}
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
  await page.waitForFunction(() => document.documentElement.dataset.theme);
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
  const ready = () => reader.locator('button[aria-label="Ask about this document"]:enabled').waitFor();
  const sheet = number => reader.locator(`[data-pdf-page="${number}"]`);
  async function current(number) {
    await page.waitForFunction(n => document.querySelector('[aria-label="papers/mixed-scan.pdf"] [aria-label="Page number"]').value === n, String(number));
    await reader.getByRole("img", { name: "papers/mixed-scan.pdf, page " + number }).waitFor();
    await ready();
  }
  async function wheel(delta) { await scroll.hover(); await page.mouse.wheel(0, delta); }
  async function boundary(edge) {
    await scroll.evaluate((node, edge) => new Promise((resolve, reject) => {
      const deadline = performance.now() + 3000;
      function check() {
        const remaining = edge === "top" ? node.scrollTop : node.scrollHeight - node.clientHeight - node.scrollTop;
        if (remaining <= 1) resolve();
        else if (performance.now() > deadline) reject(new Error(`Did not reach ${edge}: ${remaining}px remain`));
        else requestAnimationFrame(check);
      }
      check();
    }), edge);
  }
  async function continuous() {
    const geometry = await scroll.evaluate(node => {
      const [first, second] = node.querySelectorAll(".wb-reader-page");
      return { gap: second.offsetTop - first.offsetTop - first.offsetHeight, count: node.children.length };
    });
    assert.equal(geometry.count, 2);
    assert.ok(geometry.gap >= 0 && geometry.gap <= 10, JSON.stringify(geometry));
    await wheel(10000);
    await current(2);
    await boundary("bottom");
    await wheel(-10000);
    await current(1);
    await boundary("top");
  }
  await ready();
  await zoom.selectOption("0.5");
  await ready();
  assert.ok(await sheet(1).evaluate(node => node.offsetHeight < node.parentElement.clientHeight));
  await continuous();
  await mode.selectOption("pages");
  await current(1);
  assert.ok(await scroll.evaluate(node => node.scrollHeight <= node.clientHeight + 1));
  await wheel(120);
  await current(2);
  assert.ok(await scroll.evaluate(node => node.scrollHeight <= node.clientHeight + 1));
  await wheel(-120);
  await current(1);

  await mode.selectOption("scroll");
  await zoom.selectOption("2");
  await ready();
  assert.ok(await sheet(1).evaluate(node => node.offsetHeight > node.parentElement.clientHeight));
  await wheel(120);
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
  await continuous();

  await mode.selectOption("pages");
  await current(1);
  await wheel(120);
  await page.waitForFunction(() => document.querySelector('[aria-label="papers/mixed-scan.pdf"] .wb-reader-scroll').scrollTop > 0);
  assert.equal(await pageNumber.inputValue(), "1");
  await wheel(10000);
  await boundary("bottom");
  assert.equal(await pageNumber.inputValue(), "1");
  await wheel(120);
  await current(2);
  await boundary("top");
  await zoomInAndOut("2");
  await wheel(120);
  await page.waitForFunction(() => document.querySelector('[aria-label="papers/mixed-scan.pdf"] .wb-reader-scroll').scrollTop > 0);
  await wheel(-10000);
  await boundary("top");
  assert.equal(await pageNumber.inputValue(), "2");
  await wheel(-120);
  await current(1);
  await boundary("bottom");
}
async function verifyRootContext(page) {
  const seeded = await page.evaluate(async () => {
    const host = window.drawbridge;
    const { sessionId, forest } = await host.restoreForest();
    const pdf = forest.resources.find(file => file.relativePath === "papers/mixed-scan.pdf").resourceId;
    const markdown = forest.resources.find(file => file.relativePath === "notes/reading-drift.md").resourceId;
    const receipt = await host.ask(sessionId, pdf, "Check the initial PDF page");
    return { sessionId, pdf, markdown, chat: receipt.chatId };
  });
  const completed = chat => completedAttempt(page, seeded.sessionId, chat);
  const original = await completed(seeded.chat);
  assert.deepEqual(original.requests[0].body.research.source, { kind: "pdf", mode: "all-pages" });
  const scannedPage = original.requests[0].body.evidence.find(item => item.kind === "image");
  assert.equal(scannedPage?.page, 2);
  assert.equal(scannedPage?.focus, false);
  await button(page, "Settings").click();
  const settings = page.getByRole("navigation", { name: "Settings pages" });
  const fields = page.locator(".settings-node-context:visible");
  await button(settings, "Markdown").click();
  await fields.getByText("Whole document", { exact: true }).waitFor();
  assert.equal(await fields.locator("input, select, button").count(), 0);
  await button(settings, "PDF").click();
  await fields.getByText("Set Anchor Context in each PDF's reader.", { exact: true }).waitFor();
  await button(settings, "Conversation").click();
  const mode = fields.getByRole("combobox", { name: "Conversation context", exact: true });
  assert.deepEqual(await mode.locator("option").allTextContents(), ["Current bubble", "Chat history"]);
  assert.equal(await mode.inputValue(), "full-history");
  await mode.selectOption("selected-message");
  await button(fields, "Save source context").click();
  await fields.getByText("Source context saved.", { exact: true }).waitFor();
  await page.getByRole("tab", { name: "Settings", exact: true }).press("Delete");
  await page.evaluate(({ sessionId, pdf, chat }) => window.drawbridge.ask(sessionId, pdf, "Check the updated PDF pages", chat), seeded);
  const updated = await completed(seeded.chat);
  assert.deepEqual(updated.requests[0].body.research.source, { kind: "pdf", mode: "all-pages" });
  const selectedQuestion = await page.evaluate(async ({ sessionId, chat }) =>
    (await window.drawbridge.readChat(sessionId, chat)).turns[1].question, seeded);
  await button(page.getByRole("navigation", { name: "Research forest" }), "mixed-scan.pdf").click();
  const reader = page.getByRole("region", { name: "papers/mixed-scan.pdf", exact: true });
  await button(reader, "PDF Anchor Context").click();
  const rangeDialog = page.getByRole("dialog", { name: "PDF Anchor Context", exact: true });
  await rangeDialog.getByRole("spinbutton", { name: "Pages after the Anchor" }).fill("1");
  await button(rangeDialog, "Save Anchor Context").click();
  await rangeDialog.waitFor({ state: "hidden" });
  await page.evaluate(({ sessionId, pdf, chat }) => window.drawbridge.ask(sessionId, pdf, "Read without a PDF Anchor", chat), seeded);
  const unanchored = await completed(seeded.chat);
  assert.deepEqual(unanchored.requests[0].body.research.source, { kind: "pdf", mode: "all-pages" });
  const quote = selectedQuestion.text;
  const branchFromQuestion = question => page.evaluate(async ({ seeded, selectedQuestion, question }) => {
    const { sessionId, chat } = seeded;
    const quote = selectedQuestion.text;
    return window.drawbridge.askTarget(sessionId, { kind: "branch", anchor: { version: 1, kind: "chat-text", chatId: chat,
      messageId: selectedQuestion.id, revision: selectedQuestion.revision, text: { from: 0, to: quote.length, quote, prefix: "", suffix: "" } } }, question);
  }, { seeded, selectedQuestion, question });
  const branchReceipt = await branchFromQuestion("Check parent context in the current-bubble branch");
  const branch = await completed(branchReceipt.chatId);
  assert.deepEqual(branch.evidence.skipped, []);
  assert.deepEqual(branch.requests[0].body.evidence, []);
  assert.deepEqual(branch.requests[0].body.messages.map(message => message.role), ["user", "user"]);
  assert.ok(branch.requests[0].body.messages[0].text.startsWith(`<focus>${quote}</focus>`));
  await button(page.getByRole("navigation", { name: "Research forest" }), "Check the initial PDF page").click();
  const parent = page.getByRole("tabpanel", { name: "Check the initial PDF page", exact: true });
  await button(parent, "Conversation source context").click();
  const conversationDialog = page.getByRole("dialog", { name: "Conversation source context", exact: true });
  const branchContext = conversationDialog.getByRole("combobox", { name: "Context for branches" });
  assert.equal(await branchContext.inputValue(), "");
  await branchContext.selectOption("full-history");
  await button(conversationDialog, "Save source context").click();
  await conversationDialog.waitFor({ state: "hidden" });
  const historyReceipt = await branchFromQuestion("Check parent context in the chat-history branch");
  const history = await completed(historyReceipt.chatId);
  assert.deepEqual(history.evidence.skipped, []);
  assert.deepEqual(history.requests[0].body.evidence, []);
  assert.deepEqual(history.requests[0].body.messages.map(message => message.role), ["user", "assistant", "user", "user"]);
  assert.equal(history.requests[0].body.messages[0].text, "Check the initial PDF page");
  const markdownChat = await page.evaluate(({ sessionId, markdown }) => window.drawbridge.ask(sessionId, markdown, "Check the whole Markdown file"), seeded);
  const markdown = await completed(markdownChat.chatId);
  const { content } = await page.evaluate(({ sessionId, markdown }) => window.drawbridge.readResource(sessionId, markdown), seeded);
  assert.equal(markdown.requests[0].body.evidence[0].text, content);
}

async function verifyToolSettings(page) {
  await button(page, "Settings").click();
  const settings = page.getByRole("navigation", { name: "Settings pages" });
  const web = page.getByRole("checkbox", { name: "Search the web", exact: true });
  for (const kind of ["Markdown", "PDF", "Conversation", "Image"]) {
    await button(settings, kind).click();
    assert.equal(await web.count(), 0);
  }
  await page.keyboard.press("Escape");
  const { sessionId, forest, images } = await page.evaluate(() => window.drawbridge.restoreForest());
  const parentTools = { chat: [], markdown: ["edit_inline"], pdf: ["request_anchor_context"], image: ["ocr_to_markdown"] };
  async function verifyRequest(chatId, kind) {
    const attempt = await completedAttempt(page, sessionId, chatId);
    const research = attempt.requests[0].body.research;
    assert.equal(research.kind, kind);
    assert.deepEqual(research.tools.toSorted(), ["create_markdown_file", ...parentTools[kind]]);
  }
  const { chatId: rootId } = await page.evaluate(sessionId => window.drawbridge.ask(sessionId, null, "Check Root Conversation tools"), sessionId);
  await verifyRequest(rootId, "chat");
  const branch = await page.evaluate(({ sessionId, rootId }) =>
    window.drawbridge.askTarget(sessionId, { kind: "unanchored-branch", chatId: rootId }, "Check Conversation Parent tools"), { sessionId, rootId });
  await verifyRequest(branch.chatId, "chat");
  for (const kind of ["markdown", "pdf", "image"]) {
    const id = kind === "image" ? images.find(file => file.relativePath === "chart.png")?.id
      : forest.resources.find(file => file.kind === kind)?.resourceId;
    assert.ok(id, "Missing " + kind + " tool fixture");
    const receipt = await page.evaluate(({ sessionId, id, kind }) =>
      window.drawbridge.ask(sessionId, id, "Check " + kind + " tools"), { sessionId, id, kind });
    await verifyRequest(receipt.chatId, kind);
  }
}

async function verifyDocumentation(page) {
  const docs = await openDockedPanel(page, () => button(page, "Documentation").click(), "Documentation");
  const navigation = docs.panel.getByRole("navigation", { name: "Documentation pages" });
  const search = navigation.getByRole("searchbox", { name: "Search documentation" });
  const tools = navigation.getByRole("region", { name: "Tools", exact: true });
  const guide = navigation.getByRole("region", { name: "User guide", exact: true });
  await button(guide, "Workbench controls").click();
  await docs.panel.getByRole("article").getByRole("heading", { name: "Workbench controls", exact: true }).waitFor();
  const labels = await tools.getByRole("button").allTextContents();
  assert.ok(labels.includes("Edit inline"));
  assert.ok(labels.includes("Recognize text and save Markdown"));
  assert.ok(!labels.includes("Expand source context"));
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
  assert.equal(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length), 1);
  assert.equal(await docs.panel.getByRole("article").getByRole("heading").first().textContent(), labels.at(-1));
  await closeDockedPanel(docs.panel);

  const settings = page.getByRole("navigation", { name: "Settings pages" });
  for (const [label, schema] of schemas) {
    if (!await settings.isVisible()) await button(page, "Settings").click();
    let info;
    for (const kind of ["Markdown", "PDF", "Conversation", "Image"]) {
      await button(settings, kind).click();
      const candidate = button(page, `About ${label}`);
      if (await candidate.isVisible()) { info = candidate; break; }
    }
    assert.ok(info, `Missing Settings information button for ${label}`);
    const opened = await openDockedPanel(page, () => info.click(), "Documentation");
    await opened.panel.getByRole("article").getByRole("heading", { name: label, exact: true }).waitFor();
    assert.deepEqual(await rawSchema(opened.panel), schema);
    await closeDockedPanel(opened.panel);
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

  await button(page, "Settings").click();
  await page.getByLabel("Color theme").selectOption("dark");
  await button(page, "Chat model").click();
  await button(page, "Save model").hover();
  await tooltip.filter({ hasText: /^Save model$/ }).waitFor();
  await page.keyboard.press("Escape");

  await button(page, "Search").click();
  const search = page.getByRole("tabpanel", { name: "Search", exact: true });
  const searchTab = panelGroup(search).getByRole("tab", { name: "Search", exact: true });
  const close = searchTab.locator(".dv-default-tab-action");
  await close.hover();
  assert.equal(await tooltip.textContent(), await close.getAttribute("aria-label"));
  await close.click();
  await search.waitFor({ state: "hidden" });
}
async function verifyRegionContext(page, scan) {
  await page.keyboard.press("Shift+F10");
  const menu = page.getByRole("menu", { name: "Selected passage" });
  assert.equal(await menu.getByRole("menuitem", { name: "Add Markdown document" }).evaluate(node => node === document.activeElement), true);
  await page.keyboard.press("ArrowDown");
  assert.equal(await menu.getByRole("menuitem", { name: "Explain this" }).evaluate(node => node === document.activeElement), true);
  await page.keyboard.press("Escape");
  assert.equal(await scan.locator('[data-pdf-page="2"]').evaluate(node => node === document.activeElement), true);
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
async function verifyExplorerOverflow(page) {
  const explorer = explorerPanel(page);
  const viewportSelector = "#workbench-panel .wb-dock";
  const viewport = page.locator(viewportSelector);
  const name = "two-columns.pdf";
  const tab = title => page.getByRole("tab", { name: title, exact: true });
  await button(page, "New chat").click();
  await button(explorer, "mixed-scan.pdf").click();
  await button(page, "Explorer").focus();
  await page.keyboard.press("Control+Alt+ArrowRight");
  assert.equal(await viewport.locator(".dv-groupview:visible").count(), 4);

  const window = await app.browserWindow(page);
  try {
    const size = await window.evaluate(win => win.getContentSize());
    try {
      await window.evaluate(win => win.setContentSize(480, 700));
      await page.waitForFunction(selector => {
        const dock = document.querySelector(selector);
        return dock.scrollWidth > dock.clientWidth;
      }, viewportSelector);
      assert.ok((await explorer.boundingBox()).width >= 220);
      const path = explorer.locator(".wb-tree-directory");
      assert.equal(await path.evaluate(node => getComputedStyle(node).whiteSpace), "nowrap");
      assert.equal(await button(explorer, name).evaluate(node => getComputedStyle(node).whiteSpace), "nowrap");
      assert.ok(await explorer.evaluate(node => node.scrollWidth > node.clientWidth));
      assert.equal(await viewport.evaluate(node => getComputedStyle(node).overflowX), "auto");
      assert.ok(await viewport.evaluate(node => { node.scrollLeft = node.scrollWidth; return node.scrollLeft; }) > 0);
    } finally {
      await window.evaluate((win, bounds) => win.setContentSize(...bounds), size);
    }
    await page.waitForFunction(selector => {
      const dock = document.querySelector(selector);
      return dock.scrollWidth === dock.clientWidth && dock.scrollLeft === 0;
    }, viewportSelector);
  } finally { await window.dispose(); }
  await tab("mixed-scan.pdf").press("Delete");
  await tab("New chat").press("Delete");
  await button(explorer, name).click();
}

async function verifyExplorerPanel(page) {
  await verifyExplorerOverflow(page);
  const title = "File Explorer";
  const panel = explorerPanel(page);
  const toggle = button(page, "Explorer");
  const selected = button(panel, "two-columns.pdf");
  assert.ok((await panel.boundingBox()).x < (await page.locator(".wb-paper-panel:visible").boundingBox()).x);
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

  const docked = await dockDesktopPanel(app, page, detachedPage, detached, title);
  assert.equal(await button(docked, "reading-drift.md").getAttribute("aria-current"), "page");
  await button(docked, "two-columns.pdf").click();
  assert.equal(await button(docked, "two-columns.pdf").getAttribute("aria-current"), "page");
  await button(panelGroup(docked), "Close").click();
  assert.equal(await toggle.getAttribute("aria-expanded"), "false");
}

async function verifyViewsMenu(page) {
  const title = "File Explorer";
  const trigger = button(page.locator(".app-header"), "Views");
  const menu = page.getByRole("menu", { name: "Views", exact: true });
  const item = menu.getByRole("menuitem", { name: title, exact: true });
  const docked = explorerPanel(page);
  const selected = "two-columns.pdf";
  async function showExplorer() {
    await trigger.click();
    await item.click();
    await menu.waitFor({ state: "hidden" });
  }
  async function checkDocked() {
    await docked.waitFor();
    assert.equal(await docked.count(), 1);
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

  await button(panelGroup(docked), "Close").click();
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
  await showExplorer();
  await checkDocked();
  assert.equal(app.windows().length, 1);
}

async function verifyPanelCollapse(page) {
  const panel = explorerPanel(page);
  const tree = panel.getByRole("navigation", { name: "Research forest", exact: true });
  const original = await tree.elementHandle();
  const summary = tree.locator('details[data-folder-path="notes"] > summary');
  const rail = page.getByRole("navigation", { name: "Collapsed windows", exact: true });
  const before = await panel.boundingBox();
  const folderOpen = await summary.evaluate(node => node.parentElement.open);
  const scrollTop = await panel.evaluate(node => { node.scrollTop = 120; return node.scrollTop; });
  assert.ok(scrollTop > 0);
  try {
    await button(panelGroup(panel), "Collapse panel").click();
    const restore = button(rail, "Expand File Explorer");
    assert.equal(await restore.getAttribute("aria-expanded"), "false");
    assert.equal(await restore.evaluate(node => node === document.activeElement), true);
    await restore.press("Enter");
    assert.deepEqual(await panel.boundingBox(), before);
    assert.equal(await summary.evaluate(node => node.parentElement.open), folderOpen);
    assert.equal(await panel.evaluate(node => node.scrollTop), scrollTop);
    assert.ok(await tree.evaluate((current, initial) => current === initial, original));
  } finally { await original.dispose(); }

  await button(page, "New chat").click();
  const input = page.getByRole("textbox", { name: "Question", exact: true });
  await input.fill("Keep the raw JSON source expanded.");
  await input.press("Enter");
  await button(page, "Question options").click();
  const raw = await openDesktopPanel(app,
    () => page.getByRole("menuitem", { name: "View raw request", exact: true }).click(), "Provider traffic");
  await button(panelGroup(raw.panel), "Collapse panel").click();
  await button(raw.page, "Expand panel").click();
  const docked = await dockDesktopPanel(app, page, raw.page, raw.panel, "Provider traffic");
  await button(docked, "Raw JSON").click();
  const source = await docked.locator(".wb-verbatim").textContent();
  await button(panelGroup(docked), "Collapse panel").click();
  await button(rail, "Expand Provider traffic").click();
  await button(docked, "Structured JSON").waitFor();
  assert.equal(await docked.locator(".wb-verbatim").textContent(), source);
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
  const legacyChatFolder = path.join(folder, ".chats");
  const chatFolder = path.join(folder, ".meta", "conversation");
  const affected = readdirSync(legacyChatFolder).sort().slice(0, 4).map((name, index) => {
    const file = path.join(legacyChatFolder, name);
    const record = JSON.parse(readFileSync(file, "utf8"));
    if (index === 0 || index === 3) {
      const from = index * 4;
      record.parent = { kind: "source", anchor: { version: 1, kind: "pdf-text", source, revision,
        pageIndex: 0, extractionVersion: "test-v1", text: { from, to: from + 4, quote: "Keep", prefix: "", suffix: "" } } };
    }
    record.label = `PDF deletion fixture ${index + 1}`;
    writeFileSync(file, JSON.stringify(record));
    return { file: path.join(chatFolder, name), title: record.label };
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
    const docs = await openDockedPanel(page, () => button(page, "Documentation").click(), "Documentation");
    await docs.panel.getByRole("heading", { name: "Install and open Drawbridge", exact: true }).waitFor();
    await closeDockedPanel(docs.panel);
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
    for (const { file } of affected) {
      const chat = JSON.parse(readFileSync(file, "utf8"));
      assert.ok(chat.reference?.anchor && !Object.hasOwn(chat, "parent"));
    }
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
    assert.equal(readdirSync(chatFolder).filter(name => name !== "index.json").length, 1);
    assert.deepEqual(errors, []);
    console.log("PDF deletion preview, cancellation, anchored conversations, and reopening passed.",
      await page.evaluate(() => ({ width: innerWidth, height: innerHeight, dpr: devicePixelRatio })));
  } else if (process.argv.includes("--pdf-wheel")) {
    await button(page, "mixed-scan.pdf").click();
    await verifyPdfWheel(page);
    console.log("PDF scroll, page turning, and Ctrl+wheel zoom in both modes passed.");
  } else if (process.argv.includes("--settings-pages")) {
    const settingsButton = button(page, "Settings");
    assert.equal((await settingsButton.textContent()).trim(), "");
    await button(page, "mixed-scan.pdf").click();
    const reader = page.getByRole("tabpanel", { name: "mixed-scan.pdf", exact: true });
    const readerBounds = await panelGroup(reader).boundingBox();
    const views = button(page, "Views");
    await views.press("Enter");
    const firstView = page.getByRole("menuitem").first();
    await firstView.waitFor();
    await page.waitForFunction(() => document.activeElement?.matches("#views-menu [role=menuitem]"));
    await page.keyboard.press("End");
    assert.equal(await page.getByRole("menuitem").last().evaluate(node => node === document.activeElement), true);
    await page.keyboard.press("Escape");
    await firstView.waitFor({ state: "hidden" });
    assert.equal(await views.evaluate(node => node === document.activeElement), true);
    assert.deepEqual(await panelGroup(reader).boundingBox(), readerBounds);
    await settingsButton.press("Enter");
    const settingsPanel = page.getByRole("tabpanel", { name: "Settings", exact: true });
    await panelGroup(settingsPanel).getByRole("tab", { name: "mixed-scan.pdf", exact: true }).waitFor();
    const nav = page.getByRole("navigation", { name: "Settings pages" });
    assert.equal(await button(nav, "Appearance").getAttribute("aria-current"), "page");
    await page.getByLabel("Color theme").selectOption("dark");
    await button(nav, "Chat model").click();
    assert.equal(await button(nav, "Chat model").getAttribute("aria-current"), "page");
    assert.equal(await page.getByLabel("Model", { exact: true }).inputValue(), "mock");
    assert.equal(await page.getByLabel("DeepSeek API key", { exact: true }).isVisible(), false);
    await page.getByLabel("Provider", { exact: true }).selectOption("deepseek");
    assert.deepEqual(await page.getByLabel("Model", { exact: true }).locator("option").allTextContents(), ["DeepSeek Flash", "DeepSeek V4 Pro"]);
    await page.getByLabel("Model", { exact: true }).selectOption("deepseek-v4-pro");
    await page.getByLabel("DeepSeek API key", { exact: true }).fill("synthetic-settings-key");
    await button(page, "Save model").click();
    await page.getByText("DeepSeek V4 Pro is active.", { exact: true }).waitFor();
    await page.getByRole("tab", { name: "Settings", exact: true }).press("Delete");
    await settingsPanel.waitFor({ state: "hidden" });
    await settingsButton.click();
    assert.equal(await page.getByLabel("Provider", { exact: true }).inputValue(), "deepseek");
    assert.equal(await page.getByLabel("Model", { exact: true }).inputValue(), "deepseek-v4-pro");
    const detached = await detachDockedPanel(app, page, settingsPanel, "Settings");
    const detachedNav = detached.page.getByRole("navigation", { name: "Settings pages" });
    assert.equal(await button(detachedNav, "Chat model").getAttribute("aria-current"), "page");
    const clear = button(detached.panel, "Clear API key");
    await clear.hover();
    await detached.page.getByRole("tooltip", { name: "Clear API key" }).waitFor();
    await clear.press("Enter");
    await detached.panel.getByText("API key cleared.", { exact: true }).waitFor();
    await clear.waitFor({ state: "hidden" });
    assert.deepEqual(JSON.parse(readFileSync(path.join(profile, "provider.json"), "utf8")), { model: "deepseek-v4-pro", encrypted: "" });
    await button(detachedNav, "Conversation").click();
    await dockDesktopPanel(app, page, detached.page, detached.panel, "Settings");
    assert.equal(await button(nav, "Conversation").getAttribute("aria-current"), "page");
    await button(nav, "PDF").click();
    assert.equal(await page.getByRole("spinbutton", { name: "Pages before", exact: true }).inputValue(), "0");
    assert.equal(await page.getByRole("spinbutton", { name: "Pages after", exact: true }).inputValue(), "0");
    assert.equal(await page.getByRole("checkbox", { name: "All pages", exact: true }).isChecked(), false);
    await page.getByRole("spinbutton", { name: "Pages after", exact: true }).fill("1");
    await page.getByRole("checkbox", { name: "All pages", exact: true }).check();
    assert.equal(await page.getByRole("spinbutton", { name: "Pages before", exact: true }).isDisabled(), true);
    assert.equal(await page.getByRole("spinbutton", { name: "Pages after", exact: true }).isDisabled(), true);
    await button(page, "Save source context").click();
    await page.getByText("Source context saved.", { exact: true }).waitFor();
    await button(nav, "Conversation").click();
    assert.equal(await page.getByRole("combobox", { name: "Conversation context", exact: true }).inputValue(), "full-history");
    await button(nav, "PDF").click();
    assert.equal(await page.getByRole("checkbox", { name: "All pages", exact: true }).isChecked(), true);
    await page.getByRole("tab", { name: "Settings", exact: true }).press("Delete");
    await app.close(); app = undefined;
    page = await launch();
    await page.locator("#resume-forest").click();
    await button(page, "Settings").click();
    assert.equal(await page.getByLabel("Color theme").inputValue(), "dark");
    const reopenedNav = page.getByRole("navigation", { name: "Settings pages" });
    await button(reopenedNav, "Chat model").click();
    await page.locator("#model-provider:enabled").waitFor();
    assert.equal(await page.getByLabel("Provider", { exact: true }).inputValue(), "deepseek");
    assert.equal(await page.getByLabel("Model", { exact: true }).inputValue(), "deepseek-v4-pro");
    assert.equal(await page.getByLabel("DeepSeek API key", { exact: true }).getAttribute("placeholder"), "");
    assert.equal(await button(page, "Clear API key").isVisible(), false);
    await page.getByLabel("DeepSeek API key", { exact: true }).fill("synthetic-replacement-key");
    await button(page, "Save model").click();
    await page.getByText("DeepSeek V4 Pro is active.", { exact: true }).waitFor();
    await button(page, "Clear API key").waitFor();
    assert.ok(JSON.parse(readFileSync(path.join(profile, "provider.json"), "utf8")).encrypted);
    await page.getByLabel("Provider", { exact: true }).selectOption("mock");
    assert.equal(await page.getByLabel("DeepSeek API key", { exact: true }).isVisible(), false);
    await button(page, "Save model").click();
    await page.getByText("Local mock is active.", { exact: true }).waitFor();
    await button(reopenedNav, "PDF").click();
    assert.equal(await page.getByRole("spinbutton", { name: "Pages after", exact: true }).inputValue(), "1");
    assert.equal(await page.getByRole("checkbox", { name: "All pages", exact: true }).isChecked(), true);
    assert.equal(await page.getByRole("spinbutton", { name: "Pages after", exact: true }).isDisabled(), true);
    console.log("Settings icon, shared tabs, detach and dock, provider model selection, key clearing and replacement, and persisted settings passed.");
  } else if (process.argv.includes("--root-context")) {
    await verifyRootContext(page);
    await app.close(); app = undefined;
    page = await launch();
    await page.locator("#resume-forest").click();
    await button(page, "Settings").click();
    const nav = page.getByRole("navigation", { name: "Settings pages" });
    await button(nav, "Conversation").click();
    assert.equal(await page.getByRole("combobox", { name: "Conversation context", exact: true }).inputValue(), "selected-message");
    await page.getByRole("tab", { name: "Settings", exact: true }).press("Delete");
    await button(page.getByRole("navigation", { name: "Research forest" }), "Check the initial PDF page").click();
    const parent = page.getByRole("tabpanel", { name: "Check the initial PDF page", exact: true });
    await button(parent, "Conversation source context").click();
    const conversationDialog = page.getByRole("dialog", { name: "Conversation source context", exact: true });
    const branchContext = conversationDialog.getByRole("combobox", { name: "Context for branches" });
    assert.equal(await branchContext.inputValue(), "full-history");
    await branchContext.selectOption("");
    await button(conversationDialog, "Save source context").click();
    await conversationDialog.waitFor({ state: "hidden" });
    await button(parent, "Conversation source context").click();
    assert.equal(await branchContext.inputValue(), "");
    await button(conversationDialog, "Cancel").click();
    await button(page.getByRole("navigation", { name: "Research forest" }), "mixed-scan.pdf").click();
    await button(page.getByRole("region", { name: "papers/mixed-scan.pdf", exact: true }), "PDF Anchor Context").click();
    const rangeDialog = page.getByRole("dialog", { name: "PDF Anchor Context", exact: true });
    assert.equal(await rangeDialog.getByRole("spinbutton", { name: "Pages after the Anchor" }).inputValue(), "1");
    await rangeDialog.getByRole("checkbox", { name: "Whole PDF" }).check();
    await button(rangeDialog, "Save Anchor Context").click();
    await rangeDialog.waitFor({ state: "hidden" });
    await button(page.getByRole("region", { name: "papers/mixed-scan.pdf", exact: true }), "PDF Anchor Context").click();
    assert.equal(await rangeDialog.getByRole("checkbox", { name: "Whole PDF" }).isChecked(), true);
    await button(rangeDialog, "Reset to Anchor page").click();
    await rangeDialog.waitFor({ state: "hidden" });
    assert.equal(await page.evaluate(async () => {
      const { sessionId, forest } = await window.drawbridge.restoreForest();
      const file = forest.resources.find(entry => entry.relativePath === "papers/mixed-scan.pdf");
      return (await window.drawbridge.readResource(sessionId, file.resourceId)).resource.sourceContext;
    }), undefined);
    console.log("PDF page settings, whole Markdown documents, both conversation scopes, and settings persistence passed.");
  } else if (process.argv.includes("--explorer-panel")) {
    await verifyExplorerPanel(page);
    await app.close(); app = undefined;
    page = await launch();
    await page.locator("#resume-forest").click();
    const toggle = button(page, "Explorer");
    await toggle.waitFor();
    await page.waitForFunction(() => document.querySelector('button[aria-label="Explorer"]')?.getAttribute("aria-expanded") === "false");
    assert.equal(await explorerPanel(page).count(), 0);
    await toggle.click();
    assert.ok((await explorerPanel(page).boundingBox()).x < (await page.locator(".wb-paper-panel:visible").boundingBox()).x);
    assert.deepEqual(errors, []);
    console.log("File Explorer default left dock, native move and resize, detached navigation and file actions, selection, and saved visibility passed.");
  } else if (process.argv.includes("--views-menu")) {
    await verifyViewsMenu(page);
    assert.deepEqual(errors, []);
    console.log("Views keyboard navigation, focus without duplicates, and File Explorer reopen after docked and native closure passed.");
  } else if (process.argv.includes("--collapse-panels")) {
    await verifyPanelCollapse(page);
    assert.deepEqual(errors, []);
    console.log("Dockview collapse preserved the Explorer tree and Raw request JSON in docked and detached groups.");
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
    await button(page, "Settings").click();
    const settings = page.getByRole("navigation", { name: "Settings pages" });
    const web = page.getByRole("checkbox", { name: "Search the web", exact: true });
    for (const kind of ["Markdown", "PDF", "Conversation", "Image"]) {
      await button(settings, kind).click();
      assert.equal(await web.count(), 0);
    }
    console.log("The Root Conversation and four Parent kinds offered their expected tools. Settings still excluded web search after reopening.");
  } else if (process.argv.includes("--documentation")) {
    await verifyDocumentation(page);
    console.log("Documentation opened from Home and the workbench. Every tool page matched across browsing, search, and its Settings information button. Views reused the window and docking preserved its page.");
  } else if (process.argv.includes("--icon-tooltips")) {
    await button(page, "Ask about this document").waitFor();
    await verifyIconTooltips(page);
    console.log("Icon tooltip hover, keyboard focus, toggle labels, and modal controls passed.");
  } else if (process.argv.includes("--region-menu")) {
    await button(page, "mixed-scan.pdf").click();
    const scan = page.getByRole("region", { name: "papers/mixed-scan.pdf", exact: true });
    const chart = await selectScannedChart(page, scan);
    await verifyRegionContext(page, scan);
    await annotate(page, "Add Markdown document", "Chart region", chart);
    await button(page, "Markdown document · Chart region").waitFor();
    console.log("PDF image region: keyboard menu, vertical navigation, focus restoration, and retained region passed.");
  } else if(process.argv.includes("--focus")) {
    await page.getByRole("region",{name:"papers/two-columns.pdf"}).waitFor(); await verifyBackground(page);
    console.log("Background focus and unread passed.");
  } else {
  const layer = page.locator(".wb-text-layer:visible");
  const firstRun = layer.locator("span").filter({hasText:/\S/}).first();
  await firstRun.waitFor();
  await button(page, "Ask about this document").click({ trial: true });
  const repeated = layer.locator("span").filter({hasText:"Keep the source passage in view."});
  assert.equal(await repeated.count(),2);
  const quote = await selectText(repeated.last(), 0, 32);
  await annotate(page,"Add Markdown document","Return to this exact passage.");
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
  await branchPane.waitFor();
  assert.deepEqual(await branchPane.locator(".wb-conversation-actions button:visible").evaluateAll(buttons =>
    buttons.map(button => button.getAttribute("aria-label"))), ["Jump to anchor", "Debug", "Bookmark conversation", "Rename conversation", "Conversation source context"]);
  await branchPane.locator("summary").filter({hasText:"Ancestor path"}).click();
  await button(branchPane,"This PDF passage").waitFor();
  assert.equal(await branchPane.locator(".wb-conversation-label").evaluate(node => node.tagName), "SPAN");
  const sourceIcon = await button(branchPane,"Jump to anchor").locator("path").getAttribute("d");
  const detachIcon = await button(panelGroup(branchPane),"Detach panel").locator("path").getAttribute("d");
  assert.ok(sourceIcon && detachIcon && sourceIcon !== detachIcon);
  await button(branchPane,"Rename conversation").click();
  await branchPane.getByLabel("Conversation label", { exact: true }).fill("Follow-up branch");
  await button(branchPane,"Save conversation label").click();
  await page.getByRole("navigation",{name:"Research forest"}).getByRole("button",{name:"Follow-up branch"}).waitFor();
  const renamedBranch=page.getByRole("tabpanel",{name:"Follow-up branch",exact:true});
  await button(renamedBranch,"Bookmark conversation").click();
  await button(renamedBranch,"Bookmark conversation").and(page.locator('[aria-pressed="true"]')).waitFor();
  await button(renamedBranch,"Jump to anchor").click();
  assert.equal(await page.evaluate(() => getSelection().toString()),answerQuote);
  await button(page.getByRole("tabpanel",{name:"This PDF passage",exact:true}),"Jump to anchor").click();
  await page.locator(".wb-reader-mark.wb-active-mark:visible").first().waitFor();
  await button(page,"Bookmark page").click();
  await page.getByLabel("Zoom", { exact:true }).selectOption("2");
  await layer.locator("span").filter({hasText:/\S/}).first().waitFor();
  await page.locator(".wb-reader-mark.wb-active-mark:visible").first().waitFor();
  const horizontal = await size(page,"ArrowLeft","width");
  await page.keyboard.press("Control+Alt+ArrowDown");
  const dockWidth = await page.locator("#workbench-panel .wb-dock").evaluate(el => el.clientWidth);
  await app.evaluate(({BrowserWindow}) => BrowserWindow.getAllWindows()[0].setContentSize(656,650));
  await page.waitForFunction(before => {
    const viewport = document.querySelector("#workbench-panel .wb-dock");
    const grid = viewport.querySelector(".wb-dock-surface");
    return Math.abs(innerWidth - 656) < 4 && viewport.clientWidth < before &&
      Math.abs(viewport.clientHeight - grid.clientHeight) < 3;
  }, dockWidth);
  const vertical = await size(page,"ArrowUp","height");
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
  await annotate(page,"Add Markdown document","Chart and median equation.", chart);
  await button(scan,"Ask about this document").click();
  await page.getByRole("tabpanel",{name:"Unanchored conversation",exact:true}).waitFor();
  await send(page,"Describe this scanned detail");
  await page.getByText(/mock model cannot interpret the selected page image/i).waitFor();
  assert.ok(readdirSync(folder,{recursive:true}).some(file => file.endsWith(".png")));
  const explorer = page.getByRole("navigation",{name:"Research forest"});
  await button(explorer,"Markdown document · Return to this exact passage.").click();
  const sourceLink = button(page, "Jump to anchor");
  const note = page.locator(".wb-markdown-panel:visible").filter({ has: sourceLink });
  await note.locator(".cm-content").fill("Follow-up anchor");
  await note.locator(".cm-content").getByText("Follow-up anchor", { exact: true }).waitFor();
  await button(explorer,"This PDF passage").click({button:"right"});
  await page.getByRole("menuitem",{name:"Delete conversation"}).click();
  const confirm=page.getByRole("dialog",{name:"Confirm deletion"});
  await confirm.getByText("Conversation · Follow-up branch").waitFor();
  await button(confirm,"Cancel").click();
  await app.close(); app=undefined;
  page = await launch();
  await page.locator('#resume-forest').click();
  await page.getByRole("heading",{name:"Selected papers"}).waitFor();
  await button(page,"This scanned detail").click();
  const scanConversation = page.getByRole("tabpanel", { name: "This scanned detail", exact: true });
  await button(scanConversation,"Jump to anchor").click();
  const restoredScan=page.getByRole("region",{name:"papers/mixed-scan.pdf",exact:true});
  await restoredScan.locator(".wb-active-mark").first().waitFor();
  assert.equal(await restoredScan.getByLabel("Page number").inputValue(),"2");
  assert.equal(await restoredScan.getByLabel("Zoom").inputValue(),"0.5");
  await button(page,"Markdown document · Follow-up anchor").waitFor();
  await button(page,"Markdown document · Chart and median equation.").waitFor();
  const researchFile="attention-is-all-you-need-v7.pdf";
  if (existsSync(path.join(folder,"papers",researchFile))) {
    await button(page,researchFile).click();
    const paper=page.getByRole("region",{name:"papers/"+researchFile,exact:true});
    await paper.locator("input[max]").waitFor();
    await button(paper,"Ask about this document").and(paper.locator("button:enabled")).waitFor();
    const firstPage = paper.locator('[data-pdf-page="1"] .wb-text-layer');
    const abstract="based solely on attention mechanisms";
    assert.equal(await selectPhrase(firstPage,abstract),abstract);
    await annotate(page,"Explain this");
    await page.locator(".wb-history:visible").getByText(/Mock response to “Explain this”/).waitFor();
    const researchChat = page.locator(".wb-chat-panel:visible").filter({ hasText: "Mock response to “Explain this”." });
    await button(researchChat,"Jump to anchor").click();
    await paper.locator(".wb-active-mark").first().waitFor();
    const phrase=await firstPage.evaluate(layer=>layer.textContent.match(/\b\w*(?:ffi|fi|fl|ﬁ|ﬂ)\w*\b/i)?.[0]);
    assert.ok(phrase,"Expected an fi/fl word in the research paper");
    assert.equal(await selectPhrase(firstPage,phrase),phrase);
    await annotate(page,"Add Markdown document","Revisit this abstract phrase.");
    console.log("Verified published-paper abstract, immediate explanation and selection in",phrase);
  } else console.log("Published-paper check skipped; see fixtures/windows/README.md for the pinned PDF.");
  await button(page,"ligature.pdf").click();
  const ligature=page.getByRole("region",{name:"papers/ligature.pdf",exact:true});
  const word=ligature.locator(".wb-text-layer span").filter({hasText:/of(fi|ﬁ)ce/}).first();
  await word.waitFor();
  await button(ligature,"Ask about this document").and(ligature.locator("button:enabled")).waitFor();
  assert.equal((await selectText(word,0,8)).normalize("NFKC"),"office");
  await ligature.locator(".wb-active-mark").first().waitFor();
  await annotate(page,"Add Markdown document","Check the ligature in this word.");
  await verifyBackground(page);
  const navigation=page.getByRole("navigation",{name:"Research forest"});
  await button(navigation,"Follow-up branch").click();
  const reopenedBranch = page.getByRole("tabpanel",{name:"Follow-up branch",exact:true});
  await reopenedBranch.locator(".wb-conversation-label").getByText("Follow-up branch", { exact:true }).waitFor();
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
  await passage.getByLabel("Markdown content or question").fill("Which experiment is this?");
  await button(passage,"Explain this").click();
  const savedChat=page.getByRole("tabpanel",{name:"Which experiment is this?",exact:true});
  await savedChat.locator("article[data-passage-message]").first().waitFor();
  const changed="# Added preface\n\n"+mdContents;
  writeFileSync(mdPath,changed);
  await button(savedChat,"Jump to anchor").click();
  await page.waitForFunction(({from,quote})=>Array.from(document.querySelectorAll(".cm-content")).some(node=>{
    const state=node.cmTile?.root.view.state;
    return state && state.selection.main.from===from && state.sliceDoc(state.selection.main.from,state.selection.main.to)===quote;
  }),{from:changed.lastIndexOf(markdownQuote),quote:markdownQuote});
  await md.locator(".md-saved-passage").first().hover();
  await page.getByRole("tooltip").filter({hasText:"Which experiment is this?"}).waitFor();
  await page.mouse.move(0,0);
  await page.getByRole("tooltip").waitFor({state:"hidden"});
  writeFileSync(mdPath,changed+"\n\n"+targetLine);
  await button(savedChat,"Jump to anchor").click();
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
