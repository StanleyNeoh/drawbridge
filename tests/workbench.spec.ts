import { expect, test as base, type Page } from "@playwright/test";
import { readFileSync, readdirSync } from "node:fs";
import { resolve, sep } from "node:path";
import { strToU8, unzipSync, zipSync } from "fflate";
import { addDocument, ask, createForest, localMock, makeDocument, pack } from "@drawbridge/core";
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
  await page.route("https://drawbridge.test/?cloud=drive", route => {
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
  await page.goto("/?cloud=drive");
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

for (const fixture of ["portable", "portable-current"]) {
  test("opens the legacy " + fixture + " fixture with metadata intact", async ({ page }) => {
    await home(page);
    await importLibrary(page, fixture, portable(fixture, fixture === "portable-current" ? "Research/" : ""));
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
}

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

test("an older WebView can create a Forest, save an edit, and reject stale writes", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(crypto, "randomUUID", { value: undefined, configurable: true });
    Object.defineProperty(Promise, "withResolvers", { value: undefined, configurable: true });
  });
  await home(page);
  await page.locator("#choose-folder").click();
  await page.getByLabel("New Forest name").fill("Research");
  await button(page, "Create Forest").click();
  await expect(page).toHaveTitle("Research · Drawbridge");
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

test("the first v2 preview archive keeps its IDs and conversations", async ({ page }) => {
  const first = makeDocument("Trial.md", strToU8("# First preview"));
  const article = makeDocument("Report.md", strToU8("Details"));
  const forest = addDocument(createForest("Preview", first), article);
  const { forest: updated } = ask(forest, { parentId: first.id }, "What changed?", localMock);
  await home(page);
  await importLibrary(page, "Upgraded", Buffer.from(pack(updated)));
  await expect(page).toHaveTitle("Upgraded · Drawbridge");
  const result = await page.evaluate(async () => {
    const host = window.drawbridge;
    const saved = (await host.restoreForest())!;
    const chat = await host.readChat(saved.sessionId, saved.chats[0].id);
    return { ids: saved.forest.resources.map(item => item.resourceId), chat, warnings: saved.warnings };
  });
  expect(result.warnings).toEqual([]);
  expect(result.ids).toContain(first.id);
  expect(result.chat.id).toBe(updated.conversations[0].id);
  expect(result.chat.turns[0].attempt).toMatchObject({ status: "completed", answer: { text: updated.conversations[0].turns[0].answer } });
});

async function previewSnapshot(page: Page, bytes?: Uint8Array) {
  return page.evaluate(async data => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open("drawbridge-v2", 1);
      request.onupgradeneeded = () => request.result.createObjectStore("forests");
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    try {
      const tx = db.transaction("forests", data ? "readwrite" : "readonly");
      const store = tx.objectStore("forests");
      if (data) store.put({ revision: "original", bytes: new Uint8Array(data) }, "current");
      const result = store.get("current");
      await new Promise<void>((resolve, reject) => {
        tx.oncomplete = () => resolve();
        tx.onabort = () => reject(tx.error);
      });
      return Array.from(result.result.bytes as Uint8Array);
    } finally { db.close(); }
  }, bytes ? Array.from(bytes) : null);
}

test("the previous browser profile migrates exactly once and keeps the original archive", async ({ page, context }) => {
  await page.goto("/runtime/popout.html");
  const original = pack(createForest("Earlier", makeDocument("Original.md", strToU8("# Old notes"))));
  await previewSnapshot(page, original);
  const other = await context.newPage();
  await Promise.all([page.goto("/"), other.goto("/")]);
  for (const tab of [page, other]) await expect(tab.locator("#resume-forest")).toHaveText("Imported Drawbridge preview");
  await other.close();
  await button(page, "Skip tutorial").click();
  await page.locator("#resume-forest").click();
  await tree(page, "Original.md").click();
  await expect(page.locator(".cm-content:visible").first()).toContainText("Old notes");
  await page.reload();
  await button(page, "Open forest").click();
  await expect(page.locator(".db-library-list button")).toHaveText(["Imported Drawbridge preview"]);
  expect(await previewSnapshot(page)).toEqual(Array.from(original));
});

test("interrupted preview migration rolls back its files and retries without duplicates", async ({ page }) => {
  await page.goto("/runtime/popout.html");
  const original = pack(createForest("Earlier", makeDocument("Original.md", strToU8("# My notes"))));
  await previewSnapshot(page, original);
  await page.addInitScript(() => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (value, ...args) {
      if (this.name === "settings" && args[0] === "preview-migrated") {
        IDBObjectStore.prototype.put = put;
        throw new DOMException("Failed to save import marker", "DataCloneError");
      }
      return put.call(this, value, ...args);
    };
  });
  await page.goto("/");
  await expect(page.getByRole("dialog", { name: "Could not import the previous preview" })).toBeVisible();
  await button(page, "Retry").click();
  await button(page, "Skip tutorial").click();
  await button(page, "Open forest").click();
  await expect(page.locator(".db-library-list button")).toHaveText(["Imported Drawbridge preview"]);
  expect(await previewSnapshot(page)).toEqual(Array.from(original));
});

test("a damaged preview can be set aside without blocking other Forests or erasing the archive", async ({ page }) => {
  await page.goto("/runtime/popout.html");
  const original = new Uint8Array([0, 1, 2, 3]);
  await previewSnapshot(page, original);
  await page.goto("/");
  await button(page, "Continue to Drawbridge").click();
  await button(page, "Skip tutorial").click();
  await page.locator("#example").click();
  await expect(documentPage(page)).toBeVisible();
  expect(await previewSnapshot(page)).toEqual(Array.from(original));
  // A readable ZIP without the preview manifest must also remain recoverable.
  await previewSnapshot(page, zipSync({ "loose.md": strToU8("No metadata") }));
  await page.reload();
  await expect(page.getByRole("dialog", { name: "Could not import the previous preview" })).toBeVisible();
  const repaired = pack(createForest("Repaired", makeDocument("Recovered.md", strToU8("# Recovered notes"))));
  await previewSnapshot(page, repaired);
  await button(page, "Retry").click();
  await page.locator("#resume-forest").click();
  await tree(page, "Recovered.md").click();
  await expect(page.locator(".cm-content:visible").first()).toContainText("Recovered notes");
  expect(await previewSnapshot(page)).toEqual(Array.from(repaired));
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
    const session = (await host.openExample())!.sessionId;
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
