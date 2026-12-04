import assert from "node:assert/strict";
import { copyFile, cp, mkdtemp, readFile, realpath, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { _electron } from "playwright-core";
import { annotate } from "./selected-passage.mjs";
import { dockDesktopPanel, openDesktopPanel } from "./workbench-panels.mjs";

const executablePath = createRequire(import.meta.url)("electron");
const desktop = path.resolve(import.meta.dirname, "..");
if (process.versions.bun) {
  const run = Bun.spawn([executablePath, process.argv[1], ...process.argv.slice(2)], {
    cwd: desktop, env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" }, stdout: "inherit", stderr: "inherit",
  });
  process.exit(await run.exited);
}
const temp = await realpath(tmpdir());
const scratch = await mkdtemp(path.join(temp, "drawbridge-window-tabs-"));
const forest = path.join(scratch, "Forest");
const overflow = process.argv.includes("--tab-overflow");
const explorerLayout = process.argv.includes("--explorer-layout");
const overflowPdf = "Long document title with evidence, cited passages, and research workspace navigation.pdf";
const extraPdfs = Array.from({ length: 7 }, (_, index) => `Additional evidence and context fixture ${index + 1}.pdf`);
const { ELECTRON_RUN_AS_NODE, ...env } = process.env;
let app;
const button = (root, name) => root.getByRole("button", { name, exact: true });
const tab = (root, name) => root.getByRole("tab", { name, exact: true });
const group = item => item.locator("xpath=ancestor::*[contains(concat(' ', normalize-space(@class), ' '), ' dv-groupview ')][1]");

async function fullscreen(page, group) {
  const before = await group.boundingBox();
  await button(group, "Enter fullscreen").click();
  await page.waitForFunction(() => !!document.fullscreenElement);
  await button(group, "Exit fullscreen").click();
  await page.waitForFunction(() => !document.fullscreenElement);
  await button(group, "Enter fullscreen").waitFor();
  await group.evaluate((node, size) => new Promise((resolve, reject) => {
    const deadline = performance.now() + 3000;
    function check() {
      const current = node.getBoundingClientRect();
      if (Math.abs(size.width - current.width) <= 2 && Math.abs(size.height - current.height) <= 2) resolve();
      else if (performance.now() > deadline) reject(new Error(JSON.stringify({ before: size, after: current.toJSON() })));
      else requestAnimationFrame(check);
    }
    check();
  }), before);
  const after = await group.boundingBox();
  assert.ok(Math.abs(before.width - after.width) <= 2 && Math.abs(before.height - after.height) <= 2,
    JSON.stringify({ before, after }));
}

async function detach(page, name) {
  const [child] = await Promise.all([
    app.waitForEvent("window", { timeout: 10000 }),
    button(group(tab(page, name)), "Detach panel").click(),
  ]);
  await child.waitForURL("drawbridge://app/popout.html");
  child.setDefaultTimeout(10000);
  child.on("pageerror", error => console.error(error));
  await tab(child, name).waitFor();
  return child;
}

async function dock(child, name) {
  await Promise.all([child.waitForEvent("close"), button(group(tab(child, name)), "Dock panel").click()]);
}

async function selectTab(page, name) {
  const control = tab(page, name);
  await control.click();
  await control.and(page.locator('[aria-selected="true"]')).waitFor();
}

async function checkTabTheme(main, child, selected, inactive) {
  for (const theme of ["dark", "light"]) {
    await main.locator("html").evaluate((node, value) => { node.dataset.theme = value; }, theme);
    await child.waitForFunction(value => document.documentElement.dataset.theme === value, theme);
    const colors = await Promise.all([selected, inactive].map(name => tab(child, name).evaluate(node => {
      const { color, backgroundColor } = getComputedStyle(node);
      return { color, backgroundColor };
    })));
    assert.notDeepEqual(colors[0], colors[1]);
  }
}

async function checkSingleTabTheme(main, child, name) {
  for (const theme of ["dark", "light"]) {
    await main.locator("html").evaluate((node, value) => { node.dataset.theme = value; }, theme);
    await child.waitForFunction(value => document.documentElement.dataset.theme === value, theme);
    const titleTab = group(tab(child, name)).locator(".wb-window-titlebar.dv-single-tab").getByRole("tab", { name, exact: true });
    assert.equal(await titleTab.evaluate(node => getComputedStyle(node).backgroundColor), "rgba(0, 0, 0, 0)");
  }
}

async function resizeWindow(page, width, height) {
  const handle = await app.browserWindow(page);
  try { await handle.evaluate((win, size) => win.setContentSize(...size), [width, height]); }
  finally { await handle.dispose(); }
  await page.waitForFunction(expected => Math.abs(innerWidth - expected) < 4, width);
}

async function checkSingleTitle(page, name, overflowing) {
  const bar = group(tab(page, name)).locator(".wb-window-titlebar.dv-single-tab");
  const strip = bar.locator(".dv-tabs-container");
  await strip.evaluate(node => { node.scrollLeft = 0; });
  const expected = bar.locator(overflowing ? "[data-tab-overflow]" : ":not([data-tab-overflow])");
  await strip.and(expected).waitFor();
  const layout = await bar.evaluate(node => {
    const strip = node.querySelector(".dv-tabs-container");
    const controls = node.querySelector(".wb-panel-header-actions");
    const title = strip.querySelector(".dv-default-tab-content");
    return {
      titleFitsInTab: title.scrollWidth <= title.clientWidth + 1,
      titleRight: title.getBoundingClientRect().right,
      stripRight: strip.getBoundingClientRect().right,
      controlsLeft: controls.getBoundingClientRect().left,
      controlsRight: controls.getBoundingClientRect().right,
      barRight: node.getBoundingClientRect().right,
      mask: getComputedStyle(strip).maskImage,
    };
  });
  assert.ok(layout.titleFitsInTab, JSON.stringify(layout));
  assert.ok(layout.controlsLeft >= layout.stripRight, JSON.stringify(layout));
  assert.ok(layout.controlsRight <= layout.barRight + 1, JSON.stringify(layout));
  if (overflowing) {
    assert.ok(layout.controlsLeft - layout.stripRight <= 8, JSON.stringify(layout));
    assert.ok(layout.titleRight > layout.stripRight, JSON.stringify(layout));
    assert.match(layout.mask, /100% - 8px/);
  } else {
    assert.ok(layout.titleRight <= layout.stripRight, JSON.stringify(layout));
    assert.equal(layout.mask, "none");
  }
  for (const action of ["Collapse panel", "Enter fullscreen", "Close"]) await button(bar, action).waitFor();
}

async function inspectOverflow(page, name) {
  const windowGroup = group(tab(page, name));
  const bar = windowGroup.locator(".wb-window-titlebar");
  const strip = bar.locator(".dv-tabs-container");
  const controls = bar.locator(".wb-panel-header-actions");
  await strip.evaluate(node => { node.scrollLeft = 0; });
  await strip.and(bar.locator("[data-tab-overflow]")).waitFor();
  assert.notEqual(await strip.evaluate(node => getComputedStyle(node).maskImage), "none");
  const before = await controls.boundingBox();
  await strip.hover();
  await page.mouse.wheel(0, 3000);
  await strip.evaluate(node => new Promise((resolve, reject) => {
    const deadline = performance.now() + 2500;
    function check() {
      if (node.scrollLeft > 100) resolve();
      else if (performance.now() > deadline) reject(new Error("The tab strip did not scroll."));
      else requestAnimationFrame(check);
    }
    check();
  }));
  const after = await controls.boundingBox();
  assert.deepEqual(after, before);
  await selectTab(page, name);
  return windowGroup;
}

async function checkOverflow(page, tree, pdf) {
  await button(tree, pdf).click();
  const first = group(tab(page, pdf));
  for (const other of ["two-columns.pdf", "reading-drift.md", "mixed-scan.pdf"]) {
    const existing = tab(first, other);
    if (await existing.count()) {
      await existing.press("Delete");
      await existing.waitFor({ state: "detached" });
    }
  }
  await first.locator(".wb-window-titlebar.dv-single-tab").getByRole("tab", { name: pdf, exact: true }).waitFor();
  assert.equal(await first.locator(".dv-default-tab-action:visible").count(), 0);
  await checkSingleTabTheme(page, page, pdf);
  await checkSingleTabTheme(page, page, "File Explorer");
  await resizeWindow(page, 520, 660);
  await checkSingleTitle(page, "File Explorer", false);
  await checkSingleTitle(page, pdf, true);
  await resizeWindow(page, 1240, 800);
  await checkSingleTitle(page, "File Explorer", false);
  await checkSingleTitle(page, pdf, false);
  const explorer = await detach(page, "File Explorer");
  await checkSingleTabTheme(page, explorer, "File Explorer");
  for (const width of [275, 660]) {
    await resizeWindow(explorer, width, 420);
    await checkSingleTitle(explorer, "File Explorer", false);
  }
  await dock(explorer, "File Explorer");
  const documentWindow = await detach(page, pdf);
  await resizeWindow(documentWindow, 275, 420);
  await checkSingleTitle(documentWindow, pdf, true);
  await resizeWindow(documentWindow, 740, 460);
  await checkSingleTitle(documentWindow, pdf, false);
  await dock(documentWindow, pdf);
  for (const name of extraPdfs) await button(tree, name).click();
  const last = extraPdfs.at(-1);
  const docked = await inspectOverflow(page, last);
  await button(docked, "Collapse panel").click();
  await button(page.getByRole("navigation", { name: "Collapsed windows" }), "Expand " + last).click();
  await tab(page, last).and(page.locator('[aria-selected="true"]')).waitFor();
  const child = await detach(page, last);
  const handle = await app.browserWindow(child);
  try { await handle.evaluate(win => win.setContentSize(450, 400)); }
  finally { await handle.dispose(); }
  const detached = await inspectOverflow(child, last);
  await button(detached, "Collapse panel").click();
  await button(detached, "Expand panel").click();
  await button(detached, "Collapse panel").waitFor();
  await dock(child, last);
  await tab(page, last).waitFor();
  for (const name of extraPdfs) await tab(page, name).press("Delete");
  await group(tab(page, pdf)).locator(".wb-window-titlebar.dv-single-tab").waitFor();
  assert.equal(await group(tab(page, pdf)).locator(".dv-default-tab-action:visible").count(), 0);
  console.log("Shared title bars passed single/multiple tab transitions, collapse, fade, horizontal scrolling, and fixed controls in both layouts.");
}

try {
  await cp(path.join(desktop, "fixtures/windows/forest"), forest, { recursive: true });
  if (overflow) {
    for (const name of [overflowPdf, ...extraPdfs]) await copyFile(path.join(forest, "papers", "two-columns.pdf"), path.join(forest, "papers", name));
  }
  app = await _electron.launch({ executablePath, args: [desktop, "--drawbridge-hidden", "--user-data-dir=" + path.join(scratch, "profile")],
    env, timeout: 15000 });
  const page = await app.firstWindow();
  page.setDefaultTimeout(10000);
  page.on("pageerror", error => console.error(error));
  page.on("console", msg => { if (["error", "warning", "debug"].includes(msg.type())) console.error(msg.text()); });
  await page.waitForURL("drawbridge://app/index.html", { waitUntil: "domcontentloaded" });
  await app.evaluate(({ dialog }, folder) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [folder] }); }, forest);
  await button(page, "Open forest").click();
  const tree = page.getByRole("navigation", { name: "Research forest" });
  const pdf = "two-columns.pdf", scan = "mixed-scan.pdf";
  if (explorerLayout) await checkExplorerLayout(page);
  else if (overflow) await checkOverflow(page, tree, overflowPdf);
  else await checkRoundTrips(page, tree, pdf, scan);
} catch (error) {
  console.error(await app?.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map(win => ({ url: win.webContents.getURL(), title: win.getTitle() }))));
  for (const page of app?.windows() ?? []) console.error(page.url(), await page.locator(".wb-layout-status").allTextContents().catch(() => []));
  const layout = await readFile(path.join(scratch, "profile", "workbench-layout.json"), "utf8").catch(() => "");
  console.error(layout);
  throw error;
} finally {
  await app?.close();
  const target = await realpath(scratch);
  if (path.dirname(target) === temp && path.basename(target).startsWith("drawbridge-window-tabs-")) {
    await rm(target, { recursive: true, force: true, maxRetries: 5 }).catch(error => console.warn(error.message));
  }
}

