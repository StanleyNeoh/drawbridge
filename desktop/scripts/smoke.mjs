import assert from "node:assert/strict";
import { cpSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { _electron } from "playwright-core";

const temp = realpathSync(tmpdir());
const profile = mkdtempSync(path.join(temp, "drawbridge-smoke-"));
const { ELECTRON_RUN_AS_NODE, ...env } = process.env;
const desktop = path.resolve(import.meta.dirname, "..");
let app;
const rendererErrors = [];

async function launch(...flags) {
  app = await _electron.launch({
    executablePath: process.execPath,
    args: [desktop, "--drawbridge-hidden", `--user-data-dir=${profile}`, ...flags],
    env,
    timeout: 15_000,
  });
  const page = await app.firstWindow();
  page.setDefaultTimeout(5_000);
  page.on("pageerror", (error) => rendererErrors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") rendererErrors.push(message.text());
  });
  return page;
}

async function verifyMarkdown(page) {
  const editor = page.getByRole("textbox", { name: "Markdown editor", exact: true });
  const second = page.getByRole("textbox", { name: "Second Markdown editor" });
  const editBox = page.locator("#md-request");
  const status = page.locator("#md-status");
  const before = "Expected value is the average payoff of a decision.";
  const original = (pane) => pane.getByText(before, { exact: true });
  const accept = (pane, section) => pane.getByRole("button", { name: `Accept edit to ${section}` });
  // Read the full CodeMirror document because offscreen lines can be absent from the DOM.
  const snapshot = (pane) => pane.evaluate((node) => {
    const state = node.cmTile.root.view.state;
    return { text: state.doc.toString(), cursor: state.selection.main.head };
  });

  await page.getByRole("button", { name: "Split editor" }).click();
  await second.press("Control+Home");
  await second.press("Shift+End");
  await second.press("Control+Shift+Enter");
  assert.equal(await page.locator("#md-excerpt").textContent(), "# Expected value");
  assert.equal(await editBox.evaluate((node) => node === document.activeElement), true);

  await editBox.press("Escape");
  assert.equal(await second.evaluate((node) => node === document.activeElement), true);
  await page.getByRole("button", { name: "Show task chat" }).click();
  await editBox.press("Control+Enter");
  assert.match(await status.textContent(), /Generating/);
  for (const pane of [editor, second]) {
    assert.equal(await pane.getAttribute("aria-readonly"), "true");
    await pane.press("End");
    await pane.press("x");
    await pane.press("Control+z");
  }
  await accept(second, "Definition").waitFor();
  await original(editor).waitFor();
  await original(second).waitFor();
  assert.equal(await editor.locator(".cm-line").first().textContent(), "# Expected value");
  assert.equal(await second.locator(".cm-line").first().textContent(), "# Expected value");

  await editBox.fill("Make the definition more precise and shorten the caveat.");
  await editBox.press("Control+Enter");
  assert.match(await status.textContent(), /Refining/);
  assert.equal(await editor.getAttribute("aria-readonly"), "true");
  assert.equal(await second.getAttribute("aria-readonly"), "true");
  assert.equal(await accept(second, "Definition").isDisabled(), true);
  await page.getByText(/payoffs weighted by their probabilities/).first().waitFor();

  await accept(second, "Definition").click();
  assert.equal(await accept(editor, "Definition").count(), 0);
  await editor.locator(".cm-line").getByText(/payoffs weighted by their probabilities/).waitFor();
  await second.press("Control+z");
  await original(editor).waitFor();
  await original(second).waitFor();
  await accept(editor, "Calibration").waitFor();
  await accept(second, "Calibration").waitFor();

  await editBox.fill("/fail");
  await editBox.press("Control+Enter");
  await status.getByText("Request failed. Editing restored.").waitFor();
  assert.equal(await editor.getAttribute("aria-readonly"), "false");
  await accept(second, "Calibration").waitFor();

  await editBox.fill("Try a shorter note.");
  await editBox.press("Control+Enter");
  await page.getByRole("button", { name: "Cancel request" }).click();
  assert.equal(await second.getAttribute("aria-readonly"), "false");
  await second.press("Control+Home");
  await second.press("End");
  await second.press("!");
  await editor.getByText("# Expected value!", { exact: true }).waitFor();
  await accept(editor, "Calibration").waitFor();
  console.log("Markdown: selection, focus, generation/refinement lock, accept/undo, failure and cancellation passed");

  await editBox.fill("Restore both suggestions.");
  await editBox.press("Control+Enter");
  await accept(second, "Definition").waitFor();
  await original(second).click();
  const beforeTyping = await snapshot(second);
  const { text, cursor } = beforeTyping;
  await second.press("x");
  await second.press("y");
  await second.press("z");
  const expectedText = text.slice(0, cursor) + "xyz" + text.slice(cursor);
  assert.equal((await snapshot(second)).text, expectedText);
  assert.equal((await snapshot(editor)).text, expectedText);
  await status.getByText(/Definition changed. Refine the task/).waitFor();
  assert.equal(await accept(second, "Definition").isDisabled(), true);
  assert.equal(await accept(second, "Calibration").isEnabled(), true);
  await second.getByText("Refine the task to update this suggestion.", { exact: true }).waitFor();

  await accept(second, "Calibration").click();
  await second.press("Control+z");
  assert.equal((await snapshot(second)).text, expectedText);
  assert.equal((await snapshot(editor)).text, expectedText);
  await editBox.fill("Refine against the updated definition.");
  await editBox.press("Control+Enter");
  await status.getByText(/Suggested edits in Definition and Calibration/).waitFor();
  assert.equal(await accept(second, "Definition").isEnabled(), true);
  assert.equal((await snapshot(second)).text, expectedText);

  await editor.getByText("## Worked example", { exact: true }).click();
  const adjacent = await snapshot(editor);
  await editor.press("Q");
  const edited = adjacent.text.slice(0, adjacent.cursor) + "Q" + adjacent.text.slice(adjacent.cursor);
  await editor.getByRole("button", { name: "Discard edit to Definition" }).click();
  assert.equal((await snapshot(editor)).text, edited);
  assert.equal((await snapshot(second)).text, edited);
  assert.equal(await accept(second, "Calibration").isEnabled(), true);
  console.log("Markdown: full text preserved through native typing, partial acceptance, undo and refinement");
}

