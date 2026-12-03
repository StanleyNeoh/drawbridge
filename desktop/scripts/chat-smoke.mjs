import assert from "node:assert/strict";
import { mkdir, mkdtemp, readdir, readFile, realpath, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { _electron } from "playwright-core";
import { annotate } from "./selected-passage.mjs";

// From desktop: bun run build, then bun scripts/chat-smoke.mjs [path-to-Drawbridge.exe]
const desktop = path.resolve(import.meta.dirname, "..");
if (process.versions.bun) {
  const node = createRequire(import.meta.url)("electron");
  const run = Bun.spawn([node, process.argv[1], ...process.argv.slice(2)], {
    cwd: desktop, env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" }, stdout: "inherit", stderr: "inherit",
  });
  process.exit(await run.exited);
}
const executablePath = process.argv[2] ? path.resolve(process.argv[2]) : createRequire(import.meta.url)("electron");
const temp = await realpath(tmpdir());
const scratch = await mkdtemp(path.join(temp, "drawbridge-chat-"));
const folder = path.join(scratch, "Reading notes");
const profile = path.join(scratch, "profile");
const { ELECTRON_RUN_AS_NODE, ...env } = process.env;
let app;
async function launch() {
  app = await _electron.launch({
    executablePath,
    args: [...(process.argv[2] ? [] : [desktop]), "--drawbridge-hidden", "--user-data-dir=" + profile],
    env,
    timeout: 15000,
  });
  const page = await app.firstWindow({ timeout: 15000 });
  page.setDefaultTimeout(10000);
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(800, 600));
  return page;
}
async function checkComposer(page, followUp = false) {
  const panel = page.locator(".wb-chat-panel:visible");
  const input = panel.getByRole("textbox", { name: "Question", exact: true });
  await input.waitFor();
  assert.equal(await input.getAttribute("placeholder"), followUp ? "Ask a follow-up…" : "Ask a question…");
  assert.equal(await input.evaluate(node => {
    const bounds = node.getBoundingClientRect();
    const panel = node.closest(".wb-chat-panel").getBoundingClientRect();
    return bounds.width > 50 && bounds.top >= panel.top && bounds.bottom <= panel.bottom &&
      document.elementFromPoint(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2) === node;
  }), true);
  return input;
}
try {
  await mkdir(folder);
  let page = await launch();
  await app.evaluate(({ dialog }, folder) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [folder] });
  }, folder);
  await page.getByRole("button", { name: "Open forest", exact: true }).click();
  await page.getByRole("button", { name: "New chat", exact: true }).click();
  const question = "How can I examine a claim?";
  let input = await checkComposer(page);
  await input.fill("/rasterise");
  await input.press("Enter");
  await page.locator(".wb-chat-panel:visible").getByRole("alert")
    .getByText("Start the conversation before creating a cheatsheet.", { exact: true }).waitFor();
  assert.equal(await input.inputValue(), "/rasterise");
  await input.fill(question);
  await input.press("Enter");
  const claim = page.locator(".wb-history article.md-preview").filter({has:page.getByRole("heading",{name:"Reading the claim",exact:true})});
  await claim.waitFor();
  await page.getByRole("button",{name:"Request body",exact:true}).click();
  const mockInspector = page.getByRole("dialog",{name:"Request body",exact:true});
  await mockInspector.getByText("Local mock input",{exact:true}).waitFor();
  assert.equal(JSON.parse(await mockInspector.locator("pre").textContent()).messages.at(-1).text,question);
  await mockInspector.getByRole("button",{name:"Close",exact:true}).click();
  assert.equal(await claim.locator("ol li").count(),3);
  assert.equal(await claim.locator("strong").first().textContent(),"main claim");
  await checkComposer(page, true);
  await app.close();
  app = undefined;

  page = await launch();
  await page.locator('#resume-forest').click();
  await page.getByRole("button", { name: question, exact: true }).click();
  input = await checkComposer(page, true);
  const followUp = "What else could I compare?";
  await input.fill(followUp);
  await input.press("Enter");
  const comparison = page.locator(".wb-history article.md-preview").filter({has:page.getByRole("heading",{name:"Comparing observations",exact:true})});
  await comparison.locator(".katex-display .katex-html").waitFor();
  assert.equal(await comparison.locator(".katex-html").count(),3);
  assert.equal(await comparison.locator("math[display=block]").count(),1);
  assert.equal(await comparison.evaluate(async node => {
    await document.fonts.ready;
    const glyph = node.querySelector(".katex-html .mathnormal");
    return glyph && getComputedStyle(glyph).fontFamily.includes("KaTeX_Math") &&
      [...document.fonts].some(font => font.family === "KaTeX_Math" && font.status === "loaded");
  }),true);
  await checkComposer(page, true);
  const chats = path.join(folder, ".chats");
  const files = (await readdir(chats)).filter(name => name.endsWith(".json"));
  assert.equal(files.length, 1);
  const { turns } = JSON.parse(await readFile(path.join(chats, files[0]), "utf8"));
  assert.deepEqual(turns.map(turn => turn.question.text), [question, followUp]);
  console.log("Chat passed at 800×600: visible composer, keyboard submission, draft restored after a rejected send, reopened history and two fixture replies.");
  const richText = ["## Results", "", "Compare **first** and *second* readings.",
    "", "- red", "- blue", "", "```text", "x < y", "```", "", "Inline $x_i$ and display", "", "$$x^2=4$$"].join("\n");
  // Exercise the real adapter and UI with a deterministic local transport.
  await app.evaluate((_electron, text) => {
    globalThis.fetch = async (_url, init) => {
      globalThis.testRequestBody = JSON.parse(init.body);
      return Response.json({ choices: [{message: {content: JSON.stringify({ text, claims: [] })}}] });
    };
  }, richText);
  await page.getByRole("button", { name: "Appearance settings" }).click();
  await page.getByLabel("DeepSeek API key").fill("synthetic-formatting-fixture");
  await page.getByLabel("Chat model").selectOption("deepseek-flash");
  await page.getByRole("button", { name: "Save model" }).click();
  await page.keyboard.press("Escape");
  input = await checkComposer(page, true);
  await input.fill("Compare");
  await input.press("Shift+Enter");
  await input.press("r");
  assert.equal(await input.inputValue(), "Compare\nr");
  await input.press("Enter");
  const rich = page.locator(".wb-chat-panel:visible .md-preview").filter({has:page.getByRole("heading",{name:"Results"})}).last();
  await rich.locator("strong").waitFor();
  await page.getByRole("tabpanel",{name:question,exact:true}).getByRole("button",{name:"Chat details"}).click();
  const details = page.getByRole("dialog",{name:"Chat details"});
  await details.getByLabel("Bookmark conversation").check();
  await details.getByRole("button",{name:"Save",exact:true}).click();
  await details.waitFor({state:"hidden"});
  assert.equal(await rich.locator("li").count(),2);
  assert.equal(await rich.locator("pre code").textContent(),"x < y");
  assert.equal(await rich.locator("math").count(),2);
  assert.equal(await rich.locator("math[display=block]").count(),1);
  await rich.evaluate(node => {
    const range = document.createRange();
    range.setStart(node.querySelector("strong").firstChild,0);
    range.setEnd(node.querySelector("em").firstChild,6);
    getSelection().removeAllRanges(); getSelection().addRange(range);
  });
  const childQuestion = "Which reading comes first?";
  await annotate(page,"Explain this",childQuestion);
  await page.getByRole("tabpanel",{name:childQuestion,exact:true}).getByRole("heading",{name:"Results"}).waitFor();
  const branchPane = page.getByRole("tabpanel",{name:childQuestion,exact:true});
  await branchPane.getByRole("button",{name:"Request body",exact:true}).click();
  const inspector = page.getByRole("dialog",{name:"Request body",exact:true});
  const displayedBody = JSON.parse(await inspector.locator("pre").textContent());
  assert.deepEqual(displayedBody, await app.evaluate(()=>globalThis.testRequestBody));
  const prompts = displayedBody.messages.filter(m=>m.role==="user").map(m=>m.content);
  assert.deepEqual(prompts.slice(0,-1), [question,followUp,"Compare\nr"]);
  assert.equal(prompts.at(-1), childQuestion + "\n\nSelected passage:\nfirst and second");
  await inspector.getByRole("button",{name:"Close",exact:true}).click();
  assert.equal(await branchPane.locator(".wb-sent-passage").textContent(),prompts.at(-1).slice(childQuestion.length).trimStart());
  const renamedParent = "Comparison readings";
  const explorer = page.getByRole("navigation",{name:"Research forest"});
  await explorer.getByRole("button",{name:question,exact:true}).click({button:"right"});
  await page.getByRole("menuitem",{name:"Rename conversation"}).click();
  const rename = page.getByRole("dialog",{name:"Rename conversation"});
  await rename.getByLabel("Conversation label").fill(renamedParent);
  await rename.getByRole("button",{name:"Save",exact:true}).click();
  await explorer.getByRole("button",{name:renamedParent,exact:true}).waitFor();
  await app.close(); app = undefined;
  page = await launch();
  await page.locator('#resume-forest').click();
  const restoredParent = page.getByRole("navigation",{name:"Research forest"}).getByRole("button",{name:renamedParent,exact:true});
  await restoredParent.waitFor();
  assert.match(await restoredParent.getAttribute("aria-description"),/Bookmarked/);
  await page.getByRole("tabpanel",{name:childQuestion,exact:true}).getByRole("button",{name:"Request body"}).click();
  assert.deepEqual(JSON.parse(await page.getByRole("dialog",{name:"Request body"}).locator("pre").textContent()),displayedBody);
  await page.keyboard.press("Escape");
  await page.getByRole("button",{name:"Parent conversation",exact:true}).click();
  assert.equal(await page.evaluate(()=>getSelection().toString()),"first and second");
  const parent = page.getByRole("tabpanel",{name:renamedParent,exact:true});
  const mark = parent.locator(".md-preview strong").last();
  await mark.hover();
  await page.getByRole("tooltip").filter({hasText:childQuestion}).waitFor();
  await mark.click({button:"right"});
  await page.getByRole("menuitem",{name:"Delete passage"}).click();
  const confirm = page.getByRole("dialog",{name:"Confirm deletion"});
  await confirm.getByText("Conversation · " + childQuestion).waitFor();
  assert.equal(await confirm.getByRole("button",{name:"Cancel"}).evaluate(node=>node===document.activeElement),true);
  await page.keyboard.press("Enter");
  await confirm.waitFor({state:"hidden"});
  await parent.getByRole("textbox",{name:"Question",exact:true}).click();
  assert.equal(await page.evaluate(()=>getSelection().toString()),"");
  assert.equal(await parent.locator("[data-passage]").count(),0);
  await page.getByRole("tooltip").waitFor({state:"hidden"});
  const childItem = page.getByRole("navigation",{name:"Research forest"}).getByRole("button",{name:childQuestion,exact:true});
  await childItem.focus();
  await childItem.press("Shift+F10");
  await page.getByRole("menuitem",{name:"Delete conversation"}).focus();
  await page.keyboard.press("Enter");
  await confirm.getByText("Conversation · " + childQuestion).waitFor();
  await confirm.getByRole("button",{name:"Delete listed items"}).press("Enter");
  await confirm.waitFor({state:"hidden"});
  await app.close(); app = undefined;
  page = await launch();
  await page.locator('#resume-forest').click();
  assert.equal(await page.getByRole("button",{name:childQuestion,exact:true}).count(),0);
  await page.getByRole("tabpanel",{name:renamedParent,exact:true}).getByRole("heading",{name:"Results"}).waitFor();
  console.log("Formatted Flash fixture, inline and display math, Shift+Enter, restored cross-format branch, hover, click-away, keyboard deletion and surviving parent passed.");
} finally {
  await app?.close();
  const target = await realpath(scratch);
  if (path.dirname(target) === temp && path.basename(target).startsWith("drawbridge-chat-"))
    await rm(target, { recursive: true, force: true, maxRetries: 3 });
}
