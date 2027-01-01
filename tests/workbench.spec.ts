import { expect, test as base, type Page } from "@playwright/test";
import { githubServer } from "../packages/engine/scripts/tests/github.fixture";
import { gitServer } from "../packages/engine/scripts/tests/git-server.fixture";
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { resolve, sep } from "node:path";
import { strToU8, unzipSync, zipSync } from "fflate";
import type {} from "../packages/engine/src/shared/desktop-bridge";
import { dock } from "./panels";
import { explainSamplePassage } from "./passage";

const out = resolve("apps/app/out");
const test = base.extend({
  context: async ({ context }, use) => {
    const errors: string[] = [];
    context.on("weberror", event => errors.push(event.error().message));
    await context.route("**/*", async route => {
      const url = new URL(route.request().url());
      // WebKit routes in-memory image previews through this handler too.
      if (url.protocol === "blob:" && url.origin === "https://drawbridge.test") return route.continue();
      const file = resolve(out, url.pathname === "/" ? "index.html" : "." + decodeURIComponent(url.pathname));
      if (url.origin !== "https://drawbridge.test" || !file.startsWith(out + sep)) {
        errors.push("Unexpected request to " + url);
        return route.abort();
      }
      await route.fulfill({ path: file });
    });
    await use(context);
    expect(errors).toEqual([]);
  },
});

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
test("the Workbench contacts the Cloud origin supplied by its web host", async ({ page }) => {
  const cloud = "https://cloud.example.org:9443";
  await page.route("https://drawbridge.test/?cloud=billing", route => {
    const html = readFileSync(resolve(out, "index.html"), "utf8");
    return route.fulfill({ contentType: "text/html", body: html.replace("<head>",
      `<head><meta name="drawbridge-cloud" content="${cloud}">`) });
  });
  await page.route(cloud + "/api/me", route => route.fulfill({
    status: 401, json: { error: "Sign in" }, headers: {
      "Access-Control-Allow-Origin": "https://drawbridge.test", "Access-Control-Allow-Credentials": "true",
    },
  }));
  const profile = page.waitForResponse(cloud + "/api/me");
  await page.goto("/?cloud=billing");
  expect((await profile).status()).toBe(401);
  await expect(page.locator(".db-cloud input[type=email]")).toBeVisible();
});

const tree = (page: Page, label: string) => page.locator(".wb-tree-item").filter({ hasText: label }).first();
const documentPage = (page: Page) => page.locator(".wb-reader-page canvas").first();
async function home(page: Page) {
  await page.goto("/");
  await button(page, "Skip tutorial").click();
}
async function sample(page: Page) {
  await home(page);
  await page.locator("#example").click();
  await expect(documentPage(page)).toBeVisible();
}
async function exported(page: Page) {
  const download = page.waitForEvent("download");
  await button(page, "Export Forest ZIP").click();
  const bytes = readFileSync(await (await download).path());
  return { bytes, files: unzipSync(bytes) };
}
async function importLibrary(page: Page, name: string, buffer: Buffer) {
  await page.locator("#choose-folder:visible,#open-forest:visible").first().click();
  const picked = page.waitForEvent("filechooser");
  await button(page, "Import Forest ZIP").click();
  await (await picked).setFiles({ name: name + ".zip", mimeType: "application/zip", buffer });
}

function portable(fixture: string, prefix = "") {
  const folder = resolve("packages/engine/data/fixtures/forests", fixture);
  const files: Record<string, Uint8Array> = {};
  for (const item of readdirSync(folder, { recursive: true, withFileTypes: true })) {
    if (!item.isFile()) continue;
    const path = resolve(item.parentPath, item.name);
    files[prefix + path.slice(folder.length + 1).replaceAll(sep, "/")] = readFileSync(path);
  }
  return Buffer.from(zipSync(files));
}

test("a Forest named Drawbridge shows the app name once on open and resume", async ({ page }) => {
  await home(page);
  await importLibrary(page, "Drawbridge", Buffer.from(zipSync({ "Notes.md": strToU8("# Notes") })));
  await expect(tree(page, "Notes.md")).toBeVisible();
  await expect(page).toHaveTitle("Drawbridge");

  await button(page, "Drawbridge Home").click();
  await page.locator("#resume-forest").click();
  await expect(tree(page, "Notes.md")).toBeVisible();
  await expect(page).toHaveTitle("Drawbridge");
});

