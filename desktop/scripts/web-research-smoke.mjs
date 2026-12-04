import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, readdir, realpath, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { _electron } from "playwright-core";

// From desktop, run bun run build and then bun scripts/web-research-smoke.mjs.
const executablePath = createRequire(import.meta.url)("electron");
const desktop = path.resolve(import.meta.dirname, "..");
if (process.versions.bun) {
  const run = Bun.spawn([executablePath, process.argv[1]], {
    cwd: desktop, env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" }, stdout: "inherit", stderr: "inherit",
  });
  process.exit(await run.exited);
}

const scratch = await mkdtemp(path.join(await realpath(tmpdir()), "drawbridge-web-research-ui-"));
const forest = path.join(scratch, "forest");
const { ELECTRON_RUN_AS_NODE, ...env } = process.env;
const button = (scope, name) => scope.getByRole("button", { name, exact: true });
let app;
try {
  await mkdir(forest);
  app = await _electron.launch({ executablePath, args: [desktop, "--drawbridge-hidden",
    "--user-data-dir=" + path.join(scratch, "profile")], env, timeout: 15000 });
  const page = await app.firstWindow();
  page.setDefaultTimeout(10000);
  await page.waitForURL("drawbridge://app/index.html", { waitUntil: "domcontentloaded" });
  await app.evaluate(({ dialog, shell }, forest) => {
    dialog.showOpenDialog = async (_window, options) => {
      if (options.title !== "Open forest") throw new Error("Unexpected dialog");
      return { canceled: false, filePaths: [forest] };
    };
    const state = globalThis.webFixture = { opened: [], calls: [], aborted: false };
    const url = "https://example.com/paper";
    shell.openExternal = async address => { state.opened.push(address); };
    globalThis.fetch = async (address, init) => {
      if (init.headers.Authorization !== "Bearer research-fixture" ||
          !address.startsWith("https://api.deepseek.com/v1/tools/")) throw new Error("Unexpected network request");
      const endpoint = address.split("/").at(-1);
      const body = JSON.parse(init.body);
      state.calls.push({ endpoint, body });
      if (body.query === "Cancel this request") {
        await new Promise((_, reject) => {
          init.signal.addEventListener("abort", () => { state.aborted = true; reject(init.signal.reason); }, { once: true });
        });
      }
      if (endpoint === "search") return Response.json({
        results: [{ title: "Research paper", snippet: "An exact source", summary: "A search result", url }],
      });
      if (endpoint === "fetch" && body.url === url)
        return Response.json({ title: "Research paper", content: "# Evidence\n<img src=x onerror=alert(1)>" });
      throw new Error("Unexpected web tool");
    };
  }, forest);
  await page.locator("#choose-folder").click();
  await page.getByRole("complementary", { name: "Explorer", exact: true }).waitFor();
  await page.evaluate(() => window.drawbridge.setModel("mock", "research-fixture"));
  async function openPanel() {
    await button(page, "Views").click();
    await page.getByRole("menuitem", { name: "Web research", exact: true }).click();
    return page.getByRole("tabpanel", { name: "Web research", exact: true });
  }
  const panel = await openPanel();
  await panel.getByLabel("Search query").fill("attention research");
  await button(panel, "Search").click();
  await panel.getByText("An exact source", { exact: true }).waitFor();
  await button(panel, "Fetch page").click();
  await panel.getByText('Found with “attention research”', { exact: true }).waitFor();
  assert.equal(await panel.locator("pre").textContent(), "# Evidence\n<img src=x onerror=alert(1)>");
  assert.equal(await panel.locator("img").count(), 0);
  await button(panel, "Open source").click();
  async function waitForFixture(event) {
    await app.evaluate(async (_electron, event) => {
      const deadline = Date.now() + 5000;
      const state = globalThis.webFixture;
      const done = () => event === "opened" ? state.opened.length : event === "aborted" ? state.aborted
        : state.calls.some(call => call.body.query === "Cancel this request");
      while (!done()) {
        if (Date.now() > deadline) throw new Error("Web research fixture did not observe " + event);
        await new Promise(resolve => setTimeout(resolve, 25));
      }
    }, event);
  }
  await waitForFixture("opened");
  assert.deepEqual(await app.evaluate(() => globalThis.webFixture.opened), ["https://example.com/paper"]);
  await panel.getByLabel("Search query").fill("Cancel this request");
  await button(panel, "Search").click();
  await waitForFixture("request");
  await button(panel, "Cancel request").click();
  await panel.getByText("Web research canceled.", { exact: true }).waitFor();
  await waitForFixture("aborted");
  const receiptFolder = path.join(forest, ".meta", "web-research");
  const receipts = await Promise.all((await readdir(receiptFolder)).map(async name => JSON.parse(await readFile(path.join(receiptFolder, name), "utf8"))));
  assert.deepEqual(receipts.map(item => item.kind).sort(), ["fetch", "search"]);
  assert.equal(receipts.find(item => item.kind === "fetch").search.query, "attention research");
  await panel.locator(".wb-web-research").press("Escape");
  await panel.waitFor({ state: "hidden" });
  const reopened = await openPanel();
  await reopened.getByLabel("Saved web research").selectOption(receipts.find(item => item.kind === "fetch").id);
  await reopened.getByText('Found with “attention research”', { exact: true }).waitFor();
  assert.equal(await reopened.locator("pre").textContent(), "# Evidence\n<img src=x onerror=alert(1)>");
  console.log("Web research smoke passed with deterministic DeepSeek transport.");
} finally {
  await app?.close();
  await rm(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(error => {
    console.warn("Could not remove the web research test profile", error.code);
  });
}
