import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { cp, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { _electron } from "playwright-core";
import { detachDockedPanel, dockDesktopPanel, panelGroup } from "./workbench-panels.mjs";

const desktop = resolve(fileURLToPath(new URL("../", import.meta.url)));
if (process.versions.bun) {
  const executable = createRequire(import.meta.url)("electron");
  const child = Bun.spawn([executable, fileURLToPath(import.meta.url), ...process.argv.slice(2)], {
    cwd: desktop, env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" }, stdout: "inherit", stderr: "inherit",
  });
  process.exit(await child.exited);
}
const temporary = await realpath(tmpdir());
const profile = await mkdtemp(join(temporary, "drawbridge-discovery-ui-"));
const folder = join(profile, "Research");
const { ELECTRON_RUN_AS_NODE, ...env } = process.env;
let app;
try {
  await cp(join(desktop, "fixtures/portable-forest"), folder, { recursive: true });
  const longNames = Array.from({ length: 120 }, (_, index) =>
    `readings/region-common-weather-observations-shared-district-${index + 1}.md`);
  await Promise.all(longNames.map((name, index) => writeFile(join(folder, name), `# District ${index + 1}\n`)));
  await writeFile(join(profile, "recent-forest.json"), JSON.stringify(folder));
  const packaged = process.argv[2] && await realpath(process.argv[2]);
  app = await _electron.launch({
    executablePath: packaged || process.execPath,
    args: [...(packaged ? [] : [desktop]), "--drawbridge-hidden", "--user-data-dir=" + profile], env, timeout: 15000,
  });
  const page = await app.firstWindow({ timeout: 15000 });
  const display = await app.evaluate(({ screen }) => {
    const { size, scaleFactor } = screen.getPrimaryDisplay();
    return { size, scaleFactor, electron: process.versions.electron };
  });
  const viewport = await page.evaluate(() => ({ width: innerWidth, height: innerHeight, devicePixelRatio }));
  const manifest = await readFile(join(folder, ".meta", "forest.json"));
  console.log("Discovery verification environment", {
    ...display, viewport, manifestSha256: createHash("sha256").update(manifest).digest("hex"),
  });
  page.setDefaultTimeout(8000);
  const errors = [];
  page.on("pageerror", error => errors.push(String(error)));
  const control = name => page.getByRole("button", { name, exact: true });
  const tool = (owner, name) => owner.getByRole("tabpanel", { name, exact: true });
  async function detach(panel, name) {
    const detached = await detachDockedPanel(app, page, panel, name);
    detached.page.on("pageerror", error => errors.push(String(error)));
    return detached;
  }
  await page.locator("#resume-forest").click();
  await page.getByRole("heading", { name: "Research", exact: true }).waitFor({ timeout: 45000 });
  await control("Search").click();
  const search = tool(page, "Search");
  assert.ok(await panelGroup(search).getByRole("tab").count() > 1);
  await search.getByLabel("Match type").selectOption("Answer");
  await search.getByRole("searchbox").fill("factor of one");
  const answer = panel => panel.getByRole("button", { name: /Answer · Start with a factor/ });
  await answer(search).waitFor();
  const detachedSearch = await detach(search, "Search");
  assert.equal(await detachedSearch.panel.getByRole("searchbox").inputValue(), "factor of one");
  assert.equal(await detachedSearch.panel.getByLabel("Match type").inputValue(), "Answer");
  await answer(detachedSearch.panel).waitFor();
  const documentMatch = panel => panel.getByRole("button", { name: "Library title · Compare growth strategies", exact: true });
  await detachedSearch.panel.getByLabel("Search scope").selectOption({ label: "readings/growth-strategy.md" });
  await detachedSearch.panel.getByLabel("Match type").selectOption("Library title");
  await detachedSearch.panel.getByRole("searchbox").fill("Compare growth");
  await documentMatch(detachedSearch.panel).waitFor();
  await detachedSearch.panel.getByRole("checkbox", { name: "Unavailable files" }).check();
  await detachedSearch.panel.getByText("No matches.", { exact: true }).waitFor();
  await dockDesktopPanel(app, page, detachedSearch.page, detachedSearch.panel, "Search");
  assert.equal(await search.getByRole("searchbox").inputValue(), "Compare growth");
  assert.equal(await search.getByLabel("Search scope").locator("option:checked").textContent(), "readings/growth-strategy.md");
  assert.equal(await search.getByLabel("Match type").inputValue(), "Library title");
  assert.ok(await search.getByRole("checkbox", { name: "Unavailable files" }).isChecked());
  await search.getByText("No matches.", { exact: true }).waitFor();
  await search.getByRole("checkbox", { name: "Unavailable files" }).uncheck();
  await documentMatch(search).click();
  await page.getByRole("heading", { name: "readings/growth-strategy.md", exact: true }).waitFor();
  await control("Search").click();
  const excerpt = "An allocation can lose the full stake.";
  await search.getByLabel("Match type").selectOption("Excerpt");
  await search.getByRole("searchbox").fill(excerpt);
  await search.getByRole("button", { name: "Excerpt · " + excerpt, exact: true }).click();
  await page.waitForFunction(quote => window.getSelection()?.toString() === quote, excerpt, { timeout: 5000 });
  await control("Search").click();
  await search.getByLabel("Search scope").selectOption("");
  await search.getByLabel("Match type").selectOption("Chat title");
  await search.getByRole("searchbox").fill("Zero wealth");
  await search.getByRole("button", { name: "Chat title · Zero wealth", exact: true }).click();
  await page.getByRole("tabpanel", { name: "Zero wealth", exact: true }).waitFor();
  await control("Search").click();
  await search.getByLabel("Match type").selectOption("Answer");
  await search.getByRole("searchbox").fill("factor of one");
  const passageSearch = await detach(search, "Search");
  await answer(passageSearch.panel).click();
  await page.waitForFunction(() => window.getSelection()?.toString() === "factor of one").catch(async error => {
    console.error("Search jump", { errors, panel: await page.locator(".wb-chat-panel:visible").allTextContents() });
    throw error;
  });
  await dockDesktopPanel(app, page, passageSearch.page, passageSearch.panel, "Search");
  const chat = page.locator(".wb-chat-panel:visible").filter({ hasText: "How would you check that?" });
  await chat.getByRole("textbox", { name: "Question" }).fill("/rasterise zero wealth as cheatsheets/test.md");
  await chat.getByRole("button", { name: "Send question" }).click();
  await chat.getByRole("button", { name: "Open cheat sheet" }).click({ timeout: 20_000 });
  await page.getByRole("heading", { name: "cheatsheets/test.md" }).waitFor();
  assert.match(await readFile(join(folder, "cheatsheets/test.md"), "utf8"), /Conversation summary \(unverified\)/);
  await page.getByRole("button", { name: "Open conversation · Zero wealth" }).click();
  await chat.getByText("Start with a factor of one and multiply it by zero.", { exact: true }).waitFor();
  await control("Search").click();
  await control("Organize library").click();
  await control("Rename or move Compare growth strategies").click();
  await page.getByRole("textbox", { name: "Library title" }).fill("Growth research");
  await page.getByRole("textbox", { name: "Library folder" }).fill("Reading");
  await control("Save").click();
  await page.getByRole("dialog").getByText("Reading", { exact: true }).waitFor();
  await page.getByRole("dialog").getByRole("button", { name: "Growth research", exact: true }).waitFor();
  await page.keyboard.press("Escape");
  await control("Mind map").click();
  const map = tool(page, "Mind map");
  assert.ok(await panelGroup(map).getByRole("tab").count() > 1);
  await map.locator(".discovery-canvas canvas").first().waitFor();
  const navigation = map.getByLabel("Mind map navigation");
  const relation = "Cheat sheet · Zero wealth → cheatsheets/test.md";
  await navigation.getByRole("option", { name: relation, exact: true }).waitFor({ state: "attached", timeout: 90_000 })
    .catch(async error => {
      console.error("Mind map relationships", await navigation.locator('option[value^="edge-"]').allTextContents());
      console.error("Workbench status", await page.locator(".wb-layout-status:not([hidden])").allTextContents());
      throw error;
    });
  for (const name of longNames.slice(-2)) {
    await navigation.getByRole("option", { name, exact: true }).waitFor({ state: "attached" });
  }
  const zoomHint = page.getByText("Zoom in to read labels.", { exact: true });
  await zoomHint.waitFor();
  for (let step = 0; step < 16 && await zoomHint.isVisible(); step++) {
    await control("Zoom in").press("Enter");
  }
  await zoomHint.waitFor({ state: "hidden" });
  await control("Fit graph").press("Enter");
  await zoomHint.waitFor();
  assert.match(await navigation.getByRole("option",{ name:"cheatsheets/test.md", exact:true }).getAttribute("aria-description"), /Cheat sheet · Zero wealth/);
  await navigation.selectOption({label:relation});
  await page.getByRole("heading", { name: "cheatsheets/test.md" }).waitFor();
  await control("Mind map").click();
  await control("Zoom in").click(); await control("Zoom out").click(); await control("Fit graph").click();
  await map.getByLabel("Mind map filter").selectOption("markdown");
  await navigation.getByRole("option", { name: relation, exact: true }).waitFor({ state: "detached" });
  const detachedMap = await detach(map, "Mind map");
  const detachedFilter = detachedMap.panel.getByLabel("Mind map filter");
  const detachedNavigation = detachedMap.panel.getByLabel("Mind map navigation");
  const detachedZoomHint = detachedMap.panel.getByText("Zoom in to read labels.", { exact: true });
  assert.equal(await detachedFilter.inputValue(), "markdown");
  await detachedMap.panel.locator(".discovery-canvas canvas").first().waitFor();
  await detachedMap.panel.getByRole("button", { name: "Fit graph", exact: true }).click();
  await detachedZoomHint.waitFor();
  for (let step = 0; step < 16 && await detachedZoomHint.isVisible(); step++) {
    await detachedMap.panel.getByRole("button", { name: "Zoom in", exact: true }).press("Enter");
  }
  await detachedZoomHint.waitFor({ state: "hidden" });
  await detachedFilter.selectOption("chat");
  const canvas = detachedMap.panel.locator(".discovery-canvas");
  const nodePosition = await canvas.evaluate(container => {
    const graph = container._cyreg.cy;
    return graph.nodes().find(node => node.data("label") === "Zero wealth").renderedPosition();
  });
  await canvas.click({ position: nodePosition });
  const zeroWealth = owner => owner.getByRole("tabpanel", { name: "Zero wealth", exact: true });
  await Promise.any([zeroWealth(page).waitFor(), zeroWealth(detachedMap.page).waitFor()]);
  await control("Mind map").click();
  await detachedFilter.selectOption("");
  await detachedNavigation.getByRole("option", { name: relation, exact: true }).waitFor({ state: "attached" });
  await detachedNavigation.selectOption({ label: relation });
  const target = owner => owner.getByRole("heading", { name: "cheatsheets/test.md", exact: true });
  await Promise.any([target(page).waitFor(), target(detachedMap.page).waitFor()]);
  await control("Mind map").click();
  await dockDesktopPanel(app, page, detachedMap.page, detachedMap.panel, "Mind map");
  await map.locator(".discovery-canvas canvas").first().waitFor();
  await navigation.selectOption({ label: "cheatsheets/test.md" });
  await target(page).waitFor();
  assert.deepEqual(errors, []);
  console.log("Discovery UI passed: shared tabs, Search scope, filters and results through docking, navigation to documents and exact chat text, library move, and graph filtering, zoom and navigation in both window placements.");
} finally {
  await app?.close();
  const path = await realpath(profile);
  if (dirname(path) === temporary && basename(path).startsWith("drawbridge-discovery-ui-")) await rm(path, { recursive: true, force: true, maxRetries: 3 });
}