test("an open tab can import a Forest, read PDFs and open Provider traffic after a deployment", async ({ page }) => {
  await home(page);
  await expect(page.locator('script[src^="/runtime/workbench-"]')).toHaveCount(1);
  const laterScripts: string[] = [];
  // The next deployment can remove every old script except the PDF.js worker
  // for the installed library version. Never depend on a cached lazy chunk.
  await page.route("**/runtime/**", route => {
    const path = new URL(route.request().url()).pathname;
    if (!/\.m?js$/.test(path)) return route.fallback();
    laterScripts.push(path);
    if (/^\/runtime\/pdf\.worker-\d+\.\d+\.\d+\.js$/.test(path)) return route.fallback();
    return route.fulfill({ status: 404, body: "Missing from this deployment" });
  });
  const pdf = readFileSync("packages/engine/data/fixtures/forests/windows/forest/papers/two-columns.pdf");
  await importLibrary(page, "My Forest", Buffer.from(zipSync({ "My paper.pdf": pdf })));
  await expect(page).toHaveTitle("My Forest · Drawbridge");
  await tree(page, "My paper.pdf").click();
  await expect(documentPage(page)).toBeVisible();
  await expect(page.locator(".wb-text-layer").first()).toContainText("Keep the source passage in view.");
  await button(page, "Debug").click();
  await page.getByRole("menuitem", { name: "Provider traffic", exact: true }).click();
  await expect(page.getByText("Current Forest and app-wide requests", { exact: true })).toBeVisible();
  await expect(button(page, "Clear Forest history")).toBeVisible();
  expect(laterScripts.every(path => path.startsWith("/runtime/pdf.worker-"))).toBe(true);
});

test("Provider traffic and request details work with browser popups blocked", async ({ page }) => {
  await page.addInitScript(() => { window.open = () => null; });
  await home(page);
  const openTraffic = async (menu: string) => {
    await page.locator(menu).click();
    await page.getByRole("menuitem", { name: "Provider traffic", exact: true }).click();
  };
  await openTraffic("#debug");
  await expect(page.getByText("App-wide requests", { exact: true })).toBeVisible();
  await button(page, "Clear App-wide history").focus();
  await page.keyboard.press("Escape");
  await page.locator("#example").click();
  await explainSamplePassage(page, "Imagine following one seedling");
  await page.getByLabel("Markdown content or question").fill("Which seedling?");
  await button(page, "Explain this").click();
  await expect(tree(page, "Which seedling?")).toBeVisible();
  await openTraffic("#views");
  const inspect = page.getByTitle("Open request details").first();
  await expect(inspect).toBeVisible();
  const id = await inspect.getAttribute("data-call-id");
  await inspect.click();
  await expect(page.getByTestId("traffic-request-id")).toHaveText(id!);
  await button(page, "Response").click();
  await button(page, "Show all traffic").click();
  await expect(inspect).toBeVisible();
  expect(page.context().pages()).toHaveLength(1);
});

test("Inspect element picks a control without activating it or opening Diagnostics", async ({ page }) => {
  await home(page);
  const debug = async (name: string) => {
    await button(page, "Debug").click();
    await page.getByRole("menuitem", { name, exact: true }).click();
  };
  await debug("Inspect element");
  await expect(page.getByText("Select an element to inspect")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator(".db-inspector")).toHaveCount(0);
  await debug("Inspect element");
  await button(page, "Cancel element selection").click();
  await expect(page.locator(".db-inspector")).toHaveCount(0);
  await debug("Inspect element");
  const target = await page.locator("#choose-folder").boundingBox();
  if (!target) throw new Error("Missing Open forest button");
  await page.mouse.click(target.x + target.width / 2, target.y + target.height / 2);
  const details = page.getByRole("dialog", { name: "Element details" });
  await expect(details).toContainText("button#choose-folder");
  await expect(page.getByRole("dialog", { name: "Open forest" })).toHaveCount(0);
  await expect(page.getByRole("dialog", { name: "Diagnostics" })).toHaveCount(0);
  await details.getByRole("button", { name: "Close", exact: true }).click();
  await debug("Diagnostics");
  await expect(page.getByRole("dialog", { name: "Diagnostics" })).toBeVisible();
});

