import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { _electron } from "playwright-core";
import { panelGroup } from "./workbench-panels.mjs";

// From desktop, run bun run build and then bun scripts/model-files-smoke.mjs.
const executablePath = createRequire(import.meta.url)("electron");
const desktop = path.resolve(import.meta.dirname, "..");
if (process.versions.bun) {
  const run = Bun.spawn([executablePath, process.argv[1]], {
    cwd: desktop, env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" }, stdout: "inherit", stderr: "inherit",
  });
  process.exit(await run.exited);
}

const temp = await realpath(tmpdir());
const scratch = await mkdtemp(path.join(temp, "drawbridge-model-files-"));
const profile = path.join(scratch, "profile");
const forests = [path.join(scratch, "First Forest"), path.join(scratch, "Second Forest")];
const upload = path.join(scratch, "Draft.pdf");
const uploadBytes = "%PDF-1.7\n%Fixture upload\n";
const { ELECTRON_RUN_AS_NODE, ...env } = process.env;
const button = (scope, name) => scope.getByRole("button", { name, exact: true });
async function showView(page, title) {
  await button(page, "Views").click();
  await page.getByRole("menuitem", { name: title, exact: true }).click();
  const panel = page.getByRole("tabpanel", { name: title, exact: true });
  await panel.waitFor();
  return panel;
}
async function chooseForest(page, directory, control) {
  await app.evaluate((_electron, directory) => { globalThis.modelFilesFixture.folder = directory; }, directory);
  await page.locator(control).click();
  await page.waitForFunction(name => document.title.startsWith(name), path.basename(directory));
  return (await page.evaluate(() => window.drawbridge.restoreForest())).sessionId;
}
async function closeApp(app) {
  const closed = app.waitForEvent("close", { timeout: 10000 });
  await app.evaluate(({ app }) => { setTimeout(() => app.exit(0), 50); });
  await closed;
}
let app;
try {
  await Promise.all(forests.map(directory => mkdir(directory)));
  await writeFile(upload, uploadBytes);
  app = await _electron.launch({ executablePath, args: [desktop, "--drawbridge-hidden",
    "--user-data-dir=" + profile], env, timeout: 15000 });
  const page = await app.firstWindow();
  page.setDefaultTimeout(10000);
  await page.waitForURL("drawbridge://app/index.html", { waitUntil: "domcontentloaded" });
  await app.evaluate(({ BrowserWindow, dialog }, upload) => {
    BrowserWindow.getAllWindows()[0].setContentSize(1000, 650);
    BrowserWindow.getAllWindows()[0].webContents.setBackgroundThrottling(false);
    function file(id, filename, bytes, purpose = "user_data", expires_at) {
      return { id: "file-api-" + id, filename, bytes, purpose, created_at: 1796313600, expires_at, object: "file" };
    }
    const first = [file("first", "Notes.md", 22), file("second", "Diagram.png", 512)];
    const second = [file("new", "New account.md", 15)];
    const state = globalThis.modelFilesFixture = { lists: [], deletes: [], uploads: [], hold: false, release: null };
    dialog.showOpenDialog = async (_window, options) => {
      if (options.title === "Open forest") return { canceled: false, filePaths: [state.folder] };
      if (options.title !== "Upload a file to DeepSeek") throw new Error("Unexpected file picker");
      if (state.pickerOpened) {
        await new Promise(resolve => {
          state.releasePicker = resolve;
          state.notifyPickerOpened();
        });
      }
      return { canceled: false, filePaths: [upload] };
    };
    globalThis.fetch = async (href, init) => {
      const url = new URL(href);
      if (state.closingAccount && ["/user/balance", "/models"].includes(url.pathname)) {
        state.closingAccount.started++;
        return new Promise(() => {});
      }
      if (url.pathname === "/user/balance") return Response.json({ is_available: true, balance_infos: [
        { currency: "USD", total_balance: "2.00", granted_balance: "0.00", topped_up_balance: "2.00" },
      ] });
      if (url.pathname === "/models") return Response.json({ object: "list", data: [
        { id: "deepseek-flash", object: "model", name: "DeepSeek Flash" },
      ] });
      if (url.origin !== "https://api.deepseek.com" || !url.pathname.startsWith("/files")) {
        throw new Error("Unexpected network request in model files fixture");
      }
      const credential = init.headers.Authorization;
      if (credential !== "Bearer fixture-first" && credential !== "Bearer fixture-second") {
        return new Response(null, { status: 401 });
      }
      const files = credential === "Bearer fixture-first" ? first : second;
      if (url.pathname === "/files" && init.method === "GET") {
        const after = url.searchParams.get("after");
        state.lists.push(after);
        const index = after ? files.findIndex(entry => entry.id === after) + 1 : 0;
        const item = files[index];
        const response = { object: "list", data: item ? [item] : [], last_id: item?.id, has_more: index + 1 < files.length };
        if (state.hold && files === first && after) await new Promise(resolve => { state.release = resolve; });
        return Response.json(response);
      }
      if (url.pathname === "/files" && init.method === "POST") {
        const body = init.body;
        const input = body.get("file");
        const expires = body.get("expires_after[seconds]");
        state.uploads.push({ keys: [...body.keys()], filename: input.name, text: await input.text(),
          purpose: body.get("purpose"), expires });
        const uploaded = file("uploaded", input.name, input.size, body.get("purpose"), 1796313600 + Number(expires));
        files.unshift(uploaded);
        return Response.json(uploaded);
      }
      const id = url.pathname.split("/").at(-1);
      const index = files.findIndex(entry => entry.id === id);
      if (index < 0) return new Response(null, { status: 404 });
      if (init.method === "GET") return Response.json({ ...files[index], bytes: 640 });
      if (init.method === "DELETE") {
        state.deletes.push(id);
        files.splice(index, 1);
        return Response.json({ id, object: "file", deleted: true });
      }
      throw new Error("Unexpected method in model files fixture");
    };
  }, upload);

  const list = await showView(page, "Provider Store");
  await list.getByText("Set a DeepSeek API key in Settings to manage provider files.").waitFor();
  await page.evaluate(() => window.drawbridge.setModel("mock", "fixture-first"));
  await list.getByText("2 provider files", { exact: true }).waitFor();
  assert.deepEqual(await app.evaluate(() => globalThis.modelFilesFixture.lists), [null, "file-api-first"]);
  await button(list, "DeepSeek account").click();
  await list.getByText("Account available · USD 2.00").waitFor();
  await list.getByText("DeepSeek Flash", { exact: true }).waitFor();
  await button(list, "DeepSeek account").click();

  const search = list.getByRole("searchbox", { name: "Search provider files" });
  await search.fill("Diagram");
  await list.getByRole("cell", { name: "Diagram.png", exact: true }).waitFor();
  assert.equal(await list.getByRole("cell", { name: "Notes.md", exact: true }).count(), 0);
  await button(list, "Diagram.png").press("Enter");
  const detail = page.getByRole("tabpanel", { name: "Diagram.png", exact: true });
  await detail.getByText("640 bytes", { exact: true }).waitFor();
  const listBox = await panelGroup(list).boundingBox();
  const detailBox = await panelGroup(detail).boundingBox();
  assert.ok(detailBox.x >= listBox.x + listBox.width - 2);
  await button(detail, "Delete file").click();
  const confirmation = detail.getByRole("dialog", { name: "Delete provider file" });
  await confirmation.getByText("Delete Diagram.png from DeepSeek? File ID: file-api-second").waitFor();
  await button(confirmation, "Cancel").click();
  assert.deepEqual(await app.evaluate(() => globalThis.modelFilesFixture.deletes), []);
  await button(detail, "Delete file").click();
  await button(confirmation, "Delete file").click();
  await detail.waitFor({ state: "detached" });
  await list.getByText(/^1 provider files?$/).waitFor();
  assert.deepEqual(await app.evaluate(() => globalThis.modelFilesFixture.deletes), ["file-api-second"]);

  await search.fill("");
  const uploadButton = button(list, "Upload file");
  const beforeUpload = await panelGroup(list).boundingBox();
  await uploadButton.press("Enter");
  const uploadDialog = list.getByRole("dialog", { name: "Upload file" });
  assert.equal(await uploadDialog.getByLabel("Upload purpose").evaluate(node => node === document.activeElement), true);
  assert.deepEqual(await panelGroup(list).boundingBox(), beforeUpload);
  await page.keyboard.press("Escape");
  await uploadDialog.waitFor({ state: "detached" });
  assert.equal(await uploadButton.evaluate(node => node === document.activeElement), true);
  await uploadButton.click();
  await uploadDialog.getByLabel("Upload purpose").selectOption("text_recognition");
  await uploadDialog.getByLabel("File expiration").selectOption("3600");
  await button(uploadDialog, "Choose file").click();
  await list.getByRole("cell", { name: "Draft.pdf", exact: true }).waitFor();
  assert.deepEqual(await app.evaluate(() => globalThis.modelFilesFixture.uploads), [{
    keys: ["purpose", "expires_after[anchor]", "expires_after[seconds]", "file"],
    filename: "Draft.pdf", text: uploadBytes, purpose: "text_recognition", expires: "3600",
  }]);

  await button(list, "Draft.pdf").click();
  const oldDetail = page.getByRole("tabpanel", { name: "Draft.pdf", exact: true });
  await oldDetail.waitFor();
  await app.evaluate(() => { globalThis.modelFilesFixture.hold = true; });
  await button(list, "Refresh").click();
  await list.getByText(/^Loaded 1 files?\. More files are loading\.$/).waitFor();
  await page.evaluate(() => window.drawbridge.setModel("mock", "fixture-second"));
  await oldDetail.waitFor({ state: "detached" });
  await list.getByRole("cell", { name: "New account.md", exact: true }).waitFor();
  await app.evaluate(() => globalThis.modelFilesFixture.release());
  await list.getByText(/^1 provider files?$/).waitFor();
  assert.equal(await list.getByRole("cell", { name: "Notes.md", exact: true }).count(), 0);
  assert.equal(await list.getByRole("cell", { name: "Draft.pdf", exact: true }).count(), 0);
  const appCalls = await page.evaluate(() => window.drawbridge.listModelCalls());
  assert.deepEqual(appCalls.filter(call => call.feature === "Provider account").map(call => call.endpoint).sort(), ["models", "user/balance"]);
  assert.ok(appCalls.every(call => call.scope === "app"));
  await panelGroup(list).getByRole("button", { name: "Close", exact: true }).click();

  const firstSession = await chooseForest(page, forests[0], "#choose-folder");
  const forestStore = await showView(page, "Provider Store");
  await forestStore.getByText(/^1 provider files?$/).waitFor();
  await app.evaluate(() => {
    const state = globalThis.modelFilesFixture;
    state.pickerOpened = new Promise(resolve => { state.notifyPickerOpened = resolve; });
  });
  await button(forestStore, "Upload file").click();
  await button(forestStore.getByRole("dialog", { name: "Upload file" }), "Choose file").click();
  await app.evaluate(() => globalThis.modelFilesFixture.pickerOpened);

  const secondSession = await chooseForest(page, forests[1], "#open-forest");
  await app.evaluate(() => globalThis.modelFilesFixture.releasePicker());
  await assert.rejects(page.evaluate(async sessionId => {
    const { revision } = await window.drawbridge.getModelFilesAccount();
    await window.drawbridge.listModelFiles(revision, undefined, sessionId);
  }, firstSession), /Forest is no longer active/);
  const secondCalls = await page.evaluate(sessionId => window.drawbridge.listModelCalls(sessionId), secondSession);
  assert.ok(secondCalls.length > 0 && secondCalls.every(call => call.scope === "app"));

  await page.locator("#home").click();
  const homeStore = await showView(page, "Provider Store");
  await homeStore.getByText(/^2 provider files?$/).waitFor();
  assert.ok((await page.evaluate(() => window.drawbridge.listModelCalls())).length > appCalls.length);
  assert.ok((await page.evaluate(sessionId => window.drawbridge.listModelCalls(sessionId), secondSession))
    .every(call => call.scope === "app"));
  await panelGroup(homeStore).getByRole("button", { name: "Close", exact: true }).click();

  const reopenedSession = await chooseForest(page, forests[0], "#choose-folder");
  await page.waitForFunction(async sessionId => {
    const calls = await window.drawbridge.listModelCalls(sessionId);
    for (const call of calls) {
      if (call.scope !== "forest" || call.status !== "completed") continue;
      const record = await window.drawbridge.readModelCall(call.id, sessionId, "forest");
      if (record?.request?.method === "POST") return true;
    }
    return false;
  }, reopenedSession);
  await page.evaluate(() => window.drawbridge.setModel("deepseek-flash", ""));
  await button(page, "New chat").click();
  await button(page, "Attach model file").click();
  const attachmentPicker = page.getByRole("dialog", { name: "Attach model file", exact: true });
  await attachmentPicker.getByRole("option", { name: /Draft.pdf/ }).waitFor({ state: "attached" });
  await attachmentPicker.locator("button:enabled", { hasText: "Attach selected file" }).waitFor();
  await button(attachmentPicker, "Cancel").click();
  const beforeRestart = await page.evaluate(sessionId => window.drawbridge.listModelCalls(sessionId), reopenedSession);
  assert.ok(beforeRestart.some(call => call.scope === "forest" && call.initiator === "Conversation file picker" && call.status === "completed"));
  const uploadIds = await page.evaluate(async ({ calls, sessionId }) => {
    const records = await Promise.all(calls.filter(call => call.feature === "Provider Store").map(call =>
      window.drawbridge.readModelCall(call.id, sessionId, call.scope)));
    return Object.fromEntries(records.filter(record => record?.request?.method === "POST").map(record => [record.scope, record.id]));
  }, { calls: beforeRestart, sessionId: reopenedSession });
  assert.ok(uploadIds.forest && uploadIds.app);

  await app.evaluate(({ dialog }) => {
    globalThis.modelFilesFixture.closingAccount = { started: 0 };
    dialog.showMessageBox = async (_window, options) => ({
      response: options.message === "Cancel active requests and close Drawbridge?" ? 1 : 0,
    });
  });
  await page.evaluate(() => { void window.drawbridge.getDeepSeekAccountDetails().catch(() => {}); });
  await page.waitForFunction(async () => {
    const calls = await window.drawbridge.listModelCalls();
    return calls.filter(call => call.feature === "Provider account" && call.status === "running").length === 2;
  });
  const closed = app.waitForEvent("close", { timeout: 15000 });
  await app.evaluate(({ BrowserWindow }) => {
    if (globalThis.modelFilesFixture.closingAccount.started !== 2) throw new Error("Expected two active account requests");
    setTimeout(() => BrowserWindow.getAllWindows().find(window => window.webContents.getURL() === "drawbridge://app/index.html").close(), 0);
  });
  await closed;
  app = undefined;
  app = await _electron.launch({ executablePath, args: [desktop, "--drawbridge-hidden",
    "--user-data-dir=" + profile], env, timeout: 15000 });
  const restarted = await app.firstWindow();
  restarted.setDefaultTimeout(10000);
  await app.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows()[0].setContentSize(1000, 650);
    BrowserWindow.getAllWindows()[0].webContents.setBackgroundThrottling(false);
    globalThis.providerRequestsAfterRestart = 0;
    globalThis.fetch = async () => {
      globalThis.providerRequestsAfterRestart += 1;
      throw new Error("Unexpected provider request after restart");
    };
  });
  await button(restarted, "First Forest").press("Enter");
  await restarted.waitForFunction(() =>
    document.title.startsWith("First Forest") || document.querySelector("#forest-status")?.textContent);
  assert.equal(await restarted.locator("#forest-status").textContent(), "");
  const restartedSession = (await restarted.evaluate(() => window.drawbridge.restoreForest())).sessionId;
  const canceledAccount = await restarted.evaluate(async () => (await window.drawbridge.listModelCalls())
    .filter(call => call.feature === "Provider account" && call.status === "canceled"));
  assert.equal(canceledAccount.length, 2);
  const traffic = await showView(restarted, "Provider traffic");
  const searchTraffic = traffic.getByRole("searchbox", { name: "Search Provider traffic" });
  for (const scope of ["app", "forest"]) {
    await searchTraffic.fill(uploadIds[scope]);
    const inspect = traffic.locator('[data-call-id="' + uploadIds[scope] + '"]');
    await inspect.locator("xpath=ancestor::tr")
      .getByText(scope === "app" ? "App-wide" : "Forest", { exact: true }).waitFor();
    await inspect.click();
  }
  const detailTabs = restarted.getByRole("tab", { name: "Provider traffic details", exact: true });
  assert.equal(await detailTabs.count(), 2);
  await searchTraffic.fill("");
  await button(traffic, "Clear Forest history").click();
  const clear = traffic.getByRole("dialog", { name: "Clear Forest history" });
  await button(clear, "Clear Forest history").click();
  await restarted.waitForFunction(async sessionId =>
    (await window.drawbridge.listModelCalls(sessionId)).every(call => call.scope === "app"), restartedSession);
  await detailTabs.nth(1).waitFor({ state: "detached" });
  assert.equal(await detailTabs.count(), 1);
  assert.equal(await restarted.evaluate(({ id, sessionId }) => window.drawbridge.readModelCall(id, sessionId, "forest"),
    { id: uploadIds.forest, sessionId: restartedSession }), undefined);
  assert.ok(await restarted.evaluate(id => window.drawbridge.readModelCall(id, undefined, "app"), uploadIds.app));
  assert.equal(await app.evaluate(() => globalThis.providerRequestsAfterRestart), 0);
  assert.equal(await readFile(upload, "utf8"), uploadBytes);
  console.log("Provider Store covered account details, file management, and upload overlay focus. Provider traffic kept Home and Forest requests scoped through a Forest switch, Conversation file selection, normal shutdown, app restart, and scoped clear.");
} finally {
  if (app) await closeApp(app);
  const resolved = await realpath(scratch);
  if (path.dirname(resolved) === temp && path.basename(resolved).startsWith("drawbridge-model-files-")) {
    await rm(resolved, { recursive: true, force: true, maxRetries: 8, retryDelay: 100 });
  }
}
