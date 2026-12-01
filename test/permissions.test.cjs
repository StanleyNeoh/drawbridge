const test = require("node:test");
const assert = require("node:assert/strict");
const { mkdtemp, mkdir, writeFile, rm } = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { effectiveMode, pdfPermission, recordPdfChoice, pathExcluded } = require("../src/policy.cjs");
const { createQuestionAccess, editSearchSettings } = require("../src/settings.cjs");
const { searchDeepSeek } = require("../src/web-search.cjs");

function storeFixture() {
  return {
    writable: true,
    snapshot: { conversations: [
      { id: "root", turns: [{ id: "first", question: "First?" }] },
      { id: "child", rootId: "root", parent: { chatId: "root" }, turns: [{ id: "follow" }] },
      { id: "second", turns: [{ id: "other", question: "Second?" }] }
    ] },
    async change(update) { return update(this.snapshot); }
  };
}

test("PDF rules distinguish one question, carried permission, explicit declines and exclusions", async () => {
  const store = storeFixture();
  const snapshot = store.snapshot;
  const root = snapshot.conversations[0];
  assert.equal(pdfPermission(snapshot, "root", "first"), "ask");
  recordPdfChoice(snapshot, "root", "first", "once");
  assert.equal(pdfPermission(snapshot, "root", "first"), "allow");
  assert.equal(pdfPermission(snapshot, "child", "follow"), "ask");
  const vscode = { window: { showQuickPick: async items => items.find(item => item.choice === "carry") } };
  const access = createQuestionAccess(vscode, store, { chatId: "child", turnId: "follow" });
  assert.equal(await access.allowOtherPdfs(), true);
  assert.equal(root.searchSettings.carried, true);
  assert.equal(pdfPermission(snapshot, "second", "other"), "ask");
  snapshot.searchSettings = { otherPdfs: "allow", excluded: ["private/", "paper.pdf"] };
  for (const file of ["private/chapter/part.pdf", "paper.pdf", "../outside.pdf", "C:\\outside.pdf", ".drawbridge/secret.pdf"]) {
    assert.equal(access.canUsePdf(file), false, file);
  }
  assert.equal(access.canUsePdf("privately/paper.pdf"), true);
  root.searchSettings.otherPdfs = "deny";
  assert.equal(access.canUsePdf("valid.pdf"), false);
  delete root.searchSettings.otherPdfs;
  delete root.searchSettings.carried;
  assert.equal(access.canUsePdf("valid.pdf"), true);
  recordPdfChoice(snapshot, "child", "follow", "deny");
  assert.equal(access.canUsePdf("valid.pdf"), false);
  assert.equal(effectiveMode(snapshot, "child", "web"), "ask");
  assert.equal(pdfPermission(snapshot, "root", "missing"), "deny");
});

test("web approval sends only the edited query, and project or tree changes apply to the next call", async () => {
  const store = storeFixture();
  const inputs = ["  résumé + bridge  ", undefined, "second query"];
  const shown = [], requests = [];
  const vscode = { window: { async showInputBox(options) { shown.push(options.value); return inputs.shift(); } } };
  const access = createQuestionAccess(vscode, store, { chatId: "child", turnId: "follow" }, async query => {
    requests.push(query); return { query, results: [] };
  });
  assert.equal((await access.searchWeb("private draft", "fake")).query, "  résumé + bridge  ");
  assert.equal(await access.searchWeb("declined", "fake"), undefined);
  assert.equal((await access.searchWeb("changed", "fake")).query, "second query");
  store.snapshot.searchSettings = { web: "automatic" };
  assert.equal((await access.searchWeb("automatic", "fake")).query, "automatic");
  store.snapshot.conversations[0].searchSettings = { web: "deny" };
  assert.equal(await access.searchWeb("blocked", "fake"), undefined);
  assert.equal(access.canUseWeb("automatic"), false);
  assert.deepEqual(requests, ["  résumé + bridge  ", "second query", "automatic"]);
  assert.deepEqual(shown, ["private draft", "declined", "changed"]);
});