test("a PDF passage becomes a durable conversation that jumps back to the same text", async ({ page }) => {
  await sample(page);
  await expect(page.getByText("45 nodes · 44 links", { exact: true })).toBeAttached();
  const quote = "Imagine following one seedling";
  await explainSamplePassage(page, quote);
  const question = "What should I measure?";
  await page.getByLabel("Markdown content or question").fill(question);
  await button(page, "Explain this").click();
  await expect(tree(page, question)).toBeVisible();
  await tree(page, question).click();
  await expect(page.locator(".md-preview").last()).toContainText("Mock response");
  const { files } = await exported(page);
  const records = Object.keys(files).filter(path => /^\.meta\/conversation\/[\w-]{36}\.json$/.test(path));
  const chat = records.map(path => JSON.parse(new TextDecoder().decode(files[path]))).find(item => item.turns[0]?.question.text === question);
  expect(chat.reference.anchor.text.quote).toBe(quote);
  expect(chat.turns[0].attempt.status).toBe("completed");
  await page.reload();
  await page.locator("#resume-forest").click();
  await tree(page, question).click();
  await button(page, "Jump to anchor").first().click();
  await expect(documentPage(page)).toBeVisible();
  await expect(page.locator('.wb-reader-mark[aria-label="What should I measure?"]').first()).toBeVisible();
});

test("the Explorer context menu survives the opening gesture and dismisses on Escape or an outside press", async ({ page }) => {
  await sample(page);
  const heading = page.getByRole("complementary", { name: "Explorer" }).getByRole("heading").first();
  const item = page.getByRole("menuitem", { name: "Add folder", exact: true });
  await heading.click({ button: "right" });
  await expect(item).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(item).toHaveCount(0);
  await heading.click({ button: "right" });
  await expect(item).toBeVisible();
  await page.mouse.click(5, 5);
  await expect(item).toHaveCount(0);
});

test("the editor saves Markdown, imports images and restores an exported Forest offline", async ({ page }) => {
  await sample(page);
  await tree(page, "Seedlings.md").click();
  const editor = page.locator(".cm-content:visible").first();
  await editor.click();
  await page.keyboard.press("Control+End");
  await page.keyboard.press("Enter");
  await page.keyboard.insertText("A saved local annotation.");
  await expect(editor).toContainText("A saved local annotation.");
  const { bytes, files } = await exported(page);
  expect(new TextDecoder().decode(files["Seedlings.md"])).toContain("A saved local annotation.");
  expect(files["Root systems.png"].length).toBeGreaterThan(10_000);
  expect(Object.keys(files).some(path => path.startsWith(".meta/conversation/"))).toBe(true);
  await importLibrary(page, "Round trip", bytes);
  await expect(page).toHaveTitle("Round trip · Drawbridge");
  await tree(page, "Seedlings.md").click();
  await expect(editor).toContainText("A saved local annotation.");
  await tree(page, "Root systems.png").click();
  await expect(page.locator('img[src^="blob:"]:visible').first()).toBeVisible();
});

test("opens a wrapped portable Forest with metadata intact", async ({ page }) => {
  const fixture = "portable-current";
  await home(page);
  await importLibrary(page, fixture, portable(fixture, "Research/"));
  await expect(page).toHaveTitle(fixture + " · Drawbridge");
  const result = await page.evaluate(async () => {
    const saved = await window.drawbridge.restoreForest();
    if (!saved) throw new Error("Missing recent Forest.");
    const first = saved.forest.resources.find(item => item.relativePath === "readings/growth-strategy.md")!;
    const { content } = await window.drawbridge.readResource(saved.sessionId, first.resourceId);
    return { forest: saved.forest.id, content, chats: saved.chats };
  });
  expect(result.forest).toBe("f0000000-0000-4000-8000-000000000001");
  const quote = "Expected log growth compares compounded wealth";
  expect(result.content).toContain(quote);
  expect(result.chats).toHaveLength(5);
  expect(result.chats.find(chat => chat.id === "30000000-0000-4000-8000-000000000001")).toMatchObject({
    reference: {
      parent: { kind: "markdown", id: "10000000-0000-4000-8000-000000000001" },
      anchor: { kind: "markdown-text", text: { quote } },
    },
    latestAttempt: { id: "50000000-0000-4000-8000-000000000002", status: "completed" },
  });
});

test("a second tab cannot overwrite a live Forest and can resume it after release", async ({ page, context }) => {
  await sample(page);
  const other = await context.newPage();
  await other.goto("/");
  await other.locator("#resume-forest").click();
  await expect(other.getByText(/already open in another Drawbridge tab/).first()).toBeVisible();
  // Retry while the first tab is still releasing its lock. A single action
  // should resume the Forest once ownership passes to the remaining tab.
  await other.locator("#resume-forest").click();
  await page.close();
  await expect(documentPage(other)).toBeVisible();
});