async function checkExplorerLayout(page) {
  await resizeWindow(page, 1240, 800);
  const explorer = group(tab(page, "File Explorer"));
  const width = (await explorer.boundingBox()).width;
  await button(page, "New chat").click();
  await tab(page, "New chat").waitFor();
  await expectWidth(explorer, width);
  await tab(page, "New chat").press("Delete");
  await tab(page, "New chat").waitFor({ state: "detached" });
  await expectWidth(explorer, width);

  const bounds = await explorer.boundingBox();
  await page.mouse.move(bounds.x + bounds.width, bounds.y + bounds.height / 2);
  await page.mouse.down();
  await page.mouse.move(bounds.x + bounds.width + 140, bounds.y + bounds.height / 2, { steps: 8 });
  await page.mouse.up();
  await expectWidth(explorer, width + 140);
  await button(page, "New chat").click();
  await tab(page, "New chat").waitFor();
  await expectWidth(explorer, width + 140);

  const restore = button(page.getByRole("navigation", { name: "Collapsed windows" }), "Expand File Explorer");
  await resizeWindow(page, 500, 660);
  await restore.waitFor();
  await tab(page, "File Explorer").waitFor({ state: "hidden" });
  await resizeWindow(page, 1240, 800);
  await expectWidth(explorer, width + 140);
  await restore.waitFor({ state: "hidden" });

  await resizeWindow(page, 500, 660);
  await restore.click();
  await tab(page, "File Explorer").waitFor();
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  assert.ok(await tab(page, "File Explorer").isVisible());
  await resizeWindow(page, 510, 660);
  await restore.waitFor();
  await resizeWindow(page, 1240, 800);
  await expectWidth(explorer, width + 140);
  await button(explorer, "Collapse panel").click();
  await resizeWindow(page, 500, 660);
  await resizeWindow(page, 1240, 800);
  await restore.click();
  await expectWidth(explorer, width + 140);

  const chatTab = tab(page, "New chat");
  const start = await tab(page, "File Explorer").boundingBox();
  const end = await group(chatTab).locator(".dv-void-container").boundingBox();
  await page.mouse.move(start.x + start.width / 2, start.y + start.height / 2);
  await page.mouse.down();
  await page.mouse.move(end.x + end.width / 2, end.y + end.height / 2, { steps: 15 });
  await page.mouse.move(end.x + end.width / 2 + 2, end.y + end.height / 2);
  await page.mouse.up();
  await tab(group(chatTab), "File Explorer").waitFor();
  await selectTab(page, "File Explorer");
  const sharedWidth = (await group(chatTab).boundingBox()).width;
  await resizeWindow(page, 900, 800);
  await selectTab(page, "File Explorer");
  assert.ok((await group(chatTab).boundingBox()).width < sharedWidth - 30);
  await tab(page, "File Explorer").press("Control+Alt+ArrowRight");
  await expectWidth(explorer, width + 140);
  assert.ok((await explorer.boundingBox()).x > (await group(chatTab).boundingBox()).x);

  await app.close();
  app = await _electron.launch({ executablePath, args: [desktop, "--drawbridge-hidden", "--user-data-dir=" + path.join(scratch, "profile")],
    env, timeout: 15000 });
  const reopened = await app.firstWindow();
  await reopened.locator("#resume-forest").click();
  const reopenedExplorer = group(tab(reopened, "File Explorer"));
  await expectWidth(reopenedExplorer, width + 140);
  assert.ok((await reopenedExplorer.boundingBox()).x > (await group(tab(reopened, "New chat")).boundingBox()).x);
  console.log("Forest Explorer preserved its preferred width and dock position through neighboring groups, rail collapse, shared tabs, and reopening.");
}

