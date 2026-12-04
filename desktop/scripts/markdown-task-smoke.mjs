import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { _electron } from "playwright-core";

// From desktop, run bun run build and then bun scripts/markdown-task-smoke.mjs [built-app-directory].
const executablePath = createRequire(import.meta.url)("electron");
const desktop = path.resolve(import.meta.dirname, "..");
if (process.versions.bun) {
  const run = Bun.spawn([executablePath, process.argv[1], ...process.argv.slice(2)], {
    cwd: desktop, env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" }, stdout: "inherit", stderr: "inherit",
  });
  process.exit(await run.exited);
}

const temp = await realpath(tmpdir());
const scratch = await mkdtemp(path.join(temp, "drawbridge-markdown-task-"));
const folder = path.join(scratch, "forest");
const { ELECTRON_RUN_AS_NODE, ...env } = process.env;
const repeated = ["# Study 🌿", "", "Repeat this line.", "", "Repeat this line.", ""].join("\n");
const updated = repeated.slice(0, repeated.lastIndexOf("Repeat this line.")) + "Changed second record.\n";
const section = "## Rain measurements\nObserved 24 mm.\n";
const extractionSource = "# Primary reader\n\n" + section + "\n## Bibliography\nRead both records.\n";
const destination = "sections/Field [report] (draft) #1.md";
const sourceFile = path.join(folder, "notes/source.md");
const extractionFile = path.join(folder, "notes/extract.md");
const occupiedFile = path.join(folder, "sections/occupied.md");
let app;

async function read(file) { return readFile(file, "utf8"); }

async function waitForSave(file, expected) {
  const deadline = Date.now() + 5000;
  while (await read(file) !== expected && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 50));
  assert.equal(await read(file), expected);
}

async function selectAt(editor, linesBefore, linesSelected = 0) {
  await editor.press("Control+Home");
  for (let i = 0; i < linesBefore; i++) await editor.press("ArrowDown");
  await editor.press("Home");
  if (linesSelected) {
    for (let i = 0; i < linesSelected; i++) await editor.press("Shift+ArrowDown");
  } else await editor.press("Shift+End");
}

async function openTask(page, editor) {
  await editor.press("Shift+F10");
  await page.getByRole("menuitem", { name: "Add task" }).click();
}

async function submit(markdown, instruction, refining = false) {
  const request = markdown.getByRole("textbox", { name: refining ? "Refine the edits" : "Edit request", exact: true });
  await request.fill(instruction);
  await request.press("Control+Enter");
}

try {
  await mkdir(path.join(folder, "notes"), { recursive: true });
  await mkdir(path.join(folder, "sections"));
  await writeFile(sourceFile, repeated);
  await writeFile(extractionFile, extractionSource);
  await writeFile(occupiedFile, "# Occupied\n");
  app = await _electron.launch({ executablePath, args: [path.resolve(process.argv[2] ?? desktop), "--drawbridge-hidden",
    "--user-data-dir=" + path.join(scratch, "profile")], env, timeout: 15000 });
  const page = await app.firstWindow();
  page.setDefaultTimeout(10000);
  await page.waitForURL("drawbridge://app/index.html", { waitUntil: "domcontentloaded" });
  await app.evaluate(({ dialog }, folder) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [folder] });
  }, folder);
  await page.getByRole("button", { name: "Open forest", exact: true }).click();
  const explorer = page.getByRole("navigation", { name: "Research forest" });
  const notes = explorer.locator('details[data-folder-path="notes"]');
  await notes.waitFor();
  if (await notes.getAttribute("open") === null) await notes.locator(":scope > summary").click();
  const markdown = page.locator(".wb-markdown-panel:visible");
  const editor = markdown.getByRole("textbox", { name: "Markdown editor", exact: true });
  const accept = editor.getByRole("button", { name: "Accept edit to Passage 1", exact: true });
  const discard = editor.getByRole("button", { name: "Discard edit to Passage 1", exact: true });
  await explorer.getByRole("button", { name: "source.md", exact: true }).click();
  await selectAt(editor, 4);
  await openTask(page, editor);
  await submit(markdown, 'Replace "Repeat this line." with "Changed second record."');
  await accept.waitFor();
  assert.equal(await read(sourceFile), repeated);
  await accept.click();
  await waitForSave(sourceFile, updated);

  await submit(markdown, 'Replace "Changed second record." with "Declined revision."', true);
  await discard.click();
  await discard.waitFor({ state: "detached" });
  assert.equal(await read(sourceFile), updated);

  await explorer.getByRole("button", { name: "extract.md", exact: true }).click();
  await selectAt(editor, 2, 2);
  await openTask(page, editor);
  assert.equal(await markdown.locator(".md-context blockquote").textContent(), section);
  await submit(markdown, 'Factor out this section into "sections/occupied.md"');
  await markdown.getByText("Request failed. Editing restored.", { exact: true }).waitFor();
  assert.equal(await accept.count(), 0);
  assert.equal(await read(extractionFile), extractionSource);
  assert.equal(await read(occupiedFile), "# Occupied\n");

  await submit(markdown, 'Factor out this section into "' + destination + '"');
  await accept.waitFor();
  assert.equal(await read(path.join(folder, destination)), section);
  assert.equal(await read(extractionFile), extractionSource);
  await accept.click();
  const link = "[Field \\[report\\] (draft) #1](../sections/Field%20%5Breport%5D%20%28draft%29%20%231.md)\n";
  await waitForSave(extractionFile, extractionSource.replace(section, link));
  await selectAt(editor, 2);
  await editor.press("Alt+Enter");
  await markdown.getByRole("heading", { name: destination, exact: true }).waitFor();
  console.log("Markdown task passed repeated-range acceptance, decline, create failure, section extraction, and opening the escaped relative link.");
} finally {
  await app?.close();
  const verified = await realpath(scratch);
  if (path.dirname(verified) === temp && path.basename(verified).startsWith("drawbridge-markdown-task-")) {
    await rm(verified, { recursive: true, force: true, maxRetries: 3 });
  }
}