test("a failed first open leaves no partial example and can be retried", async ({ page }) => {
  await home(page);
  const prefix = "/profile/examples/Forest ecology/";
  await page.evaluate(folder => {
    const put = IDBObjectStore.prototype.put;
    let count = 0;
    IDBObjectStore.prototype.put = function (value, ...args) {
      if (value?.path?.startsWith(folder) && ++count === 12) {
        IDBObjectStore.prototype.put = put;
        throw new DOMException("Simulated storage interruption", "DataCloneError");
      }
      return put.call(this, value, ...args);
    };
  }, prefix);
  await page.locator("#example").click();
  await expect(page.getByText(/Could not open forest.*Simulated storage interruption/).first()).toBeVisible();
  const left = await page.evaluate(folder => new Promise<number>((resolve, reject) => {
    const opening = indexedDB.open("drawbridge-workspace");
    opening.onerror = () => reject(opening.error);
    opening.onsuccess = () => {
      const db = opening.result;
      const rows = db.transaction("entries").objectStore("entries").getAllKeys();
      rows.onsuccess = () => resolve(rows.result.filter(key => String(key).startsWith(folder)).length);
      rows.onerror = () => reject(rows.error);
      db.close();
    };
  }), prefix);
  expect(left).toBe(0);
  await page.locator("#example").click();
  await expect(documentPage(page)).toBeVisible();
  await expect(page.getByText("45 nodes · 44 links", { exact: true })).toBeAttached();
});

test("WebViews that reject stored Blobs retain binary files and metadata after reopening", async ({ page }) => {
  await page.addInitScript(() => {
    const original = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (value, ...args) {
      if (value instanceof Blob || value?.data instanceof Blob) throw new DOMException("Blob storage unavailable", "UnknownError");
      return original.call(this, value, ...args);
    };
  });
  await sample(page);
  const before = (await exported(page)).files;
  await page.reload();
  await page.locator("#resume-forest").click();
  await expect(documentPage(page)).toBeVisible();
  const after = (await exported(page)).files;
  expect(Buffer.from(after["Root systems.png"]).equals(Buffer.from(before["Root systems.png"]))).toBe(true);
  const manifest = (files: typeof before) => JSON.parse(new TextDecoder().decode(files[".meta/forest.json"]));
  expect(manifest(after).id).toBe(manifest(before).id);
  await expect(tree(page, "Mycorrhizae")).toBeVisible();
});

test("Explorer paste supports keep both, cancel and replacement across a restart", async ({ page }) => {
  await sample(page);
  const explorer = page.locator(".wb-explorer").first();
  const results = explorer.locator('[aria-label="File import results"]');
  const original = (await exported(page)).files["Seedlings.md"];
  async function paste(content: string, choice: string) {
    await expect(explorer).not.toHaveAttribute("aria-busy", "true");
    await explorer.evaluate((element, text) => {
      const transfer = new DataTransfer();
      transfer.items.add(new File([text], "Seedlings.md", { type: "text/markdown" }));
      const event = new Event("paste", { bubbles: true, cancelable: true });
      Object.defineProperty(event, "clipboardData", { value: transfer });
      element.dispatchEvent(event);
    }, content);
    const dialog = page.getByRole("dialog", { name: "File already exists" });
    await expect(dialog).toContainText("Anchors and References");
    await dialog.getByRole("button", { name: choice, exact: true }).click();
    await expect(explorer).not.toHaveAttribute("aria-busy", "true");
  }
  await paste("# Incoming", "Keep both");
  await expect(results).toContainText("Seedlings (2).md: Copied");
  await paste("# Cancelled", "Cancel");
  await expect(results).toContainText("Seedlings.md: Cancelled");
  const interim = (await exported(page)).files;
  expect(interim["Seedlings.md"]).toEqual(original);
  await paste("# Replacement", "Replace");
  await expect(results).toContainText("Seedlings.md: Replaced");
  await page.reload();
  await page.locator("#resume-forest").click();
  await expect(tree(page, "Seedlings (2).md")).toBeVisible();
  const restored = (await exported(page)).files;
  expect(new TextDecoder().decode(restored["Seedlings.md"])).toBe("# Replacement");
  expect(new TextDecoder().decode(restored["Seedlings (2).md"])).toBe("# Incoming");
});

test("creating a local Forest on mobile needs no account or network", async ({ page }) => {
  await home(page);
  await page.setViewportSize({ width: 360, height: 700 });
  const requests: string[] = [];
  await page.route("**/api/**", route => {
    requests.push(new URL(route.request().url()).pathname);
    return route.abort();
  });
  await page.locator("#choose-folder").click();
  const library = page.getByRole("dialog", { name: "Open forest" });
  await expect(library.getByRole("radio")).toHaveCount(0);
  await expect(library).not.toContainText("Cloud");
  await page.getByLabel("New Forest name").fill("Invalid/name");
  await button(page, "Create Forest").click();
  await expect(library.getByRole("alert")).toContainText("reserved characters");
  await page.getByLabel("New Forest name").fill("Expedition");
  await button(page, "Create Forest").click();
  await expect(page).toHaveTitle("Expedition · Drawbridge");
  await expect(button(page, "Terminal")).toBeVisible();
  expect(requests).toEqual([]);
});

