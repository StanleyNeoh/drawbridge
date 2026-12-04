import assert from "node:assert/strict";
import { mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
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
const upload = path.join(scratch, "Draft.pdf");
const uploadBytes = "%PDF-1.7\n%Fixture upload\n";
const { ELECTRON_RUN_AS_NODE, ...env } = process.env;
const button = (scope, name) => scope.getByRole("button", { name, exact: true });
let app;
try {
  await writeFile(upload, uploadBytes);
  app = await _electron.launch({ executablePath, args: [desktop, "--drawbridge-hidden",
    "--user-data-dir=" + path.join(scratch, "profile")], env, timeout: 15000 });
  const page = await app.firstWindow();
  page.setDefaultTimeout(10000);
  await page.waitForURL("drawbridge://app/index.html", { waitUntil: "domcontentloaded" });
  await app.evaluate(({ BrowserWindow, dialog }, upload) => {
    BrowserWindow.getAllWindows()[0].setContentSize(1000, 650);
    function file(id, filename, bytes, purpose = "user_data", expires_at) {
      return { id: "file-api-" + id, filename, bytes, purpose, created_at: 1796313600, expires_at, object: "file" };
    }
    const first = [file("first", "Notes.md", 22), file("second", "Diagram.png", 512)];
    const second = [file("new", "New account.md", 15)];
    const state = globalThis.modelFilesFixture = { lists: [], deletes: [], uploads: [], hold: false, release: null };
    dialog.showOpenDialog = async (_window, options) => {
      if (options.title !== "Upload a file to DeepSeek") throw new Error("Unexpected file picker");
      return { canceled: false, filePaths: [upload] };
    };
    globalThis.fetch = async (href, init) => {
      const url = new URL(href);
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

  await button(page, "Views").click();
  await page.getByRole("menuitem", { name: "Provider Store", exact: true }).click();
  const list = page.getByRole("tabpanel", { name: "Provider Store", exact: true });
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
  console.log("Provider Store covered credentials, account details, cursor pages, search, docked metadata, confirmed deletion, multipart upload, and upload overlay geometry and focus.");
} finally {
  await app?.close();
  const resolved = await realpath(scratch);
  if (path.dirname(resolved) === temp && path.basename(resolved).startsWith("drawbridge-model-files-")) {
    await rm(resolved, { recursive: true, force: true, maxRetries: 8, retryDelay: 100 });
  }
}
