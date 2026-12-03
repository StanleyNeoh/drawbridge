import assert from "node:assert/strict";
import { cp, mkdir, mkdtemp, realpath, rm, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { _electron } from "playwright-core";

const desktop = path.resolve(import.meta.dirname, "..");
if (process.versions.bun) {
  const runner = Bun.spawn([createRequire(import.meta.url)("electron"), import.meta.filename, ...process.argv.slice(2)], {
    env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" }, stdout: "inherit", stderr: "inherit",
  });
  process.exit(await runner.exited);
}
const base = await realpath(tmpdir());
const profile = await mkdtemp(path.join(base, "drawbridge-research-smoke-"));
const folder = path.join(profile, "Research forest");
const errors = [];
let app;
try {
  await mkdir(folder);
  await writeFile(path.join(folder, "notes.md"), "# Research\n\nEvidence from a selected file.\n");
  await cp(path.join(desktop, "fixtures/windows/forest/papers/mixed-scan.pdf"), path.join(folder, "source.pdf"));
  const { ELECTRON_RUN_AS_NODE, ...env } = process.env;
  const candidate = process.argv[2] && path.resolve(process.argv[2]);
  app = await _electron.launch({ executablePath: candidate || createRequire(import.meta.url)("electron"),
    args: [...(candidate ? [] : [desktop]), "--drawbridge-hidden", "--user-data-dir=" + profile], env });
  const checkFont = message => {
    if (/standardFontDataUrl|Unable to load font data/i.test(message.text())) errors.push(message.text());
  };
  app.on("console", checkFont);
  const page = await app.firstWindow();
  page.setDefaultTimeout(12000);
  page.on("pageerror", error => errors.push(String(error)));
  page.on("console", checkFont);
  await app.evaluate(({ dialog }, folder) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [folder] }); }, folder);
  await page.getByRole("button", { name: "Open forest" }).click();
  await page.getByRole("button", { name: "Appearance settings" }).click();
  await page.getByLabel("Pages after").fill("1");
  await page.getByRole("button", { name: "Save source context" }).click();
  await page.getByText("Source context saved.", { exact: true }).waitFor();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "source.pdf", exact: true }).click();
  await page.getByRole("button", { name: "Ask about source", exact: true }).click();
  const chat = page.locator(".wb-chat-panel:visible");
  await chat.getByLabel("Question", { exact: true }).fill("Summarize the source.");
  await chat.getByRole("button", { name: "Send question" }).click();
  await chat.getByText("Evidence and search history", { exact: true }).click();
  await chat.getByText(/Skipped · source.pdf p. 2/).waitFor();
  const cite = chat.getByRole("button", { name: "source.pdf · p. 1", exact: true }).first();
  await cite.click();
  await page.locator(".wb-reader-mark.wb-active-mark:visible").first().waitFor();
  const manifest = JSON.parse(await readFile(path.join(folder, ".meta/forest.json"), "utf8"));
  const { readdir } = await import("node:fs/promises");
  const [name] = (await readdir(path.join(folder, ".chats"))).filter(file => file.endsWith(".json"));
  const record = JSON.parse(await readFile(path.join(folder, ".chats", name), "utf8"));
  assert.deepEqual(manifest.settings.pageWindow, { before: 0, after: 1 });
  assert.ok(record.turns[0].attempt.requests[0].body.evidence[0].text.startsWith("Page 1:"));
  assert.deepEqual(record.turns[0].attempt.evidence.searches, []);
  assert.ok(record.turns[0].attempt.evidence.citations.length);
  assert.deepEqual(errors, []);
  console.log("Passed forest page window, numbered source context, PDF citation jump and scanned-page history.");
} finally {
  await app?.close();
  const target = await realpath(profile);
  if (path.dirname(target) === base && path.basename(target).startsWith("drawbridge-research-smoke-")) await rm(target, { recursive: true, force: true, maxRetries: 3 });
}