async function expectWidth(windowGroup, width) {
  await windowGroup.evaluate((node, expected) => new Promise((resolve, reject) => {
    const deadline = performance.now() + 2500;
    function check() {
      const actual = node.getBoundingClientRect().width;
      if (Math.abs(actual - expected) <= 1) resolve();
      else if (performance.now() >= deadline) reject(new Error(`Expected a width of ${expected}px, got ${actual}px`));
      else requestAnimationFrame(check);
    }
    check();
  }), width);
}

async function checkRoundTrips(page, tree, pdf, scan) {
  await button(tree, pdf).click();
  await button(tree, scan).click();
  await tab(page, pdf).click();
  await button(page, "Ask about this document").click();
  await tab(page, "Unanchored conversation").waitFor();
  await button(page, "New chat").click();
  await tab(page, "New chat").waitFor();
  await fullscreen(page, group(tab(page, "File Explorer")));
  const forestGroup = group(tab(page, pdf));
  await fullscreen(page, forestGroup);
  const reader = await detach(page, pdf);
  await selectTab(reader, scan);
  await selectTab(reader, pdf);
  await checkTabTheme(page, reader, pdf, scan);
  await fullscreen(reader, group(tab(reader, pdf)));
  const text = reader.getByRole("region", { name: "papers/" + pdf, exact: true })
    .locator(".wb-text-layer span").filter({ hasText: "Keep the source passage in view." }).first();
  await text.evaluate(node => {
    const range = document.createRange();
    range.selectNodeContents(node);
    const selection = document.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
  });
  await reader.locator(".wb-active-mark").first().waitFor();
  await annotate(reader, "Add Markdown document", "Note from the detached PDF");
  assert.equal(await tab(page, "New chat").count(), 1);
  await dock(reader, pdf);
  await tab(page, pdf).waitFor();
  const chat = await detach(page, "New chat");
  await tab(chat, "Unanchored conversation").click();
  await fullscreen(chat, group(tab(chat, "Unanchored conversation")));
  await tab(chat, "New chat").click();
  assert.equal(await button(chat, "Jump to anchor").count(), 0);
  await chat.getByRole("textbox", { name: "Question" }).fill("Explain native window tabs");
  await button(chat, "Send question").click();
  await tab(chat, "Native window tabs").waitFor();
  const header = chat.locator(".wb-chat-panel:visible .wb-conversation-header");
  await button(header, "Rename conversation").click();
  await header.getByRole("textbox", { name: "Conversation label" }).fill("A detachable conversation");
  await button(header, "Save conversation label").click();
  await button(header, "Bookmark conversation").click();
  await button(header, "Bookmark conversation").and(chat.locator('[aria-pressed="true"]')).waitFor();
  await dock(chat, "A detachable conversation");
  await tab(page, "A detachable conversation").waitFor();
  await tab(page, "Unanchored conversation").click();
  await fullscreen(page, group(tab(page, "Unanchored conversation")));
  await tab(page, pdf).click();
  const selected = page.locator(".wb-text-layer:visible span").filter({ hasText: /\S/ }).first();
  await selected.evaluate(node => {
    const range = document.createRange();
    range.selectNodeContents(node);
    const selection = document.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
  });
  await annotate(page, "Explain this", "Explain this selected line");
  await tab(page, "This selected line").waitFor();
  await button(page, "Jump to anchor").click();
  await tab(page, pdf).and(page.locator('[aria-selected="true"]')).waitFor();
  const docs = await openDesktopPanel(app, () => button(page, "Documentation").click(), "Documentation");
  await dockDesktopPanel(app, page, docs.page, docs.panel, "Documentation");
  const source = await tab(page, "Documentation").boundingBox();
  const target = await group(tab(page, pdf)).locator(".dv-void-container").boundingBox();
  const start = { x: source.x + source.width / 2, y: source.y + source.height / 2 };
  const end = { x: target.x + target.width / 2, y: target.y + target.height / 2 };
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(end.x, end.y, { steps: 12 });
  await page.mouse.move(end.x + 1, end.y);
  await page.mouse.up();
  await tab(group(tab(page, pdf)), "Documentation").waitFor();
  await tab(page, pdf).click();
  await app.close();
  app = await _electron.launch({ executablePath, args: [desktop, "--drawbridge-hidden", "--user-data-dir=" + path.join(scratch, "profile")],
    env, timeout: 15000 });
  const reopened = await app.firstWindow();
  await reopened.locator("#resume-forest").click();
  await tab(reopened, pdf).waitFor();
  assert.equal(await tab(reopened, "Documentation").count(), 0);
  await selectTab(reopened, "A detachable conversation");
  const restoredConversation = reopened.getByRole("tabpanel", { name: "A detachable conversation", exact: true });
  await button(restoredConversation, "Bookmark conversation").and(reopened.locator('[aria-pressed="true"]')).waitFor();
  console.log("Native windows preserved tabs, fullscreen layout, detached PDF selections, anchored navigation, and saved conversation metadata.");
}