test("a new Forest saves edits, rejects stale writes and keeps file identity across moves", async ({ page }) => {
  await home(page);
  await page.context().setOffline(true);
  await page.locator("#choose-folder").click();
  await page.getByLabel("New Forest name").fill("Research");
  await button(page, "Create Forest").click();
  await expect(page).toHaveTitle("Research · Drawbridge");
  await expect(button(page, "Terminal")).toBeVisible();
  const result = await page.evaluate(async () => {
    const host = window.drawbridge;
    const session = (await host.restoreForest())!.sessionId;
    await host.createEntry(session, "", "Notes", "folder");
    await host.createEntry(session, "Notes", "Draft.md", "file");
    const resource = (await host.refreshForest(session)).forest.resources.find(item => item.relativePath === "Notes/Draft.md")!;
    await host.writeMarkdown(session, resource.resourceId, resource.revision, "# Local document");
    const stale = await host.writeMarkdown(session, resource.resourceId, resource.revision, "stale").catch(error => String(error));
    await host.renameFile(session, "Notes/Draft.md", "Edited.md");
    await host.moveEntry(session, "Notes/Edited.md", "", "file");
    const files = await host.dropFiles(session, "", [new File(["# Added"], "Added.md")]);
    const stable = await host.readResource(session, resource.resourceId);
    const { version } = await host.planEntryDeletion(session, "Notes", "folder");
    await host.deleteEntry(session, "Notes", "folder", version);
    return { stale, path: stable.resource.relativePath, body: stable.content, status: files[0].status,
      folders: (await host.refreshForest(session)).folders };
  });
  expect(result.stale).toContain("changed on disk");
  expect(result).toMatchObject({ path: "Edited.md", body: "# Local document", status: "copied" });
  expect(result.folders).not.toContain("Notes");
});

test("startup leaves an unrelated preview profile alone and rejects its ZIP", async ({ page }) => {
  await page.addInitScript(() => {
    const open = IDBFactory.prototype.open;
    IDBFactory.prototype.open = function(name: string, version?: number) {
      if (name === "drawbridge-v2") throw new Error("Unexpected access to a preview profile.");
      return open.call(this, name, version);
    };
  });
  await home(page);
  const data = zipSync({ ".meta/forest.json": strToU8(JSON.stringify({ format: "drawbridge-v2-preview-1" })) });
  await importLibrary(page, "Preview", Buffer.from(data));
  await expect(page.locator(".db-library .db-alert")).toContainText("Unsupported forest manifest");
  await expect(page.locator(".db-library-list button")).toHaveCount(0);
});

test("browser panel windows detach and dock with the document still open", async ({ page, context }) => {
  await sample(page);
  const popup = context.waitForEvent("page");
  await button(page, "Detach panel").nth(1).click();
  const child = await popup;
  await expect(documentPage(child)).toBeVisible();
  await dock(child);
  await expect(documentPage(page)).toBeVisible();
});

test("phone and tablet widths keep the file, PDF controls and question draft usable", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await sample(page);
  await expect(button(page, "Settings").first()).toBeInViewport();
  expect(await documentPage(page).evaluate(canvas => canvas.getBoundingClientRect().width)).toBeLessThanOrEqual(390);
  await button(page, "Ask about this document").click();
  const draft = page.getByLabel("Question", { exact: true });
  await draft.fill("Unsent draft");
  await page.setViewportSize({ width: 825, height: 990 });
  await expect(draft).toHaveValue("Unsent draft");
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(draft).toHaveValue("Unsent draft");
  await draft.fill("");
});

