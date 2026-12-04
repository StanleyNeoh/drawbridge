import assert from "node:assert/strict";
import { mkdtemp, realpath, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { _electron } from "playwright-core";
import { closeDesktopPanel, openDesktopPanel, panelGroup } from "./workbench-panels.mjs";

const executablePath = createRequire(import.meta.url)("electron");
const desktop = path.resolve(import.meta.dirname, "..");
if (process.versions.bun) {
  const run = Bun.spawn([executablePath, process.argv[1], ...process.argv.slice(2)], {
    cwd: desktop, env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" }, stdout: "inherit", stderr: "inherit",
  });
  process.exit(await run.exited);
}

const temp = await realpath(tmpdir());
const profile = await mkdtemp(path.join(temp, "drawbridge-debug-"));
const { ELECTRON_RUN_AS_NODE, ...env } = process.env;
const control = (scope, name) => scope.getByRole("button", { name, exact: true });
let app;
async function verifyDevTools(window, trigger) {
  await trigger();
  const tabs = await window.evaluate(async window => {
    const target = window.webContents;
    const deadline = Date.now() + 10000;
    let found = [];
    while (Date.now() < deadline) {
      if (target.isDevToolsOpened()) {
        found = await target.devToolsWebContents.executeJavaScript(`(() => {
          const found = new Set();
          function visit(root) {
            for (const node of root.querySelectorAll('*')) {
              if (node.shadowRoot) visit(node.shadowRoot);
              if (node.getAttribute('role') === 'tab') {
                const label = node.textContent.trim();
                if (['Elements', 'Network', 'Console'].includes(label)) found.add(label);
              }
            }
          }
          visit(document);
          return [...found].sort();
        })()`);
        if (found.length === 3) break;
      }
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    if (target.isDevToolsOpened()) await new Promise(resolve => {
      target.once("devtools-closed", resolve);
      target.closeDevTools();
    });
    return found;
  });
  assert.deepEqual(tabs, ["Console", "Elements", "Network"]);
}

function pressF11(window) {
  return window.evaluate(window => {
    window.show();
    window.focus();
    window.webContents.sendInputEvent({ type: "keyDown", keyCode: "F11" });
    window.webContents.sendInputEvent({ type: "keyUp", keyCode: "F11" });
  });
}

async function startConversation(page, name) {
  const question = `Explain worksheet ${name}`;
  const label = `Worksheet ${name}`;
  await control(page, "New chat").click();
  const input = page.locator(".wb-chat-panel:visible").getByRole("textbox", { name: "Question", exact: true });
  await input.fill(question);
  await input.press("Enter");
  const tab = page.getByRole("tab", { name: label, exact: true });
  await tab.waitFor();
  const pane = page.getByRole("tabpanel", { name: label, exact: true });
  await pane.getByText(`Mock response to “${question}”.`, { exact: true }).waitFor();
  return { tab, pane, question, label };
}

async function checkConversationFilter(page) {
  const first = await startConversation(page, "alpha");
  const second = await startConversation(page, "beta");
  assert.equal(await first.tab.count(), 1);
  assert.equal(await second.tab.count(), 1);
  const history = await page.evaluate(async () => window.drawbridge.listModelCalls((await window.drawbridge.restoreForest()).sessionId));

  async function checkRows(inspector, conversation) {
    await inspector.locator(".wb-model-scope").getByText(conversation.label, { exact: true }).waitFor();
    const labelCall = history.find(call => call.feature === "Conversation label" && call.conversation?.label === conversation.question);
    assert.ok(labelCall?.hasResponse);
    const expected = history.filter(call => call.conversation?.id === labelCall.conversation.id);
    assert.deepEqual(expected.map(call => call.feature).sort(), ["Conversation label", "Conversation reply"]);
    const rows = inspector.locator("button[data-call-id]");
    await rows.nth(1).waitFor();
    assert.deepEqual(await rows.evaluateAll(buttons => buttons.map(button => button.dataset.callId)), expected.map(call => call.id));
  }

  const model = await openDesktopPanel(app, () => control(second.pane, "Debug").press("Enter"), "Provider traffic");
  const detached = await app.browserWindow(model.page);
  await verifyDevTools(detached, () => pressF11(detached));
  await checkRows(model.panel, second);
  await first.tab.click();
  await control(first.pane, "Debug").click();
  await checkRows(model.panel, first);
  await closeDesktopPanel(model.panel);

  await first.tab.hover();
  await first.tab.locator(".dv-default-tab-action").click();
  await first.tab.waitFor({ state: "detached" });
  await page.getByRole("navigation", { name: "Research forest" }).getByRole("button", { name: first.label, exact: true }).click();
  const reopened = await openDesktopPanel(app, () => control(first.pane, "Debug").click(), "Provider traffic");
  await reopened.panel.getByText("No Provider traffic.", { exact: true }).waitFor();
  const firstId = history.find(call => call.conversation?.label === first.question)?.conversation.id;
  assert.ok(firstId);
  const entry = await page.evaluate(async id => {
    const session = await window.drawbridge.restoreForest();
    const job = await window.drawbridge.ask(session.sessionId, null, "Review the worksheet assumptions", id);
    return { sessionId: session.sessionId, ...job };
  }, firstId);
  await page.waitForFunction(async ({ sessionId, chatId, attemptId }) => {
    const chat = await window.drawbridge.readChat(sessionId, chatId);
    return chat.turns.some(turn => turn.attempt.id === attemptId && turn.attempt.status === "completed");
  }, entry);
  const newRows = reopened.panel.locator("button[data-call-id]");
  await newRows.waitFor();
  const [newId] = await newRows.evaluateAll(buttons => buttons.map(button => button.dataset.callId));
  assert.equal(await newRows.count(), 1);
  assert.equal(history.some(call => call.id === newId), false);
  await closeDesktopPanel(reopened.panel);
}

try {
  app = await _electron.launch({ executablePath, args: [desktop, "--drawbridge-hidden", "--user-data-dir=" + profile], env });
  const page = await app.firstWindow();
  await page.waitForURL("drawbridge://app/index.html", { waitUntil: "domcontentloaded" });
  const main = await app.browserWindow(page);
  await verifyDevTools(main, async () => {
    await control(page, "Debug").press("Enter");
    await page.getByRole("menuitem", { name: "Inspect element", exact: true }).press("Enter");
  });
  await verifyDevTools(main, () => pressF11(main));

  await control(page, "Open example paper").click();
  await page.getByRole("region", { name: "Workbench", exact: true }).waitFor();
  const result = await page.evaluate(async () => {
    const session = await window.drawbridge.restoreForest();
    await window.drawbridge.clearModelCalls("forest", session.sessionId);
    const seen = [];
    for (let n = 0; n < 30; n++) {
      await window.drawbridge.complete(session.sessionId, `Suggestion ${n}`);
      seen.push((await window.drawbridge.listModelCalls(session.sessionId))[0].id);
    }
    const history = await window.drawbridge.listModelCalls(session.sessionId);
    return { actual: history.map(call => call.id), expected: seen.reverse(),
      oldest: history.filter(call => call.startedAt === history.at(-1).startedAt).map(call => call.id),
      oldestRecord: await window.drawbridge.readModelCall(history.at(-1).id, session.sessionId, "forest") };
  });
  assert.equal(result.actual.length, 30);
  assert.deepEqual(result.actual, result.expected);
  assert.ok(result.oldestRecord);
  await control(page, "Views").click();
  await page.getByRole("menuitem", { name: "Provider traffic", exact: true }).click();
  await main.evaluate(window => window.setContentSize(800, 600));
  await page.waitForFunction(() => innerWidth <= 810);
  const modelCalls = page.getByRole("tabpanel", { name: "Provider traffic", exact: true });
  const table = modelCalls.getByRole("table", { name: "Provider traffic", exact: true });
  const rowButtons = table.locator("button[data-call-id]");
  await rowButtons.nth(24).waitFor();
  assert.equal(await rowButtons.count(), 25);
  assert.equal(await rowButtons.first().getAttribute("data-call-id"), result.expected[0]);
  await control(modelCalls, "Next").press("Enter");
  await modelCalls.getByText("Page 2 of 2", { exact: true }).waitFor();
  assert.equal(await rowButtons.first().getAttribute("data-call-id"), result.expected[25]);
  const filter = modelCalls.getByRole("searchbox", { name: "Search Provider traffic" });
  await filter.fill("DeepSeek");
  await modelCalls.getByText("No matching requests.", { exact: true }).waitFor();
  await filter.fill("Local mock");
  await control(modelCalls, "Filters").press("Space");
  const destination = table.getByRole("searchbox", { name: "Filter Provider", exact: true });
  await destination.fill("Other provider");
  await modelCalls.getByText("No matching requests.", { exact: true }).waitFor();
  await destination.fill("mock");
  const time = table.getByRole("columnheader", { name: "Time" });
  await time.getByRole("button").press("Enter");
  if (await time.getAttribute("aria-sort") === "descending") await time.getByRole("button").press("Enter");
  assert.equal(await time.getAttribute("aria-sort"), "ascending");
  assert.ok(result.oldest.includes(await rowButtons.first().getAttribute("data-call-id")));
  const inspectedId = await rowButtons.nth(1).getAttribute("data-call-id");
  const inspectedRow = rowButtons.nth(1).locator("xpath=ancestor::tr");
  await inspectedRow.getByText(inspectedId, { exact: true }).click();
  const detail = page.getByRole("tabpanel", { name: "Provider traffic details", exact: true });
  await detail.waitFor();
  const listBox = await panelGroup(modelCalls).boundingBox();
  const detailBox = await panelGroup(detail).boundingBox();
  assert.ok(detailBox.x >= listBox.x + listBox.width - 2);
  assert.equal(await rowButtons.nth(1).getAttribute("aria-pressed"), "true");
  await control(detail, "Raw JSON").click();
  const request = JSON.parse(await detail.locator("pre").textContent());
  assert.match(request.prefix, /^Suggestion \d+$/);
  await control(detail, "Structured JSON").click();
  await detail.getByRole("group", { name: "Payload JSON" }).waitFor();
  await control(detail, "Response").press("Space");
  await detail.getByText("This follows from the source evidence.", { exact: true }).waitFor();
  await modelCalls.getByRole("searchbox", { name: "Search Provider traffic" }).fill("");
  await destination.fill("");
  await rowButtons.nth(2).press("Enter");
  const detailTabs = page.getByRole("tab", { name: "Provider traffic details", exact: true });
  assert.equal(await detailTabs.count(), 2);
  await rowButtons.nth(2).press("Enter");
  assert.equal(await detailTabs.count(), 2);
  await panelGroup(modelCalls).getByRole("button", { name: "Close", exact: true }).click();
  assert.equal(await detailTabs.count(), 2);
  await control(page, "Views").click();
  await page.getByRole("menuitem", { name: "Provider traffic", exact: true }).click();
  await control(modelCalls, "Clear Forest history").click();
  const confirmation = modelCalls.getByRole("dialog", { name: "Clear Forest history" });
  await control(confirmation, "Clear Forest history").click();
  await modelCalls.getByText("No Provider traffic.", { exact: true }).waitFor();
  assert.deepEqual(await page.evaluate(async () => window.drawbridge.listModelCalls((await window.drawbridge.restoreForest()).sessionId)), []);
  await detailTabs.first().waitFor({ state: "detached" });
  await control(modelCalls, "Clear Forest history").press("Escape");
  await modelCalls.waitFor({ state: "detached" });
  await checkConversationFilter(page);
  console.log("Debug menu and F11 reached Elements, Network, and Console. Views opened the shared Provider traffic table with search, filters, sorting, pagination, and docked details.");
  console.log("Conversation Debug isolated two open conversations, included their label calls, and excluded earlier calls after reopening a tab.");
} finally {
  if (app) {
    // The profile is disposable and this test does not exercise the shutdown prompt.
    const closed = app.waitForEvent("close", { timeout: 10000 });
    await app.evaluate(({ app }) => { setTimeout(() => app.exit(0), 50); });
    await closed;
  }
  const resolved = await realpath(profile);
  if (path.dirname(resolved) === temp && path.basename(resolved).startsWith("drawbridge-debug-")) {
    await rm(resolved, { recursive: true, force: true, maxRetries: 8, retryDelay: 100 });
  }
}
