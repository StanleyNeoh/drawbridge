import assert from "node:assert/strict";
import { cp, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { _electron } from "playwright-core";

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
  page.setDefaultTimeout(8000);
  const errors = [];
  page.on("pageerror", error => errors.push(String(error)));
  const control = name => page.getByRole("button", { name, exact: true });
  await page.locator("#resume-forest").click();
  await page.getByRole("heading", { name: "Research", exact: true }).waitFor();
  await control("Search").click();
  await page.getByRole("searchbox").fill("factor of one");
  await page.getByRole("button", { name: /Answer · Start with a factor/ }).click();
  await page.waitForFunction(() => window.getSelection()?.toString() === "factor of one").catch(async error => {
    console.error("Search jump", { errors, panel: await page.locator(".wb-chat-panel:visible").allTextContents() });
    throw error;
  });
  const chat = page.locator(".wb-chat-panel:visible").filter({ hasText: "How would you check that?" });
  await chat.getByRole("textbox", { name: "Question" }).fill("/rasterise zero wealth as cheatsheets/test.md");
  await chat.getByRole("button", { name: "Send question" }).click();
  await chat.getByRole("button", { name: "Open cheatsheet" }).click();
  await page.getByRole("heading", { name: "cheatsheets/test.md" }).waitFor();
  assert.match(await readFile(join(folder, "cheatsheets/test.md"), "utf8"), /Conversation summary \(unverified\)/);
  await page.getByRole("button", { name: "Source chat · Zero wealth" }).click();
  await chat.getByText("Start with a factor of one and multiply it by zero.", { exact: true }).waitFor();
  await control("Search").click();
  await control("Organize library").click();
  await control("Rename or move Compare growth strategies").click();
  await page.getByRole("textbox", { name: "Tree title" }).fill("Growth research");
  await page.getByRole("textbox", { name: "Library folder" }).fill("Reading");
  await control("Save").click();
  await page.getByRole("dialog").getByText("Reading", { exact: true }).waitFor();
  await page.keyboard.press("Escape");
  await control("Mind map").click();
  await page.locator(".discovery-canvas canvas").first().waitFor();
  const navigation = page.getByLabel("Mind map navigation");
  const relation = "Cheatsheet · Zero wealth → cheatsheets/test.md";
  await navigation.getByRole("option",{name:relation, exact:true}).waitFor({state:"attached"});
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
  assert.match(await navigation.getByRole("option",{ name:"cheatsheets/test.md", exact:true }).getAttribute("aria-description"), /Cheatsheet · Zero wealth/);
  await navigation.selectOption({label:relation});
  await page.getByRole("heading", { name: "cheatsheets/test.md" }).waitFor();
  await control("Mind map").click();
  await control("Zoom in").click(); await control("Zoom out").click(); await control("Fit graph").click();
  await page.getByLabel("Mind map filter").selectOption("markdown");
  await navigation.selectOption({label:"cheatsheets/test.md"});
  await page.getByRole("heading", { name: "cheatsheets/test.md" }).waitFor();
  assert.deepEqual(errors, []);
  console.log("Discovery UI passed: exact message selection, branch cheatsheet, portable link, library move, and zoom, fit and named navigation in a large graph.");
} finally {
  await app?.close();
  const path = await realpath(profile);
  if (dirname(path) === temporary && basename(path).startsWith("drawbridge-discovery-ui-")) await rm(path, { recursive: true, force: true, maxRetries: 3 });
}
