import assert from "node:assert/strict";
import { mkdir, mkdtemp, readdir, readFile, realpath, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { _electron } from "playwright-core";
import { annotate } from "./selected-passage.mjs";
import { checkDesktopPanelGeometry, closeDesktopPanel, detachDockedPanel, dockDesktopPanel, openDesktopPanel } from "./workbench-panels.mjs";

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
  await page.waitForURL("drawbridge://app/index.html", { waitUntil: "domcontentloaded" });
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
async function verifyCopiedJson(inspector, payload, keyboard = false) {
  // Exercise both copy and paste without replacing the user's system clipboard.
  await inspector.evaluate(node => {
    const doc = node.ownerDocument;
    const view = doc.defaultView;
    Object.defineProperty(view.navigator.clipboard, "writeText", { configurable: true, value: async text => {
      const clipboard = new view.DataTransfer();
      clipboard.setData("text/plain", text);
      const field = doc.createElement("textarea");
      field.addEventListener("paste", event => { field.value = event.clipboardData.getData("text/plain"); });
      field.dispatchEvent(new view.ClipboardEvent("paste", { clipboardData: clipboard }));
      node.dataset.pastedJson = field.value;
    } });
  });
  try {
    const copy = inspector.getByRole("button", { name: "Copy JSON source", exact: true });
    if (keyboard) await copy.press("Enter");
    else await copy.click();
    await inspector.getByText("Copied.", { exact: true }).waitFor();
    assert.deepEqual(JSON.parse(await inspector.getAttribute("data-pasted-json")), payload);
  } finally {
    await inspector.evaluate(node => {
      delete node.ownerDocument.defaultView.navigator.clipboard.writeText;
      delete node.dataset.pastedJson;
    });
  }
}
async function checkQuestionBubble(prompt, text) {
  const row = prompt.locator(".wb-question-row");
  const bubble = row.locator(".wb-sent-question");
  const menuButton = row.getByRole("button", { name: "Question options" });
  await menuButton.waitFor();
  await menuButton.scrollIntoViewIfNeeded();
  await prompt.evaluate(node => Promise.allSettled(node.getAnimations().map(animation => animation.finished)));
  const before = await bubble.boundingBox();
  const trigger = await menuButton.boundingBox();
  assert.ok(before.x + before.width <= trigger.x);
  assert.ok(Math.abs(before.y - trigger.y) <= 4);
  if (!text.includes("\n")) assert.ok(before.width < 290);
  assert.equal(await bubble.evaluate(node => {
    const style = getComputedStyle(node);
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 1;
    const context = canvas.getContext("2d");
    const luminance = color => {
      context.fillStyle = color;
      context.fillRect(0, 0, 1, 1);
      const channels = Array.from(context.getImageData(0, 0, 1, 1).data).slice(0, 3).map(value => value / 255)
        .map(value => value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4);
      return channels[0] * .2126 + channels[1] * .7152 + channels[2] * .0722;
    };
    const values = [luminance(style.color), luminance(style.backgroundColor)].sort((a, b) => b - a);
    return (values[0] + .05) / (values[1] + .05) >= 4.5 && node.scrollWidth <= node.clientWidth + 1;
  }), true);
  assert.equal(await bubble.evaluate(node => {
    const range = document.createRange();
    range.selectNodeContents(node);
    const selection = document.getSelection();
    selection.removeAllRanges(); selection.addRange(range);
    return selection.toString();
  }), text);
  await bubble.evaluate(() => document.getSelection().removeAllRanges());
  await menuButton.focus();
  await menuButton.press("Enter");
  await row.page().getByRole("menuitem", { name: "View raw request" }).waitFor();
  const menuFits = await row.page().getByRole("menu").evaluate(node => {
    const { left, right, top, bottom } = node.getBoundingClientRect();
    return left >= 0 && right <= innerWidth && top >= 0 && bottom <= innerHeight;
  });
  assert.equal(menuFits, true);
  const after = await bubble.boundingBox();
  for (const field of ["x", "y", "width", "height"]) assert.ok(Math.abs(after[field] - before[field]) < 1);
  await row.page().keyboard.press("Escape");
  await row.locator(".wb-raw-trigger:focus-visible").waitFor();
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
  await checkQuestionBubble(page.locator(".wb-history [data-role=user]").filter({ hasText: question }), question);
  await page.getByRole("button",{name:"Question options",exact:true}).click();
  const { page: inspectorPage, panel: initialInspector } = await openDesktopPanel(app,
    () => page.getByRole("menuitem",{name:"View raw request",exact:true}).click(), "Provider traffic");
  let mockInspector = initialInspector;
  await mockInspector.getByRole("region", { name: "Call details" }).getByText("Local mock",{exact:true}).waitFor();
  assert.equal(await mockInspector.getByRole("table", { name: "Provider traffic" }).getByRole("row").count(), 2);
  const exactCall = await mockInspector.locator("button[data-call-id][aria-pressed='true']").getAttribute("data-call-id");
  assert.equal((await page.evaluate(() => window.drawbridge.listModelCalls())).some(call => call.id === exactCall), true);
  const requestTree = mockInspector.getByRole("group", { name: "Payload JSON" });
  const messages = requestTree.locator("summary").filter({ hasText: '"messages":' });
  await messages.click();
  const firstMessage = messages.locator("xpath=..").locator(":scope > .wb-json-children > details > summary").first();
  await firstMessage.click();
  await requestTree.getByText(question).waitFor();
  await firstMessage.click();
  await requestTree.getByText(question).waitFor({ state: "hidden" });
  const expand = mockInspector.getByRole("button", { name: "Expand all", exact: true });
  await expand.hover();
  await inspectorPage.getByRole("tooltip").getByText("Expand all", { exact: true }).waitFor();
  await expand.press("Enter");
  await requestTree.getByText(question).waitFor();
  assert.equal(await requestTree.locator("details:not([open])").count(), 0);
  await mockInspector.getByRole("button", { name: "Collapse all", exact: true }).press("Space");
  await requestTree.getByText(question).waitFor({ state: "hidden" });
  assert.equal(await requestTree.locator("details[open]").count(), 0);
  await checkDesktopPanelGeometry(app, inspectorPage, mockInspector);
  await mockInspector.getByRole("button", { name: "Raw JSON", exact: true }).press("Enter");
  await mockInspector.locator("pre").waitFor();
  mockInspector = await dockDesktopPanel(app, page, inspectorPage, mockInspector, "Provider traffic");
  await mockInspector.getByRole("button", { name: "Structured JSON", exact: true }).waitFor();
  assert.equal(await mockInspector.getByRole("group", { name: "Payload JSON" }).count(), 0);
  const mockBody = JSON.parse(await mockInspector.locator("pre").textContent());
  await verifyCopiedJson(mockInspector, mockBody, true);
  await mockInspector.getByRole("button", { name: "Structured JSON", exact: true }).waitFor();
  ({ panel: mockInspector } = await detachDockedPanel(app, page, mockInspector, "Provider traffic"));
  await mockInspector.getByRole("button", { name: "Structured JSON", exact: true }).waitFor();
  assert.equal(await mockInspector.getByRole("group", { name: "Payload JSON" }).count(), 0);
  assert.equal(mockBody.messages.at(-1).text, question);
  await verifyCopiedJson(mockInspector, mockBody);
  await closeDesktopPanel(mockInspector);
  assert.equal(await claim.locator("ol li").count(),3);
  assert.equal(await claim.locator("strong").first().textContent(),"main claim");
  await checkComposer(page, true);
  await app.close();
  app = undefined;

  page = await launch();
  await page.locator('#resume-forest').click();
  await page.getByRole("navigation", { name: "Research forest" }).getByRole("button", { name: question, exact: true }).click();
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
  const chats = path.join(folder, ".meta", "conversation");
  const files = (await readdir(chats)).filter(name => name.endsWith(".json") && name !== "index.json");
  assert.equal(files.length, 1);
  const { turns } = JSON.parse(await readFile(path.join(chats, files[0]), "utf8"));
  assert.deepEqual(turns.map(turn => turn.question.text), [question, followUp]);
  console.log("Chat passed at 800×600: visible composer, keyboard submission, draft restored after a rejected send, reopened history and two fixture replies.");
  const richText = ["## Results", "", "Compare **first** and *second* readings.",
    "", "- red", "- blue", "", "```text", "x < y", "```", "", "Inline $x_i$ and display", "", "$$x^2=4$$"].join("\n");
  // Exercise the real adapter and UI with a deterministic local transport.
  await app.evaluate(({ shell }, text) => {
    shell.openExternal = async url => { globalThis.testOpenedUrl = url; };
    globalThis.fetch = async (_url, init) => {
      const body = JSON.parse(init.body);
      if (body.messages?.[0]?.content?.startsWith("Return a short descriptive title")) return new Response("", { status: 503 });
      globalThis.testRequestBody = body;
      if (!globalThis.testRequestBody.tools) throw new Error("Expected a web-enabled request");
      globalThis.testHostedBody = globalThis.testRequestBody;
      const content = text + "\n\n<drawbridge>\n" + JSON.stringify({ localCitations: [], toolCalls: [] }) + "\n</drawbridge>";
      return Response.json({ choices: [{ finish_reason: "stop", message: { content,
        annotations: [{ type: "url_citation", url_citation: { url: "https://docs.python.org/3/library/pathlib.html", start_index: 3, end_index: 10 } }],
      } }] });
    };
  }, richText);
  await page.getByRole("button", { name: "Settings" }).click();
  await page.getByRole("button", { name: "Chat model", exact: true }).click();
  await page.getByLabel("Provider", { exact: true }).selectOption("deepseek");
  await page.getByLabel("DeepSeek API key").fill("synthetic-formatting-fixture");
  await page.getByRole("button", { name: "Save model" }).click();
  await page.getByText("DeepSeek Flash is active.", { exact: true }).waitFor();
  await page.keyboard.press("Escape");
  input = await checkComposer(page, true);
  await input.fill("Compare");
  await input.press("Shift+Enter");
  await input.press("r");
  assert.equal(await input.inputValue(), "Compare\nr");
  const multiline = "Compare\n" + "ThisLongRunOfLettersWrapsInsideThePromptBubble".repeat(4);
  await input.fill(multiline);
  await input.press("Enter");
  const rich = page.locator(".wb-chat-panel:visible .md-preview").filter({has:page.getByRole("heading",{name:"Results"})}).last();
  await rich.locator("strong").waitFor();
  await rich.getByRole("button", { name: "Citation 1", exact: true }).click();
  const openedUrl = await app.evaluate(async () => {
    const deadline = Date.now() + 2000;
    while (!globalThis.testOpenedUrl && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 20));
    return globalThis.testOpenedUrl;
  });
  assert.equal(openedUrl, "https://docs.python.org/3/library/pathlib.html");
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(520, 600));
  await page.getByRole("button", { name: "Settings" }).click();
  await page.getByRole("button", { name: "Appearance", exact: true }).click();
  await page.getByLabel("Color theme").selectOption("dark");
  await page.keyboard.press("Escape");
  await checkQuestionBubble(page.locator(".wb-history [data-role=user]").last(), multiline);
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(800, 600));
  const bookmark = page.getByRole("tabpanel",{name:question,exact:true}).getByRole("button",{name:"Bookmark conversation"});
  await bookmark.click();
  await bookmark.and(page.locator('[aria-pressed="true"]')).waitFor();
  assert.equal(await rich.locator("li").count(),2);
  assert.equal((await rich.locator("pre code").textContent()).trimEnd(),"x < y");
  assert.equal(await rich.locator("math").count(),2);
  assert.equal(await rich.locator("math[display=block]").count(),1);

  const history = page.locator(".wb-history:visible");
  await history.evaluate(node => { node.scrollTop = 0; });
  const latest = page.getByRole("button", { name: "Scroll to bottom", exact: true });
  await latest.click();
  await latest.waitFor({ state: "hidden" });
  assert.ok(await history.evaluate(node => node.scrollTop > 0 && node.scrollHeight - node.scrollTop - node.clientHeight < 2));

  // Capture the copied data without replacing the reader's system clipboard.
  await page.evaluate(() => {
    navigator.clipboard.writeText = async text => { globalThis.copiedReply = text; };
  });
  const reply = page.getByRole("log", { name: "Conversation history" })
    .getByRole("group", { name: "Assistant", exact: true })
    .filter({ has: page.getByRole("heading", { name: "Results", exact: true }) });
  await rich.getByRole("heading", { name: "Results", exact: true }).hover();
  await reply.locator(".aui-assistant-action-bar-root").getByRole("button", { name: "Copy", exact: true }).click();
  await reply.locator('button[data-copied="true"]').waitFor();
  assert.equal(await page.evaluate(() => globalThis.copiedReply), richText);

  await rich.evaluate(node => {
    const range = document.createRange();
    range.setStart(document.createTreeWalker(node.querySelector("strong"), NodeFilter.SHOW_TEXT).nextNode(),0);
    range.setEnd(document.createTreeWalker(node.querySelector("em"), NodeFilter.SHOW_TEXT).nextNode(),6);
    getSelection().removeAllRanges(); getSelection().addRange(range);
  });
  const childQuestion = "Which reading comes first?";
  await annotate(page,"Explain this",childQuestion);
  await page.getByRole("tabpanel",{name:childQuestion,exact:true}).getByRole("heading",{name:"Results"}).waitFor();
  const branchPane = page.getByRole("tabpanel",{name:childQuestion,exact:true});
  await branchPane.getByRole("button",{name:"Question options",exact:true}).click();
  const { panel: inspector } = await openDesktopPanel(app,
    () => page.getByRole("menuitem",{name:"View raw request",exact:true}).click(), "Provider traffic");
  await inspector.getByRole("button", { name: "Raw JSON", exact: true }).click();
  const displayedBody = JSON.parse(await inspector.locator("pre").textContent());
  assert.deepEqual(displayedBody, await app.evaluate(()=>globalThis.testHostedBody));
  await verifyCopiedJson(inspector, displayedBody);
  const prompts = displayedBody.messages.filter(m=>m.role==="user").map(m=>m.content);
  assert.deepEqual(prompts.slice(0,-1).map(content => JSON.parse(content).text), [question,followUp,multiline]);
  assert.equal(prompts.at(-1), childQuestion);
  await closeDesktopPanel(inspector);
  assert.ok(displayedBody.messages.some(message => message.role === "assistant" && message.content.includes("<focus>first** and *second</focus>")));
  const branchReply = branchPane.getByRole("group", { name: "Assistant" }).last();
  await branchReply.getByRole("button", { name: "More", exact: true }).click();
  const { page: rawReplyPage, panel: rawReply } = await openDesktopPanel(app,
    () => page.getByRole("menuitem", { name: "View raw response", exact: true }).click(), "Provider traffic");
  await rawReply.getByRole("option", { name: "Response 1 · Web tool", exact: true }).waitFor({ state: "attached" });
  const responseTree = rawReply.getByRole("group", { name: "Payload JSON" });
  await responseTree.getByText(/choices.*:/).waitFor();
  await rawReply.getByRole("button", { name: "Raw JSON", exact: true }).click();
  const displayedReply = JSON.parse(await rawReply.locator("pre").textContent());
  assert.equal(displayedReply.choices[0].message.content.split("\n\n<drawbridge>")[0], richText);
  await verifyCopiedJson(rawReply, displayedReply);
  await checkDesktopPanelGeometry(app, rawReplyPage, rawReply);
  const dockedReply = await dockDesktopPanel(app, page, rawReplyPage, rawReply, "Provider traffic");
  assert.deepEqual(JSON.parse(await dockedReply.locator("pre").textContent()), displayedReply);
  const { panel: detachedReply } = await detachDockedPanel(app, page, dockedReply, "Provider traffic");
  assert.equal(await detachedReply.getByRole("group", { name: "Payload JSON" }).count(), 0);
  await closeDesktopPanel(detachedReply);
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
  await page.getByRole("tabpanel",{name:childQuestion,exact:true}).getByRole("button",{name:"Question options"}).click();
  const reopened = await openDesktopPanel(app,
    () => page.getByRole("menuitem",{name:"View raw request",exact:true}).click(), "Provider traffic");
  await reopened.panel.getByRole("button", { name: "Raw JSON", exact: true }).click();
  assert.deepEqual(JSON.parse(await reopened.panel.locator("pre").textContent()),displayedBody);
  const inspectorClosed = reopened.page.waitForEvent("close");
  await reopened.page.keyboard.press("Escape").catch(error => {
    if (!reopened.page.isClosed()) throw error;
  });
  await inspectorClosed;
  await page.getByRole("tabpanel",{name:childQuestion,exact:true}).getByRole("button",{name:"Jump to anchor",exact:true}).click();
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
  await app.evaluate(() => {
    globalThis.fetch = async () => new Response("Plain text from the model endpoint", { status: 503 });
  });
  input = await checkComposer(page, true);
  await input.fill("Check a plain response body");
  await input.press("Enter");
  const failedReply = page.getByRole("group", { name: "Assistant", exact: true }).filter({ hasText: "Failed (unavailable)" });
  await failedReply.getByRole("button", { name: "More", exact: true }).click();
  const { panel: plain } = await openDesktopPanel(app,
    () => page.getByRole("menuitem", { name: "View raw response", exact: true }).click(), "Provider traffic");
  await plain.getByText("Plain text from the model endpoint", { exact: true }).waitFor();
  assert.equal(await plain.getByRole("tree").count(), 0);
  await closeDesktopPanel(plain);
  await app.evaluate(() => {
    globalThis.fetch = async () => {
      await new Promise(resolve => { globalThis.finishBackgroundAnswer = resolve; });
      return Response.json({ choices: [{ finish_reason: "stop", message: {
        content: 'Background answer.\n\n<drawbridge>\n{"localCitations":[],"toolCalls":[]}\n</drawbridge>',
      } }] });
    };
  });
  input = await checkComposer(page, true);
  await input.fill("Complete this in the background.");
  await input.press("Enter");
  await page.getByRole("button", { name: "New chat", exact: true }).click();
  await page.getByRole("tabpanel", { name: "New chat", exact: true }).waitFor();
  await app.evaluate(async () => {
    const deadline = Date.now() + 5000;
    while (!globalThis.finishBackgroundAnswer && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 20));
    globalThis.finishBackgroundAnswer();
  });
  const notification = page.getByRole("region", { name: "Chat completion notification" });
  const dismiss = notification.getByRole("button", { name: "Dismiss notification" });
  await notification.getByText("Answer ready in " + renamedParent + ".", { exact: true }).waitFor();
  await dismiss.focus();
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Tab");
  await page.getByRole("tooltip").filter({ hasText: /^Dismiss notification$/ }).waitFor();
  await dismiss.press("Enter");
  await notification.waitFor({ state: "hidden" });
  console.log("Request and response JSON trees, exact source text, and a plain response passed.");
  console.log("Formatted Flash fixture, inline and display math, copy reply, jump to latest, Shift+Enter, restored cross-format branch, hover, click-away, keyboard deletion and surviving parent passed.");
} finally {
  await app?.close();
  const target = await realpath(scratch);
  if (path.dirname(target) === temp && path.basename(target).startsWith("drawbridge-chat-"))
    await rm(target, { recursive: true, force: true, maxRetries: 3 });
}