test("provider capabilities preserve storage, media and research history without sending traffic", async ({ page }) => {
  await home(page);
  const data = await page.evaluate(async () => {
    const host = window.drawbridge;
    const session = (await host.openExample("forest-ecology"))!.sessionId;
    const account = await host.getModelFilesAccount();
    const audio = await host.runProviderMedia(session, crypto.randomUUID(), {
      kind: "speak", text: "Sample", mode: "http", voice: "tide",
    });
    const search = await host.runWebResearch(session, account.revision, crypto.randomUUID(), { kind: "search", query: "forests" });
    const record = await host.readWebResearch(session, search.id);
    return {
      session, revision: account.revision, provider: account.provider, kind: record.kind,
      history: (await host.listWebResearch(session)).map(item => item.id), id: record.id,
      wav: audio?.kind === "speak" && new TextDecoder().decode(audio.bytes.slice(0, 4)),
      calls: (await host.listModelCalls(session)).length,
    };
  });
  expect(data).toMatchObject({ provider: "mock", kind: "search", wav: "RIFF" });
  expect(data.history).toContain(data.id);
  expect(data.calls).toBeGreaterThanOrEqual(2);
  const picker = page.waitForEvent("filechooser");
  const upload = page.evaluate(async ({ session, revision }) => {
    const host = window.drawbridge;
    const batch = crypto.randomUUID();
    await host.uploadModelFiles(revision, { purpose: "user_data" }, batch, "", session);
    const { files } = await host.listModelFiles(revision, {}, session);
    await host.deleteModelFile(revision, files[0].id, session);
    await host.releaseModelFileUpload(batch);
    return { filename: files[0].filename, bytes: files[0].bytes, empty: !(await host.listModelFiles(revision, {}, session)).files.length };
  }, data);
  await (await picker).setFiles({ name: "Seedlings.md", mimeType: "text/markdown", buffer: Buffer.from("# test") });
  expect(await upload).toEqual({ filename: "Seedlings.md", bytes: 6, empty: true });
});

test("BYOK is protected in the profile, omitted from archives and removable after restart", async ({ page }) => {
  await sample(page);
  const secret = "dummy-provider-credential";
  const preferences = await page.evaluate(async secret => {
    await window.drawbridge.setModel("gpt-4.1-mini", secret);
    return JSON.stringify(localStorage);
  }, secret);
  expect(preferences).not.toContain(secret);
  const { bytes, files } = await exported(page);
  expect(bytes.includes(Buffer.from(secret))).toBe(false);
  expect(Object.keys(files).filter(name => name.includes("provider.json"))).toEqual([]);
  await page.reload();
  await page.waitForFunction(() => !!window.drawbridge);
  expect((await page.evaluate(() => window.drawbridge.getModel())).configuredProviders).toContain("openai");
  const cleared = await page.evaluate(async () => {
    const status = await window.drawbridge.clearModelKey("openai");
    await window.drawbridge.setModel("mock", "");
    return status.configuredProviders;
  });
  expect(cleared).not.toContain("openai");
});

test("on a phone Settings stays in the current window with or without a Forest", async ({ page, context }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await home(page);
  for (const opened of [false, true]) {
    if (opened) {
      await page.locator("#example").click();
      await expect(documentPage(page)).toBeVisible();
    }
    await button(page, "Settings").click();
    const settings = page.locator(".wb-settings:visible");
    await expect(settings).toBeVisible();
    await settings.getByText("Cloud & privacy", { exact: true }).first().click();
    await expect(settings.getByRole("switch")).not.toBeChecked();
    expect(context.pages()).toHaveLength(1);
    await settings.getByRole("switch").press("Escape");
    await expect(settings).toHaveCount(0);
  }
});

test("a detached Conversation retains its unsent question when close is canceled", async ({ page, context }) => {
  await sample(page);
  await button(page, "Ask about this document").click();
  const question = page.getByLabel("Question", { exact: true });
  await question.fill("Keep this unsent question");
  const popup = context.waitForEvent("page");
  await question.locator("xpath=ancestor::*[contains(concat(' ',normalize-space(@class),' '),' dv-groupview ')][1]")
    .getByRole("button", { name: "Detach panel" }).click();
  const child = await popup;
  await expect(child.getByLabel("Question", { exact: true })).toHaveValue("Keep this unsent question");
  await button(child, "Close").first().click();
  await button(child, "Keep editing").click();
  await expect(child.getByLabel("Question", { exact: true })).toHaveValue("Keep this unsent question");
  await dock(child);
  await expect(question).toHaveValue("Keep this unsent question");
  await question.clear();
});

async function terminalCommand(page: Page, command: string) {
  const input = page.getByRole("textbox", { name: "Terminal command" });
  await input.fill(command);
  await input.press("Enter");
  return input;
}

