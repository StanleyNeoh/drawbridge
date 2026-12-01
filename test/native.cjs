const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const vscode = require("vscode");
const { setTimeout: delay } = require("node:timers/promises");
const puppeteer = require("puppeteer-core");

async function findWebview(browser, selector, predicate = () => true) {
  const deadline = Date.now() + 15000;
  do {
    for (const page of await browser.pages()) {
      for (const frame of page.frames()) {
        // VS Code replaces iframe targets when it reveals or moves an editor.
        try { if (await frame.$(selector) && await frame.evaluate(predicate)) return frame; }
        catch (error) { if (!/detached|context|session closed|target closed/i.test(error.message)) throw error; }
      }
    }
    await delay(100);
  } while (Date.now() < deadline);
  const visible = [];
  for (const page of await browser.pages()) {
    for (const frame of page.frames()) {
      try {
        const state = await frame.evaluate(() => ({
          surface: document.body?.dataset.surface, title: document.getElementById("title")?.textContent,
          status: document.getElementById("status")?.textContent, answers: document.querySelectorAll(".answer").length,
          notices: [...document.querySelectorAll(".notification-list-item-message")].map(node => node.textContent)
        }));
        if (state.surface || state.status || state.notices.length) visible.push(state);
      } catch { /* The workbench can dispose a frame while collecting diagnostics. */ }
    }
  }
  throw new Error("Timed out locating native webview " + selector + " " + JSON.stringify(visible));
}

async function readAndBranch(browser, uri) {
  await vscode.commands.executeCommand("vscode.openWith", uri, "drawbridge.reader");
  const reader = await findWebview(browser, ".textLayer span", () => !document.querySelector("#status")?.textContent);
  const quote = await reader.evaluate(() => {
    const span = [...document.querySelectorAll(".textLayer span")].find(item => item.textContent.trim().length > 7);
    const range = document.createRange();
    range.selectNodeContents(span);
    const selection = getSelection();
    selection.removeAllRanges(); selection.addRange(range);
    return selection.toString();
  });
  assert.ok(quote.trim());
  await reader.waitForFunction(() => !document.getElementById("ask").disabled);
  await reader.click("#ask");
  const chat = await findWebview(browser, "#question", () => !document.querySelector("#source").hidden);
  assert.equal(await chat.$eval("#quote", node => node.textContent), quote);
  await chat.type("#question", "Explain this passage.");
  await chat.click("#send");
  await reader.click("#next");
  await reader.waitForFunction(() => document.getElementById("page-number").value === "2");
  await chat.waitForSelector(".answer[data-answer-id]", { timeout: 15000 });
  const anchor = await chat.evaluate(() => {
    const node = document.querySelector(".answer");
    const text = document.createTreeWalker(node, NodeFilter.SHOW_TEXT).nextNode();
    const range = document.createRange();
    range.setStart(text, 0); range.setEnd(text, Math.min(12, text.length));
    getSelection().removeAllRanges(); getSelection().addRange(range);
    return range.toString();
  });
  await chat.waitForFunction(() => !document.getElementById("branch-answer").disabled);
  await chat.click("#branch-answer");
  const branch = await findWebview(browser, "#answer-quote", () => Boolean(document.querySelector("#answer-quote").textContent));
  assert.equal(await branch.$eval("#answer-quote", n => n.textContent), anchor);
  await branch.type("#question", "Why this phrase?");
  await branch.click("#send");
  await branch.waitForSelector(".answer[data-answer-id]", { timeout: 15000 });
  await branch.click("#parent-answer");
  const parent = await findWebview(browser, ".answer", () => Boolean(getSelection().toString()));
  assert.equal(await parent.evaluate(() => getSelection().toString()), anchor);
  await parent.click("#jump");
  const jumped = await findWebview(browser, ".mark.active");
  await jumped.select("#zoom", "1.5");
  await jumped.waitForSelector(".mark.active");
  return { viewport: await jumped.evaluate(() => [innerWidth, innerHeight]), scale: await jumped.evaluate(() => devicePixelRatio) };
}

async function waitForTab(type) {
  const deadline = Date.now() + 10000;
  for (;;) {
    const tabs = vscode.window.tabGroups.all.flatMap(group => group.tabs.map(tab => tab.input?.viewType ?? tab.label));
    if (tabs.some(name => name === type || name === "mainThreadWebview-" + type)) return;
    if (Date.now() >= deadline) assert.fail("Expected " + type + " among tabs " + JSON.stringify(tabs));
    await delay(50);
  }
}

