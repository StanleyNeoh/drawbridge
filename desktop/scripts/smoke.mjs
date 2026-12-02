import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { _electron } from "playwright-core";
import { annotate } from "./selected-passage.mjs";

const temp = realpathSync(tmpdir());
const profile = mkdtempSync(path.join(temp, "drawbridge-smoke-"));
const { ELECTRON_RUN_AS_NODE, ...env } = process.env;
const desktop = path.resolve(import.meta.dirname, "..");
const packaged = process.argv[2] ? realpathSync(process.argv[2]) : undefined;
let app;
const rendererErrors = [];

async function launch(...flags) {
  app = await _electron.launch({
    executablePath: packaged ?? process.execPath,
    args: [...(packaged ? [] : [desktop]), "--drawbridge-hidden", `--user-data-dir=${profile}`, ...flags],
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

try {
  const fallback = await launch("--force-device-scale-factor=1.5");
  await fallback.getByRole("heading", { name: "Your research workbench" }).waitFor();
  assert.equal(await fallback.getByRole("tab", { name: "Markdown tasks" }).count(), 0);
  await fallback.getByRole("button", { name: "Open example paper" }).click();
  await app.evaluate(({BrowserWindow}) => BrowserWindow.getAllWindows()[0].setContentSize(800,600));
  const phrase = fallback.locator(".wb-text-layer span").filter({hasText: "Keep the source passage in view."}).first();
  await phrase.waitFor();
  await fallback.waitForFunction(() => document.querySelector(".wb-reader-bar button") && [...document.querySelectorAll("button")].some(b => b.textContent === "Ask about source" && !b.disabled));
  await phrase.scrollIntoViewIfNeeded();
  const readerBar = fallback.locator(".wb-reader-bar:visible");
  const readerBarBefore = await readerBar.boundingBox();
  const bounds = await phrase.boundingBox();
  await fallback.mouse.move(bounds.x + 1, bounds.y + bounds.height / 2);
  await fallback.mouse.down();
  await fallback.mouse.move(bounds.x + bounds.width - 1, bounds.y + bounds.height / 2, { steps: 15 });
  await fallback.mouse.up();
  await fallback.locator(".wb-reader-mark.wb-active-mark:visible").first().waitFor();
  assert.deepEqual(await readerBar.boundingBox(), readerBarBefore);
  assert.equal(await fallback.getByRole("button",{name:"Add note", exact:true}).count(),0);
  await annotate(fallback,"Add note");
  assert.deepEqual(await readerBar.boundingBox(), readerBarBefore);
  await fallback.locator("button.wb-reader-mark").first().waitFor();
  assert.equal(await fallback.getByRole("button", {name: "Dock below"}).count(), 0);
  assert.equal(await fallback.evaluate(() => window.devicePixelRatio), 1.5);
  console.log("First launch: real example paper selected by mouse and highlighted");
  async function choose(page, folder) {
    await app.evaluate(({ dialog }, root) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [root] });
    }, folder);
    await page.getByRole("button", { name: "Open forest", exact: true }).click();
    await page.getByRole("heading", { name: path.basename(folder), exact: true }).waitFor();
  }
  const firstForest = path.join(profile, "Research A");
  const secondForest = path.join(profile, "Research B");
  const gardenText = "# Garden log\n\nThe **north bed** dried slowly after rainfall.\n\n## Conditions\n\nThe soil was wet.\n";
  const previewPassage = "north bed dried";
  const rawPassage = "north bed** dried";
  const passageQuestion = "Why did this bed dry slowly?";
  for (const folder of [firstForest, secondForest]) {
    mkdirSync(path.join(folder, "readings"), { recursive: true });
    writeFileSync(path.join(folder, "readings", "field-notes.md"), gardenText, "utf8");
  }
  await choose(fallback, firstForest);
  await fallback.getByRole("button", { name: "field-notes.md", exact: true }).click();
  await fallback.getByRole("button",{name:"Preview",exact:true}).click();
  const previewText = fallback.locator(".wb-markdown-panel:visible .md-preview p").filter({hasText:"north bed dried"});
  const selectPassage = () => previewText.evaluate(p => {
    const bold = p.querySelector("strong");
    const range = document.createRange();
    range.setStart(bold.firstChild,0); range.setEnd(bold.nextSibling," dried".length);
    getSelection().removeAllRanges(); getSelection().addRange(range);
  });
  const noteBody = "Compare the north bed after tomorrow's rain.";
  const noteLabel = "Note · " + noteBody;
  await selectPassage();
  await annotate(fallback,"Add note",noteBody);
  const noteRow = fallback.getByRole("button",{name:noteLabel,exact:true});
  await noteRow.waitFor();
  await fallback.getByRole("heading",{name:"Garden log",exact:true}).click();
  assert.equal(await fallback.evaluate(()=>getSelection().isCollapsed),true);
  async function checkHighlight(page) {
    await page.waitForFunction(expected => [...CSS.highlights.get("md-saved-passage") ?? []].some(range => range.toString() === expected), previewPassage);
    const markedWord = page.locator(".wb-markdown-panel:visible .md-preview strong").filter({hasText:"north bed"});
    await markedWord.hover();
    await page.getByRole("tooltip").filter({hasText:noteBody}).waitFor();
    await markedWord.click({button:"right"});
    await page.getByRole("menuitem",{name:"Delete passage",exact:true}).click();
    const confirm = page.getByRole("dialog",{name:"Confirm deletion"});
    await confirm.getByText(noteLabel,{exact:true}).waitFor();
    await confirm.getByRole("button",{name:"Cancel",exact:true}).click();
  }
  await checkHighlight(fallback);
  await noteRow.click();
  await fallback.getByRole("dialog",{name:"Edit note"}).getByRole("button",{name:"Go to passage"}).click();
  await fallback.waitForFunction(expected => getSelection().toString() === expected, previewPassage);
  await selectPassage();
  await annotate(fallback,"Explain this",passageQuestion);
  const fromPreview = fallback.getByRole("tabpanel",{name:passageQuestion,exact:true});
  await fromPreview.locator(".wb-chat-message:not(.wb-chat-question) [data-message-id]").first().waitFor();
  const recordFile = readdirSync(path.join(firstForest,".chats")).find(name=>name.endsWith(".json"));
  const record = JSON.parse(readFileSync(path.join(firstForest,".chats",recordFile),"utf8"));
  const stored = record.parent.anchor.text;
  assert.equal(stored.quote,rawPassage);
  assert.equal(stored.visibleQuote,previewPassage);
  assert.equal(stored.from,gardenText.indexOf(rawPassage));
  assert.equal(gardenText.slice(stored.from,stored.to),rawPassage);
  assert.equal(record.turns[0].question.text,passageQuestion);
  const sentPassage = "Selected passage:\n" + previewPassage;
  assert.equal(await fromPreview.locator(".wb-sent-passage").textContent(),sentPassage);
  await fromPreview.getByRole("button",{name:"Request body"}).click();
  const inspector = fallback.getByRole("dialog",{name:"Request body"});
  const payload = JSON.parse(await inspector.locator("pre").textContent());
  assert.equal(payload.messages.at(-1).text,passageQuestion + "\n\n" + sentPassage);
  assert.deepEqual(payload.evidence.map(item=>item.text),[previewPassage]);
  await inspector.getByRole("button",{name:"Close"}).click();
  await fromPreview.getByRole("button",{name:"readings/field-notes.md",exact:true}).click();
  await fallback.waitForFunction(expected => getSelection().toString() === expected, previewPassage);
  await fallback.getByRole("button",{name:"Preview",exact:true}).click();
  console.log("Markdown Preview: saved note, hover, context, note/chat return, visible prompt and provider evidence verified across bold/plain text.");
  await fallback.getByRole("button", { name: "Ask about source" }).click();
  const question = "What survives a folder move?";
  const renamed = "Forest portability";
  await fallback.getByRole("textbox", { name: "Question" }).fill(question);
  await fallback.getByRole("button", { name: "Send question" }).click();
  await fallback.locator(".wb-history [data-message-id]").filter({ hasText: /Mock response to/ }).first().waitFor();
  const nav = fallback.getByRole("navigation",{name:"Research forest"});
  const savedChat = nav.getByRole("button",{name:question,exact:true});
  for (const commit of [false,true]) {
    await savedChat.click({button:"right"});
    await fallback.getByRole("menuitem",{name:"Rename conversation"}).click();
    const rename = fallback.getByRole("dialog",{name:"Rename conversation"});
    await rename.getByLabel("Conversation label").fill(renamed);
    await rename.getByRole("button",{name:commit ? "Save" : "Cancel",exact:true}).click();
    await nav.getByRole("button",{name:commit ? renamed : question,exact:true}).waitFor();
  }
  await fallback.getByRole("tabpanel",{name:renamed,exact:true}).waitFor();
  await fallback.getByRole("button",{name:"Home",exact:true}).click();
  await fallback.getByRole("button",{name:"Research A",exact:true}).click();
  await fallback.getByRole("button", { name: "Appearance settings" }).click();
  await fallback.getByLabel("Color theme").selectOption("dark");
  await fallback.keyboard.press("Escape");
  await fallback.getByRole("button",{name:"Home",exact:true}).click();
  await choose(fallback, secondForest);
  assert.equal(await fallback.locator("html").getAttribute("data-theme"), "dark");
  assert.equal(await fallback.getByRole("button", { name: question }).count(), 0);
  await choose(fallback, firstForest);
  await app.close();
  app = undefined;
  const restoredForest = await launch();
  await restoredForest.locator('#resume-forest').click();
  await restoredForest.getByRole("heading", { name: "Research A", exact: true }).waitFor();
  await restoredForest.getByRole("navigation",{name:"Research forest"}).getByRole("button",{name:passageQuestion,exact:true}).click();
  await restoredForest.getByRole("tabpanel",{name:passageQuestion,exact:true}).getByRole("button",{name:"readings/field-notes.md",exact:true}).click();
  await restoredForest.waitForFunction(expected => getSelection().toString() === expected,rawPassage);
  await restoredForest.getByRole("button",{name:"Preview",exact:true}).click();
  await checkHighlight(restoredForest);
  await restoredForest.getByRole("button",{name:"Preview",exact:true}).click();
  await restoredForest.getByRole("button", { name: renamed, exact: true }).click();
  await restoredForest.locator(".wb-history [data-message-id]").filter({ hasText: /Mock response to/ }).first().waitFor();
  await restoredForest.locator(".wb-chat-panel:visible").getByRole("button", { name: "readings/field-notes.md" }).click();
  await restoredForest.getByRole("heading", { name: "readings/field-notes.md" }).waitFor();
  const markdown = restoredForest.locator(".wb-markdown-panel:visible");
  const editor = markdown.getByRole("textbox", { name: "Markdown editor", exact: true });
  await markdown.getByRole("button", { name: "Split editor" }).click();
  const peer = markdown.getByRole("textbox", { name: "Second Markdown editor" });
  const previewToggle = markdown.getByRole("button", { name: "Preview", exact: true });
  await previewToggle.click();
  assert.equal(await markdown.getByRole("button", { name: "Close second view" }).count(), 0);
  assert.equal(await markdown.getByRole("button", { name: "Suggest", exact: true }).count(), 0);
  assert.match(await markdown.getByRole("status").innerText(), /add a note or ask a question/i);
  assert.doesNotMatch(await markdown.getByRole("status").innerText(), /add a task|Ctrl\+Shift\+Enter/i);
  await previewToggle.click();
  await markdown.getByRole("button", { name: "Close second view" }).waitFor();
  await markdown.getByRole("button", { name: "Suggest", exact: true }).waitFor();
  await peer.waitFor();
  assert.match(await markdown.getByRole("status").innerText(), /Ctrl\+Shift\+Enter/i);
  await editor.press("Control+Home");
  await editor.press("Shift+End");
  await editor.press("Shift+F10");
  await restoredForest.getByRole("menuitem", { name: "Add task" }).click();
  const request = markdown.getByRole("textbox", { name: "Edit request" });
  await request.fill('Replace "Garden log" with "Garden observations" and replace "soil was wet" with "soil was damp".');
  await request.press("Control+Enter");
  assert.equal(await peer.getAttribute("aria-readonly"), "true");
  await editor.getByRole("button", { name: "Accept edit to Passage 1" }).click();
  await markdown.getByRole("status").getByText(/Accepted the edit/).waitFor();
  await editor.press("Control+z");
  await editor.getByRole("button", { name: "Accept edit to Passage 2" }).waitFor();
  await editor.getByRole("button", { name: "Discard edit to Passage 2" }).click();
  await editor.press("Control+End");
  await editor.press("Alt+/");
  await markdown.locator(".md-completion").waitFor();
  await editor.press("Escape");
  await editor.press("Alt+/");
  await markdown.locator(".md-completion").waitFor();
  await editor.press("Tab");
  const edited = path.join(firstForest, "readings", "field-notes.md");
  for (let tries = 0; tries < 40 && !readFileSync(edited, "utf8").includes("source evidence."); tries++)
    await new Promise(resolve => setTimeout(resolve, 100));
  assert.match(readFileSync(edited, "utf8"), /# Garden log[\s\S]*soil was wet[\s\S]*source evidence\./);
  assert.match(await peer.innerText(), /source evidence\./);
  console.log("Markdown file: disjoint edits, partial acceptance, undo, inline dismissal/acceptance and disk save passed");
  assert.equal(await restoredForest.locator("html").getAttribute("data-theme"), "dark");
  console.log("Forest: native chooser, persisted chat, cross-forest isolation, theme and restart passed");
  await app.close(); app = undefined;
  const layout = createHash("sha256").update(realpathSync.native(firstForest)).digest("hex") + ".layout.json";
  writeFileSync(path.join(profile, layout), "{", "utf8");
  const recovered = await launch();
  await recovered.locator('#resume-forest').click();
  await recovered.getByText(/Could not restore the saved layout/).waitFor();
  await recovered.getByRole("complementary", { name: "Explorer" }).waitFor();
  await recovered.getByRole("button", { name: renamed, exact: true }).click();
  await recovered.locator(".wb-history [data-message-id]").filter({ hasText: /Mock response to/ }).first().waitFor();
  assert.deepEqual(rendererErrors, []);
} finally {
  await app?.close();
  const target = realpathSync(profile);
  if (path.dirname(target) === temp && path.basename(target).startsWith("drawbridge-smoke-")) {
    rmSync(target, { recursive: true, force: true, maxRetries: 3 });
  }
}
