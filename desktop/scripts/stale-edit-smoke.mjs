import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir, version } from "node:os";
import path from "node:path";
import { _electron } from "playwright-core";

// From desktop, run bun run build, then bun scripts/stale-edit-smoke.mjs [Drawbridge.exe].
const desktop = path.resolve(import.meta.dirname, "..");
const electron = createRequire(import.meta.url)("electron");
if (process.versions.bun) {
  const run = Bun.spawn([electron, process.argv[1], ...process.argv.slice(2)], {
    cwd: desktop, env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" }, stdout: "inherit", stderr: "inherit",
  });
  process.exit(await run.exited);
}

const fixtures = path.join(desktop, "fixtures/windows");
const { markdown } = JSON.parse(await readFile(path.join(fixtures, "expected.json"), "utf8"));
const { baseText, proposedText, manualText, independentBaseText, independentProposedText } = markdown.staleEdit;
const original = await readFile(path.join(fixtures, markdown.path), "utf8");
const manual = original.replace(baseText, manualText);
const accepted = manual.replace(independentBaseText, independentProposedText);
const request = `Add that these are paired sessions and report sample sizes. Replace "${baseText}" with "${proposedText}" and replace "${independentBaseText}" with "${independentProposedText}".`;
const packaged = process.argv[2] && await realpath(process.argv[2]);
const temp = await realpath(tmpdir());
const scratch = await mkdtemp(path.join(temp, "drawbridge-stale-01-"));
const { ELECTRON_RUN_AS_NODE, ...env } = process.env;

const button = (scope, name) => scope.getByRole("button", { name, exact: true });
const normalize = (content) => content.replaceAll("\r\n", "\n");

async function waitForSave(file, content) {
  const expected = normalize(content);
  let actual;
  const deadline = Date.now() + 5000;
  do {
    actual = normalize(await readFile(file, "utf8"));
    if (actual === expected) return;
    await new Promise(resolve => setTimeout(resolve, 50));
  } while (Date.now() < deadline);
  assert.equal(actual, expected);
}

async function selectBaseline(editor) {
  await editor.locator(".cm-line").filter({ hasText: baseText }).click();
  await editor.press("Home");
  await editor.press("Shift+End");
}

async function runCase(origin) {
  const session = path.join(scratch, origin);
  const forest = path.join(session, "forest");
  const file = path.join(session, markdown.path);
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, original);
  const app = await _electron.launch({ executablePath: packaged || electron,
    args: [...(packaged ? [] : [desktop]), "--drawbridge-hidden", "--user-data-dir=" + path.join(session, "profile")],
    env, timeout: 15000 });

  try {
    const page = await app.firstWindow({ timeout: 15000 });
    page.setDefaultTimeout(10000);
    await page.waitForURL("drawbridge://app/index.html", { waitUntil: "domcontentloaded" });
    const display = await app.evaluate(({ BrowserWindow, dialog, screen }, forest) => {
      BrowserWindow.getAllWindows()[0].setContentSize(1100, 700);
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [forest] });
      const { size, scaleFactor } = screen.getPrimaryDisplay();
      return { size, scaleFactor, electron: process.versions.electron };
    }, forest);
    if (origin === "editor") {
      const viewport = await page.evaluate(() => ({ width: innerWidth, height: innerHeight, devicePixelRatio }));
      console.log("STALE-01 environment", { windows: version(), ...display, viewport,
        fixtureSha256: createHash("sha256").update(original).digest("hex"), executable: packaged || electron });
    }

    await button(page, "Open forest").click();
    const explorer = page.getByRole("navigation", { name: "Research forest" });
    const notes = explorer.locator('details[data-folder-path="notes"]');
    await notes.waitFor();
    if (await notes.getAttribute("open") === null) await notes.locator(":scope > summary").click();
    await button(explorer, path.basename(file)).click();
    const panel = page.locator(".wb-markdown-panel:visible");
    const editor = panel.getByRole("textbox", { name: "Markdown editor", exact: true });
    const acceptBaseline = button(editor, "Accept edit to Passage 1");
    const acceptReporting = button(editor, "Accept edit to Passage 2");

    await selectBaseline(editor);
    await editor.press("Shift+F10");
    await page.getByRole("menuitem", { name: "Add task", exact: true }).click();
    assert.equal(await panel.locator(".md-context blockquote").textContent(), baseText);
    const instruction = panel.getByRole("textbox", { name: "Edit request", exact: true });
    await instruction.fill(request);
    await instruction.press("Control+Enter");
    await panel.getByText("Suggested edits in Passage 1 and Passage 2. Editing restored.", { exact: true }).waitFor();
    await acceptBaseline.waitFor();
    assert.equal(await editor.getByRole("group", { name: "Suggested edit in Passage 1", exact: true })
      .locator(".md-proposal-addition").textContent(), proposedText);
    await editor.press("Control+End");
    await acceptReporting.waitFor();
    assert.equal(await editor.getByRole("group", { name: "Suggested edit in Passage 2", exact: true })
      .locator(".md-proposal-addition").textContent(), independentProposedText);
    assert.equal(await readFile(file, "utf8"), original);

    await editor.press("Control+Home");
    if (origin === "editor") {
      await selectBaseline(editor);
      await page.keyboard.insertText(manualText);
      await waitForSave(file, manual);
      // A native click on the newly disabled control does not invoke acceptance.
      await acceptBaseline.evaluate((control) => control.click());
    } else {
      await writeFile(file, manual);
      await acceptBaseline.click();
    }
    await editor.getByText("Changed since proposal · Passage 1", { exact: true }).waitFor();
    assert.equal(await acceptBaseline.isDisabled(), true);
    await editor.press("Control+End");
    assert.equal(await acceptReporting.isEnabled(), true);
    await waitForSave(file, manual);

    await acceptReporting.click();
    await panel.getByText("Accepted the edit to Passage 2. Ctrl+Z to undo.", { exact: true }).waitFor();
    await waitForSave(file, accepted);
    await editor.press("Control+z");
    await waitForSave(file, manual);
    await editor.press("Control+Home");
    await editor.locator(".cm-line").filter({ hasText: manualText }).waitFor();
    console.log(`STALE-01 (${origin}) passed overlapping rejection, disjoint save, and undo preserving the manual correction.`);
  } finally {
    const closed = app.waitForEvent("close", { timeout: 10000 });
    await app.evaluate(({ app }) => { setTimeout(() => app.exit(0), 50); });
    await closed;
  }
}

try {
  await runCase("editor");
  await runCase("external");
} finally {
  const verified = await realpath(scratch);
  if (path.dirname(verified) === temp && path.basename(verified).startsWith("drawbridge-stale-01-")) {
    await rm(verified, { recursive: true, force: true, maxRetries: 3 });
  }
}
