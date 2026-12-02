// Run via bun scripts/launch.ts --live-deepseek <packaged exe> [--paper].
// --follow-up authorizes a second request in the same conversation.
import { _electron } from "playwright-core";
import { annotate } from "./selected-passage.mjs";
import { copyFile, mkdir, mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
const desktop = path.resolve(import.meta.dirname, "..");
const executablePath = await realpath(process.argv[2]);
const temp = await realpath(tmpdir());
const scratch = await mkdtemp(path.join(temp, "drawbridge-live-"));
const folder = path.join(scratch, "Public fixtures");
const profile = path.join(scratch, "profile");
const paperTest = process.argv.includes("--paper");
const followUp = process.argv.includes("--follow-up");
const source = paperTest ? "attention-is-all-you-need-v7.pdf" : "mixed-scan.pdf";
const { ELECTRON_RUN_AS_NODE, ...env } = process.env;
let app;
async function launch() {
  app = await _electron.launch({ executablePath, args: ["--drawbridge-hidden", "--user-data-dir=" + profile], env });
  return app.firstWindow();
}
try {
  await mkdir(folder);
  await copyFile(path.join(desktop, "fixtures/windows/forest/papers", source), path.join(folder, source));
  const setup = await launch();
  await setup.getByRole("button",{name:"Appearance settings"}).click();
  await setup.getByLabel("DeepSeek API key").focus();
  await app.evaluate(async ({ BrowserWindow }, file) => {
    const wc = BrowserWindow.getAllWindows()[0].webContents;
    if (!await wc.executeJavaScript('document.activeElement.matches("#model-key[type=password]")'))
      throw Error("Expected the password field");
    await wc.insertText(process.getBuiltinModule("fs").readFileSync(file, "utf8").trim());
  }, path.resolve(desktop, "../.apikey"));
  await setup.getByRole("button",{name:"Save model"}).click();
  await setup.locator("#model-status").filter({hasText:"DeepSeek Flash is active."}).waitFor();
  const closed = app.waitForEvent("close");
  await app.evaluate(({ app }) => { setImmediate(() => app.exit(0)); });
  await closed;
  const page = await launch();
  page.setDefaultTimeout(15000);
  await page.locator("#active-model").filter({hasText:"DeepSeek Flash"}).waitFor();
  await app.evaluate(({ dialog, BrowserWindow }, {folder, paperTest, followUp}) => {
    BrowserWindow.getAllWindows()[0].setContentSize(1280,1000);
    dialog.showOpenDialog = async () => ({ canceled:false, filePaths:[folder] });
    const transport = globalThis.fetch;
    globalThis.liveResult = { requests:0 };
    globalThis.fetch = async (url, init) => {
      const result = globalThis.liveResult;
      if (url !== "https://api.deepseek.com/chat/completions" || result.requests >= (followUp ? 2 : 1)) throw Error("Request outside test scope");
      const body = JSON.parse(init.body);
      if (init.body.includes("data:image/png;base64,") === paperTest || init.body.includes(JSON.stringify(folder).slice(1,-1)) ||
        !body.messages.some(m => typeof m.content === "string" && m.content.includes("attention mechanisms"))) throw Error("Unexpected evidence");
      result.requests++;
      const start = Date.now();
      const response = await transport(url, init);
      result.status = response.status;
      const data = await response.clone().json();
      result.elapsedMs = Date.now() - start;
      result.usage = Object.fromEntries(Object.entries(data.usage || {}).filter(([,v])=>typeof v === "number"));
      return response;
    };
  }, {folder, paperTest, followUp});
  const button = name => page.getByRole("button", {name, exact:true});
  await button("Open forest").click();
  console.log("Opened the public fixture forest.");
  await button(source).click();
  if (paperTest) {
    const span = page.locator(".wb-text-layer:visible span").filter({hasText:/attention mechanisms/i}).first();
    await span.evaluate(node => {
      const text = node.firstChild;
      const start = text.textContent.toLowerCase().indexOf("attention mechanisms");
      const range = document.createRange();
      range.setStart(text,start); range.setEnd(text,start+"attention mechanisms".length);
      getSelection().removeAllRanges(); getSelection().addRange(range);
    });
  } else {
    const jump = page.getByRole("spinbutton",{name:"Page number"});
    await jump.fill("2"); await jump.press("Enter");
    await page.getByText(/This page has no selectable text/).waitFor();
    await page.getByLabel("Zoom",{exact:true}).selectOption("0.5");
    await button("Select region").click();
    const rect = await page.locator(".wb-reader-page:visible").boundingBox();
    await page.mouse.move(rect.x+36,rect.y+141); await page.mouse.down();
    await page.mouse.move(rect.x+270,rect.y+258); await page.mouse.up();
    await page.getByText("Image region selected.").waitFor();
  }
  await annotate(page,"Explain this",paperTest
    ? "Which mechanism does the selected passage identify? Give one short answer and cite the supplied excerpt using its evidence ID."
    : 'Attention Is All You Need describes a model “based solely on attention mechanisms”. Name that mechanism and report the median in seconds from the selected chart. Cite the chart for the median. Be brief.', paperTest ? undefined : page.locator(".wb-active-mark:visible").first());
  const answer = page.locator(".wb-chat-message:not(.wb-chat-question) > [data-message-id]").first();
  const reached = await answer.waitFor({timeout:70000}).then(()=>true,()=>false);
  const content = reached ? await answer.textContent() : "";
  const result = await app.evaluate(()=>globalThis.liveResult);
  if (followUp && reached) {
    const input = page.getByRole("textbox",{name:"Question",exact:true});
    await input.fill("Restate the mechanism in one short sentence.");
    await input.press("Enter");
    const next = page.locator(".wb-chat-message:not(.wb-chat-question) > [data-message-id]").nth(1);
    await next.waitFor({timeout:70000});
    const second = await app.evaluate(()=>globalThis.liveResult);
    console.log(JSON.stringify({followUp:true, ...second}));
    if (second.requests !== 2 || second.status !== 200 || !/attention/i.test(await next.textContent())) process.exitCode = 1;
  }
  const evidence = page.locator(".wb-chat-message details").filter({has:page.getByText("Evidence and search history",{exact:true})}).first();
  const citation = evidence.locator("p button").first();
  let returned = false;
  if (await citation.count()) {
    await evidence.locator("summary").click();
    await citation.click();
    returned = await page.locator(".wb-active-mark:visible").first().waitFor({timeout:5000}).then(()=>true,()=>false);
  }
  console.log(JSON.stringify({...result, completed:reached, ...(!paperTest && {correctMedian:/\b21\b/.test(content)}), correctMechanism:/attention/i.test(content), citationReturnedToSelection:returned}));
  if (!reached || result.status !== 200 || !/attention/i.test(content) ||
      (paperTest ? !returned : !/\b21\b/.test(content))) process.exitCode = 1;
} finally {
  await app?.close();
  const target = await realpath(scratch);
  if (path.dirname(target)===temp && path.basename(target).startsWith("drawbridge-live-"))
    await rm(target,{recursive:true,force:true,maxRetries:3});
}