async function verifyWorkbench(page) {
  await page.getByRole("tab", { name: "Workbench" }).click();
  await page.getByRole("img", { name: "Measuring reading drift, page 1 of 1" }).waitFor();
  await page.getByRole("button", { name: "Mind map" }).click();
  await page.locator(".wb-graph-canvas canvas").first().waitFor();
  const nodes = page.getByRole("navigation", { name: "Mind map nodes" });
  const branch = nodes.getByRole("button", { name: "Chat Distinguishing repeated quotes" });
  assert.equal(await branch.getAttribute("aria-description"), "Branch from Returning to a passage.");
  assert.match(
    await nodes.getByRole("button", { name: "Chat Returning to a passage" }).getAttribute("aria-description"),
    /Source passage from Measuring reading drift.*Cheatsheet to Reading drift cheatsheet/,
  );
  await branch.press("Enter");
  await page.getByText("What if the same sentence occurs in both columns?", { exact: true }).waitFor();
  await page.getByRole("button", { name: "reading-drift.md", exact: true }).click();
  await page.getByRole("button", { name: "Dock below" }).click();
  await page.locator(".dv-groupview").nth(2).waitFor();
  console.log("Workbench: real PDF fixture, linked graph navigation and split movement passed");
}

try {
  const page = await launch();
  await page.getByRole("button", { name: "Appearance settings" }).click();
  await page.getByLabel("Color theme").selectOption("dark");
  assert.equal(await page.locator("html").getAttribute("data-theme"), "dark");
  await page.keyboard.press("Escape");
  const runtime = await app.evaluate(({ screen }) => ({
    electron: process.versions.electron,
    chromium: process.versions.chrome,
    platform: process.platform,
    scale: screen.getPrimaryDisplay().scaleFactor,
  }));
  console.log(runtime);
  await verifyMarkdown(page);
  await verifyWorkbench(page);

  await app.close();
  app = undefined;
  const reopened = await launch("--force-device-scale-factor=1.5");
  await reopened.getByRole("button", { name: "Appearance settings" }).click();
  assert.equal(await reopened.getByLabel("Color theme").inputValue(), "dark");
  await reopened.getByLabel("Color theme").selectOption("light");
  await reopened.keyboard.press("Escape");
  const window = await app.browserWindow(reopened);
  await window.evaluate((browserWindow) => browserWindow.setContentSize(820, 680));
  await reopened.getByRole("tab", { name: "Workbench" }).click();
  await reopened.getByRole("heading", { name: "notes/reading-drift.md" }).waitFor();
  assert.equal(await reopened.locator(".dv-groupview").count(), 3);
  assert.equal(await reopened.evaluate(() => window.devicePixelRatio), 1.5);
  console.log("Workbench: three groups and the active Markdown tab restored at 1.5 DPR");

  await app.close();
  app = undefined;
  writeFileSync(path.join(profile, "workbench-layout.json"), '{"version":1');
  const recovered = await launch();
  await recovered.getByRole("tab", { name: "Workbench" }).click();
  await recovered.getByRole("status").getByText(/saved layout could not be restored/).waitFor();
  assert.equal(await recovered.locator(".dv-groupview").count(), 2);
  await recovered.getByRole("button", { name: "reading-drift.md", exact: true }).click();
  await recovered.getByRole("button", { name: "Dock below" }).click();
  await recovered.locator(".dv-groupview").nth(2).waitFor();

  await app.close();
  app = undefined;
  const repaired = await launch();
  await repaired.getByRole("tab", { name: "Workbench" }).click();
  await repaired.getByRole("heading", { name: "notes/reading-drift.md" }).waitFor();
  assert.equal(await repaired.locator(".dv-groupview").count(), 3);
  assert.equal(await repaired.getByText(/saved layout could not be restored/).count(), 0);
  console.log("Workbench: malformed layout notification and subsequent layout save/restore passed");

  await app.close();
  app = undefined;
  writeFileSync(path.join(profile, "workbench-layout.json"), JSON.stringify({
    version: 1,
    explorerOpen: false,
    dock: { grid: {}, panels: {} },
  }));
  const fallback = await launch();
  await fallback.getByRole("tab", { name: "Workbench" }).click();
  await fallback.getByRole("status").getByText(/saved layout could not be restored/).waitFor();
  await fallback.getByRole("complementary", { name: "Explorer" }).waitFor();
  assert.equal(await fallback.getByRole("button", { name: "Explorer", exact: true }).getAttribute("aria-expanded"), "true");
  assert.equal(await fallback.locator(".dv-groupview").count(), 2);
  console.log("Workbench: invalid dock grid restores both default groups and opens Explorer");
  async function choose(page, folder) {
    await app.evaluate(({ dialog }, root) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [root] });
    }, folder);
    await page.getByRole("button", { name: "Open forest", exact: true }).click();
    await page.getByRole("heading", { name: path.basename(folder), exact: true }).waitFor();
  }
  const firstForest = path.join(profile, "Research A");
  const secondForest = path.join(profile, "Research B");
  for (const folder of [firstForest, secondForest]) {
    cpSync(path.join(desktop, "fixtures/portable-forest"), folder, { recursive: true });
  }
  await choose(fallback, firstForest);
  await fallback.getByRole("button", { name: "growth-strategy.md", exact: true }).click();
  await fallback.getByRole("button", { name: "Ask about source" }).click();
  const question = "What survives a folder move?";
  await fallback.getByRole("textbox", { name: "Question" }).fill(question);
  await fallback.getByRole("button", { name: "Send question" }).click();
  await fallback.locator(".wb-history p[data-message-id]").filter({ hasText: /Mock response to/ }).first().waitFor();
  await fallback.getByRole("button", { name: "Appearance settings" }).click();
  await fallback.getByLabel("Color theme").selectOption("dark");
  await fallback.keyboard.press("Escape");
  await choose(fallback, secondForest);
  assert.equal(await fallback.locator("html").getAttribute("data-theme"), "dark");
  assert.equal(await fallback.getByRole("button", { name: question }).count(), 0);
  await choose(fallback, firstForest);
  await app.close();
  app = undefined;
  const restoredForest = await launch();
  await restoredForest.getByRole("heading", { name: "Research A", exact: true }).waitFor();
  await restoredForest.getByRole("button", { name: question, exact: true }).click();
  await restoredForest.locator(".wb-history p[data-message-id]").filter({ hasText: /Mock response to/ }).first().waitFor();
  await restoredForest.locator(".wb-chat-panel:visible").getByRole("button", { name: "readings/growth-strategy.md" }).click();
  await restoredForest.getByRole("heading", { name: "readings/growth-strategy.md" }).waitFor();
  const markdown = restoredForest.locator(".wb-markdown-panel:visible");
  const editor = markdown.getByRole("textbox", { name: "Markdown editor", exact: true });
  await editor.press("Control+Home");
  await editor.press("Shift+End");
  await markdown.getByRole("button", { name: "Add task" }).click();
  const request = markdown.getByRole("textbox", { name: "Edit request" });
  await request.fill('Replace "Growth strategy" with "Growth notes" and replace "full stake" with "entire stake".');
  await request.press("Control+Enter");
  await markdown.getByRole("button", { name: "Accept edit to Passage 1" }).click();
  await markdown.getByRole("status").getByText(/Accepted the edit/).waitFor();
  await editor.press("Control+z");
  await markdown.getByRole("button", { name: "Accept edit to Passage 2" }).waitFor();
  await markdown.getByRole("button", { name: "Discard edit to Passage 2" }).click();
  await editor.press("Control+End");
  await editor.press("Alt+/");
  await markdown.locator(".md-completion").waitFor();
  await editor.press("Escape");
  await editor.press("Alt+/");
  await markdown.locator(".md-completion").waitFor();
  await editor.press("Tab");
  const edited = path.join(firstForest, "readings", "growth-strategy.md");
  for (let tries = 0; tries < 40 && !readFileSync(edited, "utf8").includes("source evidence."); tries++)
    await new Promise(resolve => setTimeout(resolve, 100));
  assert.match(readFileSync(edited, "utf8"), /# Growth strategy[\s\S]*full stake[\s\S]*source evidence\./);
  console.log("Markdown file: disjoint edits, partial acceptance, undo, inline dismissal/acceptance and disk save passed");
  assert.equal(await restoredForest.locator("html").getAttribute("data-theme"), "dark");
  console.log("Forest: native chooser, persisted chat, cross-forest isolation, theme and restart passed");
  assert.deepEqual(rendererErrors, []);
} finally {
  await app?.close();
  const target = realpathSync(profile);
  if (path.dirname(target) === temp && path.basename(target).startsWith("drawbridge-smoke-")) {
    rmSync(target, { recursive: true, force: true, maxRetries: 3 });
  }
}
