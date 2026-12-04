import assert from "node:assert/strict";
import { mkdir, mkdtemp, realpath, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { _electron } from "playwright-core";

// From desktop: bun run build && bun scripts/chat-branch-smoke.mjs
const desktop = path.resolve(import.meta.dirname, "..");
const executablePath = createRequire(import.meta.url)("electron");
if (process.versions.bun) {
  const run = Bun.spawn([executablePath, process.argv[1]], {
    cwd: desktop, env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" }, stdout: "inherit", stderr: "inherit",
  });
  process.exit(await run.exited);
}

const temp = await realpath(tmpdir());
const scratch = await mkdtemp(path.join(temp, "drawbridge-chat-branch-"));
const forest = path.join(scratch, "Forest");
const { ELECTRON_RUN_AS_NODE, ...env } = process.env;
let app;
async function launch() {
  app = await _electron.launch({
    executablePath, args: [desktop, "--drawbridge-hidden", "--user-data-dir=" + path.join(scratch, "profile")], env,
  });
  const page = await app.firstWindow();
  page.setDefaultTimeout(10000);
  await page.waitForURL("drawbridge://app/index.html", { waitUntil: "domcontentloaded" });
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1000, 720));
  return page;
}

async function ask(panel, question) {
  const input = panel.getByRole("textbox", { name: "Question", exact: true });
  await input.fill(question);
  await input.press("Enter");
}

const parentQuestion = "How can I examine a claim?";
const branchQuestion = "Compare alternative explanations.";
function conversation(page, title) {
  return page.getByRole("tabpanel", { name: title, exact: true });
}
function forestItem(page, title) {
  return page.getByRole("navigation", { name: "Research forest" }).getByRole("button", { name: title, exact: true });
}

try {
  await mkdir(forest);
  let page = await launch();
  await app.evaluate(({ dialog }, forest) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [forest] });
  }, forest);
  await page.getByRole("button", { name: "Open forest", exact: true }).click();
  await page.getByRole("button", { name: "New chat", exact: true }).click();
  await ask(conversation(page, "New chat"), parentQuestion);
  await conversation(page, parentQuestion).getByRole("heading", { name: "Reading the claim" }).waitFor();

  await forestItem(page, parentQuestion).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Branch conversation", exact: true }).click();
  const draft = conversation(page, "Unanchored conversation");
  await draft.getByText("Ancestor path", { exact: true }).click();
  await draft.getByRole("button", { name: parentQuestion, exact: true }).waitFor();
  await ask(draft, branchQuestion);
  await conversation(page, branchQuestion).getByRole("heading", { name: "Comparing observations" }).waitFor();
  await app.close();
  app = undefined;

  page = await launch();
  await page.locator("#resume-forest").click();
  await forestItem(page, branchQuestion).click();
  const branch = conversation(page, branchQuestion);
  await branch.getByRole("heading", { name: "Comparing observations" }).waitFor();
  const history = branch.getByRole("log", { name: "Conversation history" });
  assert.deepEqual(await history.locator(".wb-sent-question").allTextContents(), [branchQuestion]);
  await branch.getByText("Ancestor path", { exact: true }).click();
  await branch.getByRole("button", { name: parentQuestion, exact: true }).click();
  await conversation(page, parentQuestion).getByRole("heading", { name: "Reading the claim" }).waitFor();
  console.log("Created and reopened an unanchored Conversation branch from the Forest explorer.");
} finally {
  await app?.close();
  const target = await realpath(scratch);
  if (path.dirname(target) === temp && path.basename(target).startsWith("drawbridge-chat-branch-"))
    await rm(target, { recursive: true, force: true, maxRetries: 3 });
}