async function reopen(browser, root) {
  const file = path.join(root.fsPath, ".drawbridge", "project.json");
  const snapshot = JSON.parse(await fs.readFile(file, "utf8"));
  const child = snapshot.conversations.find(chat => chat.parent);
  assert.ok(child.parent.quote);
  await vscode.commands.executeCommand("drawbridge.openConversation", child.id);
  const editor = await findWebview(browser, 'body[data-surface="editor"] #answer-quote', () => Boolean(document.querySelector("#answer-quote").textContent));
  assert.equal(await editor.$eval("#answer-quote", el => el.textContent), child.parent.quote);
  await vscode.commands.executeCommand("drawbridge.chatInSidebar", { id: child.id });
  const side = await findWebview(browser, 'body[data-surface="sidebar"] .answer[data-answer-id]');
  assert.equal(await side.$eval(".answer", el => el.dataset.answerId), child.turns[0].attempts.at(-1).answer.id);
  await side.type("#question", "Follow up from the side bar.");
  await side.click("#send");
  await side.waitForFunction(() => document.querySelectorAll(".answer[data-answer-id]").length === 2);
  await vscode.commands.executeCommand("drawbridge.chatInEditor", { id: child.id });
  const synced = await findWebview(browser, 'body[data-surface="editor"] article:nth-child(2) .answer[data-answer-id]');
  assert.equal(await synced.$eval("article:nth-child(2) h2", el => el.textContent), "Follow up from the side bar.");
  await synced.click("#parent-answer");
  const parent = await findWebview(browser, 'body[data-surface="editor"] .answer', () => Boolean(getSelection().toString()));
  assert.equal(await parent.evaluate(() => getSelection().toString()), child.parent.quote);
  await parent.click("#jump");
  const reader = await findWebview(browser, ".mark.active");
  await reader.select("#zoom", "1.5");
  const uri = vscode.Uri.joinPath(root, ...child.source.relativePath.split("/"));
  await vscode.commands.executeCommand("vscode.openWith", uri, "drawbridge.reader", vscode.ViewColumn.Beside);
  await findWebview(browser, ".mark", () => document.querySelector("#zoom").value === "1");
  return { reopened: child.id, sidebarSync: true, splitZoom: true };
}

const pendingQuestion = "Recover this interrupted question in the second window.";

async function waitForPeer(name) {
  const marker = path.join(process.env.DRAWBRIDGE_TEST_CONTROL, name);
  for (let i = 0; i < 350; i++) {
    try { await fs.access(marker); return; }
    catch (error) { if (error.code !== "ENOENT") throw error; }
    await delay(100);
  }
  throw new Error("The other VS Code window did not reach " + name);
}