test("Forest terminal makes local commits offline, respects scope and retains Git after a reload", async ({ page }) => {
  await home(page);
  await importLibrary(page, "Writing", Buffer.from(zipSync({
    "Notes/Book one.md": strToU8("# Ideas\nTwo topics\n"),
    ".env": strToU8("PRIVATE=1"),
    ".git/config": strToU8("[remote \"origin\"]\nurl = https://untrusted.example/a"),
  })));
  await expect(page).toHaveTitle("Writing · Drawbridge");
  await page.context().setOffline(true);
  await page.keyboard.press("Control+Backquote");
  const dialog = page.getByRole("dialog", { name: "Forest terminal" });
  const log = dialog.getByRole("log");
  await terminalCommand(page, "cd Notes");
  await terminalCommand(page, "pwd");
  await expect(log).toContainText("/Notes");
  const input = await terminalCommand(page, 'cat "Book one.md"');
  await expect(log).toContainText("Two topics");
  await input.press("ArrowUp");
  await expect(input).toHaveValue('cat "Book one.md"');
  await terminalCommand(page, "cat ../../profile/credentials");
  await expect(log).toContainText("The Forest root is /");
  await terminalCommand(page, "git init");
  await expect(log).toContainText("Initialized a Git repository");
  await terminalCommand(page, "git add -A");
  await expect(log).toContainText("paths staged.");
  await terminalCommand(page, "git diff --staged");
  await expect(log).toContainText("+# Ideas");
  await expect(log).not.toContainText("PRIVATE=1");
  await terminalCommand(page, 'git commit -m "First draft"');
  await expect(log).toContainText("files changed");
  await terminalCommand(page, "git status");
  await expect(log).toContainText("Working tree clean");
  await terminalCommand(page, "git remote add origin https://someone:private@example.com/forest");
  await expect(log).toContainText("Keep credentials out");
  await expect(log).not.toContainText("someone:private");
  await dialog.getByRole("button", { name: "Close", exact: true }).click();
  const { files } = await exported(page);
  expect(files["Notes/Book one.md"]).toBeTruthy();
  expect(Object.keys(files).filter(file => file.startsWith(".git/"))).toEqual([]);
  await page.context().setOffline(false);
  await page.reload();
  await page.locator("#resume-forest").click();
  await button(page, "Terminal").click();
  await terminalCommand(page, "git log --oneline");
  await expect(log).toContainText("First draft");
  await terminalCommand(page, "git status");
  await expect(log).toContainText("Working tree clean");
  await page.setViewportSize({ width: 360, height: 700 });
  await expect(input).toBeInViewport();
  expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth)).toBeTruthy();
});

test("Git over HTTPS syncs two local Forests and refreshes the active workbench", async ({ page }) => {
  const server = gitServer();
  try {
    await page.route(server.url + "/**", async route => {
      const request = route.request();
      const headers = {
        "access-control-allow-origin": "https://drawbridge.test",
        "access-control-allow-headers": "accept, content-type, authorization, git-protocol",
        "access-control-allow-methods": "GET, POST, OPTIONS",
      };
      if (request.method() === "OPTIONS") return route.fulfill({ headers, status: 204 });
      const body = request.postDataBuffer();
      const response = await server.request(request.url(), { method: request.method(), headers: request.headers(),
        body: body && new Uint8Array(body) });
      return route.fulfill({ status: response.status, headers: { ...headers, "content-type": response.headers.get("content-type")! },
        body: Buffer.from(await response.arrayBuffer()) });
    });
    await home(page);
    await importLibrary(page, "Original", Buffer.from(zipSync({ "Draft.md": strToU8("# One\n") })));
    await expect(page).toHaveTitle("Original · Drawbridge");
    await button(page, "Terminal").click();
    const terminal = page.getByRole("dialog", { name: "Forest terminal" });
    const log = terminal.getByRole("log");
    await terminalCommand(page, "git init");
    await terminalCommand(page, "git add .");
    await terminalCommand(page, 'git commit -m "First commit"');
    await expect(log).toContainText("files changed");
    await terminalCommand(page, "git remote add origin " + server.url);
    await terminalCommand(page, "git push -u origin main");
    const token = page.getByLabel("Access token");
    await token.fill("test-credential");
    await button(page, "Push").click();
    await expect(log).toContainText("Pushed");
    await expect(log).not.toContainText("test-credential");
    expect(server.git("-C", "forest.git", "show", "main:Draft.md")).toBe("# One");
    await terminal.getByRole("button", { name: "Close", exact: true }).click();
    await page.locator("#open-forest").click();
    await button(page, "Clone Git repository").click();
    await page.getByLabel("HTTPS repository URL").fill(server.url);
    await button(page, "Continue").click();
    await button(page, "Clone").click();
    await expect(page).toHaveTitle("forest · Drawbridge");
    await expect(tree(page, "Draft.md")).toBeVisible();
    server.git("clone", "forest.git", "external");
    const records = resolve(server.root, "external", ".meta", "markdown");
    const record = resolve(records, readdirSync(records)[0]);
    const original = readFileSync(record);
    writeFileSync(record, "{");
    server.git("-C", "external", "commit", "-am", "Damaged record");
    server.git("-C", "external", "push");
    await button(page, "Terminal").click();
    await terminalCommand(page, "git pull");
    await button(page, "Pull").click();
    await expect(log).toContainText("Invalid Forest in Git");
    await terminalCommand(page, "git log --oneline");
    await expect(log).toContainText("First commit");
    await expect(log).not.toContainText("Damaged record");
    await terminalCommand(page, "git status");
    await expect(log).toContainText("Working tree clean");
    writeFileSync(record, original);
    server.git("-C", "external", "add", ".meta");
    writeFileSync(resolve(server.root, "external", "Added.md"), "# From Git\n");
    server.git("-C", "external", "add", "Added.md");
    server.git("-C", "external", "commit", "-m", "Repair record and add document");
    server.git("-C", "external", "push");
    await terminalCommand(page, "git pull");
    await button(page, "Pull").click();
    await expect(log).toContainText("Fast-forwarded");
    await terminal.getByRole("button", { name: "Close", exact: true }).click();
    await expect(tree(page, "Added.md")).toBeVisible();
    await page.locator("#open-forest").click();
    await button(page, "Original").click();
    await expect(page).toHaveTitle("Original · Drawbridge");
    await expect(tree(page, "Added.md")).toHaveCount(0);
  } finally { server.close(); }
});