test("a settings change can revoke a pending prompt or abort a dispatched search", async () => {
  const store = storeFixture();
  const session = { store, conversations: store.snapshot.conversations };
  const workbench = { project: async () => session };
  const settingsUi = { window: {
    showQuickPick: async items => items.find(item => item.kind === "web" || item.value === "deny"),
    showInformationMessage() {}
  } };
  let calls = 0;
  const duringPrompt = createQuestionAccess({ window: { async showInputBox() {
    await editSearchSettings(settingsUi, workbench, "tree", "child");
    return "earlier query";
  } } }, store, { chatId: "root", turnId: "first" }, async () => { calls++; });
  assert.equal(await duringPrompt.searchWeb("query", "test"), undefined);
  assert.equal(calls, 0);

  store.snapshot.conversations[0].searchSettings.web = "automatic";
  let start, cancelled = false;
  const started = new Promise(resolve => { start = resolve; });
  const active = createQuestionAccess({}, store, { chatId: "child", turnId: "follow" }, async (query, { signal }) => {
    start();
    await new Promise((resolve, reject) => signal.addEventListener("abort", () => { cancelled = true; reject(new Error("aborted")); }));
  });
  let changes = 0;
  const stop = active.watch(() => changes++);
  const search = active.searchWeb("public query", "fake");
  await started;
  await editSearchSettings(settingsUi, workbench, "tree", "child");
  assert.equal(await search, undefined);
  assert.equal(cancelled, true);
  assert.equal(changes, 1);
  stop();
});

test("standalone search preserves exact query text and filters unsafe result destinations", async () => {
  const query = " site:example.com  river 甲 ";
  const apiKey = "fixture-secret";
  const result = await searchDeepSeek(query, { apiKey, fetchImpl: async (url, request) => {
    assert.equal(url, "https://api.deepseek.com/v1/tools/search");
    assert.equal(request.headers.Authorization, "Bearer " + apiKey);
    assert.equal(request.redirect, "error");
    assert.deepEqual(JSON.parse(request.body), { query, count: 5, need_content: false });
    return Response.json({ results: [
      { url: "https://example.com/paper", title: "Paper", snippet: "Evidence", content: "discarded" },
      { url: "file:///D:/private" }, { url: "vscode:command" }, { url: "https://user:password@host.example" }
    ] });
  } });
  assert.deepEqual(result, { query, results: [{ url: "https://example.com/paper", title: "Paper", snippet: "Evidence" }] });
  await assert.rejects(searchDeepSeek("x".repeat(129), { apiKey, fetchImpl: assert.fail }), /128/);
  await assert.rejects(searchDeepSeek(query, { fetchImpl: assert.fail }), /API key/);
  await assert.rejects(searchDeepSeek(query, { apiKey, fetchImpl: async () => new Response(apiKey, { status: 402 }) }), error =>
    error.message.includes("balance") && !error.message.includes(apiKey));
});

test("project scope picker covers new subfolders and persists only changed exclusions", async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), "drawbridge-policy-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(path.join(root, "private"));
  await writeFile(path.join(root, "private", "old.pdf"), "%PDF-1.4");
  await writeFile(path.join(root, "paper.pdf"), "%PDF-1.4");
  const store = storeFixture();
  store.snapshot.searchSettings = { excluded: ["private/old.pdf"] };
  const workbench = { project: async () => ({ store }), folder: () => ({ fsPath: root }) };
  const ui = { ThemeIcon: class {}, QuickInputButtons: { Back: {} }, window: {
    async showQuickPick(items) { return items.find(item => item.kind === "excluded"); },
    createQuickPick() {
      return {
        onDidTriggerItemButton(fn) { this.open = fn; }, onDidTriggerButton(fn) { this.back = fn; },
        onDidAccept(fn) { this.accept = fn; }, onDidHide(fn) { this.hide = fn; }, dispose() {},
        show() {
          assert.deepEqual(this.items.map(i => i.label), ["paper.pdf", "private/"]);
          const folder = this.items[1];
          this.selectedItems = [folder];
          this.open({ item: folder });
          assert.equal(this.selectedItems[0].label, "old.pdf");
          this.selectedItems = [];
          this.back();
          this.open({ item: this.items[1] });
          assert.equal(this.items[0].description, "Excluded by parent folder");
          assert.equal(this.selectedItems.length, 0);
          store.snapshot.searchSettings.excluded.push("concurrent.pdf");
          store.snapshot.searchSettings.web = "automatic";
          this.accept();
        }
      };
    }
  } };
  await editSearchSettings(ui, workbench, "project");
  assert.equal(pathExcluded(store.snapshot, "private/new/addition.pdf"), true);
  assert.ok(!store.snapshot.searchSettings.excluded.includes("private/old.pdf"));
  assert.equal(pathExcluded(store.snapshot, "concurrent.pdf"), true);
  assert.equal(pathExcluded(store.snapshot, "paper.pdf"), false);
  assert.equal(store.snapshot.searchSettings.web, "automatic");
});
