import assert from "node:assert/strict";
import { mkdtemp, realpath, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { _electron } from "playwright-core";
import { closeDesktopPanel, openDesktopPanel } from "./workbench-panels.mjs";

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
  const history = await page.evaluate(() => window.drawbridge.listModelCalls());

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

  const model = await openDesktopPanel(app, () => control(second.pane, "Debug").press("Enter"), "Model calls");
  await checkRows(model.panel, second);
  await first.tab.click();
  await control(first.pane, "Debug").click();
  await checkRows(model.panel, first);
  await closeDesktopPanel(model.panel);

  await first.tab.hover();
  await first.tab.locator(".dv-default-tab-action").click();
  await first.tab.waitFor({ state: "detached" });
  await page.getByRole("navigation", { name: "Research forest" }).getByRole("button", { name: first.label, exact: true }).click();
  const reopened = await openDesktopPanel(app, () => control(first.pane, "Debug").click(), "Model calls");
  await reopened.panel.getByText("No model calls.", { exact: true }).waitFor();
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
    await window.drawbridge.clearModelCalls();
    const seen = [];
    for (let n = 0; n <= 100; n++) {
      await window.drawbridge.complete(session.sessionId, `Suggestion ${n}`);
      seen.push((await window.drawbridge.listModelCalls())[0].id);
    }
    const history = await window.drawbridge.listModelCalls();
    return { actual: history.map(call => call.id), expected: seen.slice(1).reverse(), evicted: await window.drawbridge.readModelCall(seen[0]) };
  });
  assert.equal(result.actual.length, 100);
  assert.deepEqual(result.actual, result.expected);
  assert.equal(result.evicted, undefined);
  await control(page, "Debug").click();
  const debug = await openDesktopPanel(app, () => page.getByRole("menuitem", { name: "Model calls", exact: true }).click(), "Model calls");
  const detached = await app.browserWindow(debug.page);
  await verifyDevTools(detached, () => pressF11(detached));
  const rows = debug.panel.getByRole("table", { name: "Model calls", exact: true }).getByRole("row");
  assert.equal(await rows.count(), 101);
  const filter = debug.panel.getByRole("searchbox", { name: "Filter calls" });
  await filter.fill("DeepSeek");
  await debug.panel.getByText("No matching calls.", { exact: true }).waitFor();
  await filter.fill("Local mock");
  const row = rows.nth(2);
  await row.getByRole("button").press("Enter");
  assert.equal(await row.getByRole("button").getAttribute("aria-pressed"), "true");
  await control(debug.panel, "Response").press("Space");
  await debug.panel.getByText("This follows from the source evidence.", { exact: true }).waitFor();
  await control(debug.panel, "Clear").click();
  await debug.panel.getByText("No model calls.", { exact: true }).waitFor();
  assert.deepEqual(await page.evaluate(() => window.drawbridge.listModelCalls()), []);
  await closeDesktopPanel(debug.panel);
  await checkConversationFilter(page);
  console.log("Debug menu and F11 reached Elements, Network, and Console. Model calls filtered, selected, evicted, and cleared in the shared panel.");
  console.log("Conversation Debug isolated two open conversations, included their label calls, and excluded earlier calls after reopening a tab.");
} finally {
  await app?.close();
  const resolved = await realpath(profile);
  if (path.dirname(resolved) === temp && path.basename(resolved).startsWith("drawbridge-debug-")) {
    await rm(resolved, { recursive: true, force: true, maxRetries: 8, retryDelay: 100 });
  }
}