async function concurrentWindows(browser, root, stage) {
  const control = process.env.DRAWBRIDGE_TEST_CONTROL;
  const file = path.join(root.fsPath, ".drawbridge", "project.json");
  async function saved() {
    const snapshot = JSON.parse(await fs.readFile(file, "utf8"));
    const chats = snapshot.conversations.filter(chat => chat.turns.some(turn => turn.question === pendingQuestion));
    assert.equal(chats.length, 1);
    assert.equal(chats[0].turns.length, 1);
    return { chatId: chats[0].id, turn: chats[0].turns[0] };
  }
  if (stage === "writer") {
    assert.equal(vscode.workspace.getConfiguration("drawbridge").get("simulatedAnswerDelayMs"), 60000);
    await vscode.commands.executeCommand("drawbridge.newConversation");
    const chat = await findWebview(browser, 'body[data-surface="editor"] #question:not(:disabled)');
    await chat.type("#question", pendingQuestion);
    await chat.click("#send");
    await chat.waitForSelector(".running");
    const { turn } = await saved();
    assert.equal(turn.attempts[0].status, "Running");
    await fs.writeFile(path.join(control, "writer-ready"), "ready");
    await waitForPeer("observer-ready");
    assert.equal((await saved()).turn.attempts[0].status, "Running");
    return { runningAtWriterShutdown: true };
  }
  const initial = await saved();
  const attempt = initial.turn.attempts[0];
  assert.equal(initial.turn.attempts.length, 1);
  await vscode.commands.executeCommand("drawbridge.openConversation", initial.chatId);
  if (stage === "observer") {
    const view = await findWebview(browser, 'body[data-surface="editor"] .running', () => /read-only snapshot/.test(document.getElementById("status").textContent));
    assert.equal(attempt.status, "Running");
    assert.ok(await view.$eval("#question", input => input.disabled));
    assert.ok(await view.$eval("#send", button => button.disabled));
    assert.equal(await view.evaluate(() => [...document.querySelectorAll("article button")].some(button => /Cancel answer|Retry/.test(button.textContent))), false);
    await fs.writeFile(path.join(control, "observer-ready"), "read-only");
    await waitForPeer("writer-closed");
    assert.ok(await view.$eval("#question", input => input.disabled));
    assert.equal((await saved()).turn.attempts[0].status, "Running");
    return { readOnlyWhileWriterLive: true, readOnlyAfterWriterClosed: true };
  }
  const view = await findWebview(browser, 'body[data-surface="editor"] article button', () =>
    [...document.querySelectorAll("article button")].some(button => button.textContent === "Retry with Local simulator"));
  assert.equal((await saved()).turn.attempts[0].status, "Interrupted");
  assert.equal(await view.$eval("#question", input => input.disabled), false);
  const retry = await view.evaluateHandle(() => [...document.querySelectorAll("article button")].find(button => button.textContent === "Retry with Local simulator"));
  await retry.asElement().click();
  await view.waitForSelector(".answer[data-answer-id]", { timeout: 15000 });
  const after = await saved();
  assert.equal(after.chatId, initial.chatId);
  assert.equal(after.turn.id, initial.turn.id);
  assert.equal(after.turn.attempts[0].id, attempt.id);
  assert.deepEqual(after.turn.attempts.map(row => row.status), ["Interrupted", "Completed"]);
  assert.ok(after.turn.attempts[1].answer.text.includes(pendingQuestion));
  return { retryInOriginalQuestion: true, attemptStates: after.turn.attempts.map(row => row.status) };
}

exports.run = async () => {
  const extension = vscode.extensions.getExtension("drawbridge-local.drawbridge");
  await extension.activate();
  const commands = await vscode.commands.getCommands();
  for (const name of extension.packageJSON.contributes.commands.map(item => item.command)) {
    assert.ok(commands.includes(name), "Unregistered command " + name);
  }
  const root = vscode.workspace.workspaceFolders[0].uri;
  const pdf = vscode.Uri.joinPath(root, "papers", "Mixed pages.pdf");
  const [port, socket] = (await fs.readFile(path.join(process.env.DRAWBRIDGE_TEST_PROFILE, "DevToolsActivePort"), "utf8")).trim().split(/\r?\n/);
  const browser = await puppeteer.connect({ browserWSEndpoint: "ws://127.0.0.1:" + port + socket, defaultViewport: null });
  const real = process.env.DRAWBRIDGE_TEST_PUBLIC_PAPER === "1";
  const stage = process.env.DRAWBRIDGE_TEST_STAGE;
  if (["writer", "observer", "recovery"].includes(stage)) {
    try { await fs.writeFile(process.env.DRAWBRIDGE_NATIVE_RESULT, JSON.stringify(await concurrentWindows(browser, root, stage))); }
    finally { await browser.disconnect(); }
    return;
  }
  let layout;
  try {
    layout = stage === "reopen" ? await reopen(browser, root) :
      await readAndBranch(browser, real ? vscode.Uri.joinPath(root, "papers", "Public paper.pdf") : pdf);
  } finally { await browser.disconnect(); }
  await waitForTab("drawbridge.reader");
  await waitForTab("drawbridge.conversation");
  await vscode.commands.executeCommand("drawbridge.chatInSidebar");
  await vscode.commands.executeCommand("drawbridge.chatInEditor");
  const { extractPdf } = require(path.join(extension.extensionPath, "src/evidence.cjs"));
  const extraction = await extractPdf(await fs.readFile(pdf.fsPath), null, "document", "bridge", new AbortController().signal);
  assert.deepEqual(extraction.skipped, [1]);
  assert.ok(extraction.passages.length > 0);
  const report = { vscode: vscode.version, electron: process.versions.electron, node: process.versions.node,
    os: os.version(), release: os.release(), arch: os.arch(), pages: extraction.examined.length, realPaper: real, ...layout };
  await fs.writeFile(process.env.DRAWBRIDGE_NATIVE_RESULT, JSON.stringify(report));
};