test("GitHub sync asks before creating a branch and clones the Forest with history", async ({ page }) => {
  const server = githubServer(true);
  try {
    const credential = "fake-credential";
    await page.route("https://api.github.com/repos/test/forest**", async route => {
      const req = route.request();
      const headers = {
        "access-control-allow-origin": "https://drawbridge.test",
        "access-control-allow-headers": "accept, content-type, authorization",
        "access-control-allow-methods": "GET, POST, PUT, PATCH, OPTIONS",
      };
      if (req.method() === "OPTIONS") return route.fulfill({ headers, status: 204 });
      expect(req.headers()["referer"]).toBeUndefined();
      expect(req.headers()["cookie"]).toBeUndefined();
      const response = await server.request(req.url(), { method: req.method(), headers: req.headers(), body: req.postData(),
        credentials: "omit", referrerPolicy: "no-referrer", redirect: "error" });
      return route.fulfill({ status: response.status, headers, contentType: "application/json", body: await response.text() });
    });
    await home(page);
    await importLibrary(page, "Notebook", Buffer.from(zipSync({ "Notes.md": strToU8("# Notebook\n") })));
    await expect(page).toHaveTitle("Notebook · Drawbridge");
    await button(page, "Terminal").click();
    const log = page.getByRole("dialog", { name: "Forest terminal" }).getByRole("log");
    const token = page.getByLabel("Access token");
    await terminalCommand(page, "git init");
    await terminalCommand(page, "git add .");
    await terminalCommand(page, 'git commit -m "My notebook"');
    await expect(log).toContainText("files changed");
    await terminalCommand(page, "git remote add origin " + server.url);
    await terminalCommand(page, "git push -u origin main");
    await expect(token).toHaveAttribute("type", "password");
    await token.fill(credential);
    await button(page, "Push").click();
    const confirm = button(page, "Initialize and push");
    await expect(confirm).toBeVisible();
    expect(server.calls.filter(call => !call.startsWith("GET "))).toEqual([]);
    await confirm.click();
    await expect(log).toContainText("Pushed");
    expect(server.git("-C", "forest.git", "show", "main:Notes.md")).toBe("# Notebook");
    await expect(log).not.toContainText(credential);
    await terminalCommand(page, "git clone " + server.url + ".git Copy");
    await expect(token).toHaveValue("");
    await token.fill(credential);
    await button(page, "Clone").click();
    await expect(page).toHaveTitle("Copy · Drawbridge");
    await expect(tree(page, "Notes.md")).toBeVisible();
    await button(page, "Terminal").click();
    await terminalCommand(page, "git log --oneline");
    await expect(log).toContainText("My notebook");
    await terminalCommand(page, "git remote -v");
    await expect(log).toContainText(server.url + ".git");
    await terminalCommand(page, "git status");
    await expect(log).toContainText("Working tree clean");
    await expect(log).not.toContainText(credential);
    server.git("-C", "forest.git", "fsck", "--full");
  } finally { server.close(); }
});
