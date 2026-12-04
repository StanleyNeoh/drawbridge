import assert from "node:assert/strict";
import { cp, mkdir, mkdtemp, readdir, readFile, realpath, rename as renamePath, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { _electron } from "playwright-core";
import { annotate, openPassage } from "./selected-passage.mjs";

// From desktop, run bun run build and then bun scripts/forest-node-smoke.mjs.
const desktop = path.resolve(import.meta.dirname, "..");
const executablePath = createRequire(import.meta.url)("electron");
if (process.versions.bun) {
  const run = Bun.spawn([executablePath, process.argv[1]], {
    cwd: desktop, env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" }, stdout: "inherit", stderr: "inherit",
  });
  process.exit(await run.exited);
}

const temp = await realpath(tmpdir());
const scratch = await mkdtemp(path.join(temp, "drawbridge-forest-nodes-"));
const forest = path.join(scratch, "forest");
const copied = path.join(scratch, "copied forest");
const { ELECTRON_RUN_AS_NODE, ...env } = process.env;
const selectText = "Keep this passage linked.";
const noteText = "A note saved as a Markdown document.";
const nestedText = "A second note attached to the first.";
const imageNoteText = "The upper-left chart area.";
const imageQuestion = "Describe the selected chart region";
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aY1sAAAAASUVORK5CYII=", "base64");
const button = (scope, name) => scope.getByRole("button", { name, exact: true });
let app;
try {
  await mkdir(path.join(forest, "figures"), { recursive: true });
  await mkdir(path.join(forest, "_hidden"), { recursive: true });
  await writeFile(path.join(forest, "Reading.md"), "# Research\n\n" + selectText + "\n");
  await writeFile(path.join(forest, "Redirect.md"), "Before\n\nA passage with a branch. Further details.\n\nAfter\n");
  await writeFile(path.join(forest, "Code.md"), "Inline `let value = 1;` code.\n\n```js\nconst limit = 2;\nconst total = value + limit;\n```\n");
  await cp(path.join(desktop, "fixtures", "windows", "forest", "papers", "two-columns.pdf"), path.join(forest, "Overlap.pdf"));
  await writeFile(path.join(forest, "figures", "Chart.png"), png);
  await writeFile(path.join(forest, "_hidden", "Hidden chart.png"), png);
  app = await _electron.launch({ executablePath, args: [desktop, "--drawbridge-hidden",
    "--user-data-dir=" + path.join(scratch, "profile")], env, timeout: 15000 });
  const page = await app.firstWindow();
  page.setDefaultTimeout(10000);
  await page.waitForURL("drawbridge://app/index.html", { waitUntil: "domcontentloaded" });
  const chartData = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 160;
    canvas.height = 120;
    const context = canvas.getContext("2d");
    context.fillStyle = "#0a6621";
    context.fillRect(0, 0, 160, 120);
    context.fillStyle = "#efd532";
    context.fillRect(20, 20, 70, 50);
    return canvas.toDataURL("image/png").split(",")[1];
  });
  await writeFile(path.join(forest, "figures", "Chart.png"), Buffer.from(chartData, "base64"));
  async function choose(directory, control) {
    await app.evaluate(({ BrowserWindow, dialog }, directory) => {
      BrowserWindow.getAllWindows()[0].setContentSize(1100, 700);
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [directory] });
    }, directory);
    await button(page, control).click();
    await page.getByRole("navigation", { name: "Research forest" }).getByRole("heading", { name: path.basename(directory) }).waitFor();
  }
  async function getForest() { return await page.evaluate(() => window.drawbridge.restoreForest()); }
  async function verifyImage(name) {
    const explorer = page.getByRole("navigation", { name: "Research forest" });
    await button(explorer, name).click();
    const pane = page.getByRole("tabpanel", { name, exact: true });
    const img = pane.getByRole("img", { name, exact: true });
    await img.waitFor();
    assert.equal(await img.evaluate(node => node.naturalWidth), 160);
    assert.match(await img.getAttribute("src"), /^blob:drawbridge:\/\/app/);
    return { pane, img };
  }

  await choose(forest, "Open forest");
  const navigation = page.getByRole("navigation", { name: "Research forest" });
  await button(navigation, "Code.md").click();
  const codePane = page.getByRole("tabpanel", { name: "Code.md", exact: true });
  await button(codePane, "Preview").click();
  for (const [selector, label] of [
    ["p code", "let value = 1;"],
    ["pre code", "const limit = 2;\nconst total = value + limit;"],
  ]) {
    await codePane.locator(selector).evaluate(code => {
      const range = document.createRange();
      range.selectNodeContents(code);
      getSelection().removeAllRanges();
      getSelection().addRange(range);
    });
    const question = "Explain the selected code: " + label.split("\n")[0];
    await annotate(page, "Explain this", question);
    await button(navigation, "Code.md").click();
    const link = codePane.locator(selector).getByRole("link");
    assert.equal(await link.textContent(), label);
    await link.click();
    await page.locator(".wb-sent-question").filter({ hasText: question }).waitFor();
    await button(navigation, "Code.md").click();
  }
  await button(navigation, "Redirect.md").click();
  const redirectPane = page.getByRole("tabpanel", { name: "Redirect.md", exact: true });
  await button(redirectPane, "Preview").click();
  await redirectPane.getByRole("article").getByText("A passage with a branch. Further details.", { exact: true }).evaluate(paragraph => {
    const range = document.createRange();
    range.setStart(paragraph.firstChild, 0);
    range.setEnd(paragraph.firstChild, "A passage with a branch.".length);
    getSelection().removeAllRanges();
    getSelection().addRange(range);
  });
  const redirectQuestion = "What does the linked passage say?";
  await annotate(page, "Explain this", redirectQuestion);
  const redirectSource = (await getForest()).forest.resources.find(resource => resource.relativePath === "Redirect.md");
  const redirectBranch = (await getForest()).chats.find(chat => chat.reference?.parent.id === redirectSource.resourceId);
  assert.match(redirectBranch.reference.anchor.redirectPath, /^\.meta\/redirects\//);
  await button(navigation, "Redirect.md").click();
  const anchorLink = redirectPane.getByRole("link", { name: "A passage with a branch.", exact: true });
  await anchorLink.click();
  await page.getByRole("tabpanel", { name: redirectBranch.title, exact: true }).locator(".wb-sent-question").filter({ hasText: redirectQuestion }).waitFor();
  const redirectPath = path.join(forest, redirectBranch.reference.anchor.redirectPath);
  const destinations = await readFile(redirectPath, "utf8");
  await writeFile(redirectPath, JSON.stringify([".meta/conversation/aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa.json"]));
  await button(navigation, "Redirect.md").click();
  await anchorLink.click();
  const unavailable = page.getByRole("dialog", { name: "Anchor destinations" });
  await unavailable.getByText(/Unavailable/).waitFor();
  await button(unavailable, "Close").click();
  await writeFile(redirectPath, destinations);

  async function selectAnchorPassage(partial) {
    await anchorLink.evaluate((link, partial) => {
      const range = document.createRange();
      range.setStart(link.firstChild, partial ? "A passage with a ".length : 0);
      range.setEnd(partial ? link.nextSibling : link.firstChild, partial ? " Further".length : link.textContent.length);
      getSelection().removeAllRanges();
      getSelection().addRange(range);
    }, partial);
  }
  const sharedNoteBody = "A second branch of the same Markdown passage.";
  await selectAnchorPassage(false);
  await annotate(page, "Add Markdown document", sharedNoteBody);
  const sharedNote = (await getForest()).notes.find(note => note.body === sharedNoteBody);
  assert.equal(sharedNote.anchor.redirectPath, redirectBranch.reference.anchor.redirectPath);
  const sharedDestinations = await readFile(redirectPath, "utf8");
  const missingPath = ".meta/conversation/aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa.json";
  await writeFile(redirectPath, JSON.stringify([...JSON.parse(sharedDestinations), missingPath]));

  const overlapBody = "A new branch of the enlarged selection.";
  const review = page.getByRole("dialog", { name: "Share Markdown Anchor" });
  async function reviewOverlap() {
    await selectAnchorPassage(true);
    const menu = await openPassage(page);
    await menu.getByRole("menuitem", { name: "Add Markdown document", exact: true }).click();
    const form = page.getByRole("dialog", { name: "Selected passage" });
    await form.getByRole("textbox").fill(overlapBody);
    await button(form, "Add Markdown document").click();
    await review.getByText("A passage with a branch. Further", { exact: true }).waitFor();
  }
  await reviewOverlap();
  await button(review, "Cancel").click();
  await anchorLink.waitFor();
  assert.equal((await getForest()).notes.some(note => note.body === overlapBody), false);
  assert.equal(JSON.parse(await readFile(redirectPath, "utf8")).length, 3);

  await reviewOverlap();
  await button(review, "Use shared span").click();
  await review.waitFor({ state: "hidden" });
  const enlargedLink = redirectPane.getByRole("link", { name: "A passage with a branch. Further", exact: true });
  await enlargedLink.press("Enter");
  const chooser = page.getByRole("dialog", { name: "Anchor destinations" });
  await chooser.getByText(missingPath + " · Unavailable", { exact: true }).waitFor();
  await button(chooser, redirectBranch.title + " · Conversation").waitFor();
  const sharedName = path.posix.basename(sharedNote.relativePath);
  await button(chooser, sharedName + " · Markdown Document").click();
  await page.getByRole("tabpanel", { name: sharedName, exact: true }).getByText(sharedNoteBody, { exact: true }).waitFor();
  assert.equal(JSON.parse(await readFile(redirectPath, "utf8")).length, 4);

  await button(navigation, "Redirect.md").click();
  await enlargedLink.press("Enter");
  await button(chooser, redirectBranch.title + " · Conversation").click();
  const editConversation = page.getByRole("tabpanel", { name: redirectBranch.title, exact: true });
  async function askInlineEdit(question) {
    const input = editConversation.getByRole("textbox", { name: "Question", exact: true });
    await input.fill(question);
    await button(editConversation, "Send question").click();
  }
  const editQuestion = 'Replace "A passage with a branch." with "A revised passage."';
  const originalText = await readFile(path.join(forest, "Redirect.md"), "utf8");
  await askInlineEdit(editQuestion);
  const inlineReview = editConversation.getByRole("region", { name: "Proposed Markdown edits" });
  await inlineReview.getByText("A revised passage.", { exact: true }).waitFor();
  assert.equal(await readFile(path.join(forest, "Redirect.md"), "utf8"), originalText);
  await button(inlineReview, "Discard edits").click();
  await editConversation.getByText("Markdown edits discarded.", { exact: true }).waitFor();
  assert.equal(await readFile(path.join(forest, "Redirect.md"), "utf8"), originalText);
  await askInlineEdit(editQuestion);
  await button(inlineReview, "Accept edits").click();
  await editConversation.getByText("Markdown edits accepted.", { exact: true }).waitFor();
  assert.equal(await readFile(path.join(forest, "Redirect.md"), "utf8"), originalText.replace("A passage with a branch.", "A revised passage."));
  await askInlineEdit("Summarize the revised document");
  await page.waitForFunction(async ({ sessionId, id }) => {
    const chat = await window.drawbridge.readChat(sessionId, id);
    const last = chat.turns.at(-1);
    return last.question.text === "Summarize the revised document" && last.attempt.status === "completed" &&
      last.attempt.requests[0].body.evidence[0].text === "Before\n\n<focus>A revised passage. Further</focus> details.\n\nAfter\n";
  }, { sessionId: (await getForest()).sessionId, id: redirectBranch.id });
  await verifyImage("Chart.png");
  const explorer = page.getByRole("navigation", { name: "Research forest" });
  assert.equal(await button(explorer, "Hidden chart.png").count(), 0);
  const original = (await getForest()).images.find(file => file.relativePath === "figures/Chart.png");
  assert.ok(original);
  await button(explorer, "Chart.png").click({ button: "right" });
  await page.getByRole("menuitem", { name: "Rename file", exact: true }).click();
  const rename = page.getByRole("dialog", { name: "Rename file", exact: true });
  await rename.getByLabel("File name").fill("Renamed.png");
  await button(rename, "Rename file").click();
  await verifyImage("Renamed.png");
  assert.equal((await getForest()).images.find(file => file.relativePath === "figures/Renamed.png")?.id, original.id);

  const { pane: imagePane, img } = await verifyImage("Renamed.png");
  await button(imagePane, "Select region").click();
  const bounds = await img.boundingBox();
  await page.mouse.move(bounds.x + bounds.width * 0.125, bounds.y + bounds.height / 6);
  await page.mouse.down();
  await page.mouse.move(bounds.x + bounds.width * 0.5625, bounds.y + bounds.height * 7 / 12);
  await page.mouse.up();
  await imagePane.getByText("Image region selected.", { exact: true }).waitFor();
  const selectionBox = imagePane.locator(".wb-image-selection:visible");
  await annotate(page, "Add Markdown document", imageNoteText, selectionBox);
  const imageNote = button(explorer, "Markdown document · " + imageNoteText);
  await imageNote.waitFor();
  const imageNoteData = (await getForest()).notes.find(entry => entry.body.trim() === imageNoteText);
  assert.equal(imageNoteData.anchor.kind, "image-region");
  assert.equal(imageNoteData.anchor.source.resourceId, original.id);
  assert.ok(Math.abs(imageNoteData.anchor.region.width - 0.4375) < 0.02);
  const savedCrop = await readFile(path.join(forest, ".meta", "image-store", imageNoteData.anchor.screenshotId + ".png"));
  assert.deepEqual([...savedCrop.subarray(0, 8)], [...png.subarray(0, 8)]);
  await button(imagePane, "Select region").click();
  await page.mouse.move(bounds.x + bounds.width / 3, bounds.y + bounds.height / 4);
  await page.mouse.down();
  await page.mouse.move(bounds.x + bounds.width * 0.85, bounds.y + bounds.height * 0.75);
  await page.mouse.up();
  await annotate(page, "Explain this", imageQuestion, selectionBox);
  await page.getByText(/mock model cannot interpret/i).first().waitFor();

  const conversation = (await getForest()).chats.find(chat => chat.reference?.parent.id === original.id);
  assert.ok(conversation?.reference?.anchor);
  assert.notDeepEqual(conversation.reference.anchor.region, imageNoteData.anchor.region);
  await button(explorer, "Renamed.png").click();
  await page.mouse.click(bounds.x + bounds.width * 0.45, bounds.y + bounds.height * 0.4);
  const overlap = page.getByRole("dialog", { name: "Anchor destinations" });
  const markdownBranch = overlap.getByRole("button", { name: /Markdown Document$/ });
  await markdownBranch.waitFor();
  await button(overlap, `${conversation.title} · Conversation`).waitFor();
  await markdownBranch.click();
  await page.getByRole("tabpanel", { name: path.basename(imageNoteData.relativePath), exact: true })
    .locator(".cm-content").getByText(imageNoteText, { exact: true }).waitFor();
  await button(explorer, "Renamed.png").click();
  await imagePane.getByRole("button", { name: /The upper-left chart area\./ }).click({ position: { x: 4, y: 4 } });
  await page.getByRole("tabpanel", { name: path.basename(imageNoteData.relativePath), exact: true })
    .locator(".cm-content").getByText(imageNoteText, { exact: true }).waitFor();
  assert.equal(await overlap.count(), 0);
  const conversationRow = button(explorer, conversation.title);
  await conversationRow.click({ button: "right" });
  const conversationMenu = page.getByRole("menu");
  await conversationMenu.getByRole("menuitem", { name: "Add Markdown document", exact: true }).waitFor();
  assert.equal(await conversationMenu.getByRole("menuitem", { name: "Change parent", exact: true }).count(), 0);
  await page.keyboard.press("Escape");

  const overlapChatNotes = ["First chat Anchor", "Second chat Anchor"];
  await conversationRow.click();
  const question = page.getByRole("tabpanel", { name: conversation.title, exact: true })
    .locator("[data-passage-message]").filter({ hasText: imageQuestion }).first();
  for (const [index, offsets] of [[0, 22], [13, 34]].entries()) {
    await question.evaluate((node, [from, to]) => {
      const text = document.createTreeWalker(node, NodeFilter.SHOW_TEXT).nextNode();
      const range = document.createRange();
      range.setStart(text, from);
      range.setEnd(text, to);
      getSelection().removeAllRanges();
      getSelection().addRange(range);
    }, offsets);
    await annotate(page, "Add Markdown document", overlapChatNotes[index]);
  }
  const point = await question.evaluate(node => {
    const text = document.createTreeWalker(node, NodeFilter.SHOW_TEXT).nextNode();
    const range = document.createRange();
    range.setStart(text, 16);
    range.setEnd(text, 17);
    const { left, top, width, height } = range.getBoundingClientRect();
    return { x: left + width / 2, y: top + height / 2 };
  });
  await page.mouse.click(point.x, point.y);
  for (const title of overlapChatNotes) await button(overlap, title + " · Markdown Document").waitFor();
  await button(overlap, "Close").click();

  const overlapPdfNotes = ["First PDF region", "Second PDF region"];
  await button(explorer, "Overlap.pdf").click();
  const pdfPane = page.getByRole("tabpanel", { name: "Overlap.pdf", exact: true });
  const pdfPage = pdfPane.locator("[data-pdf-page='1'] canvas");
  await pdfPage.waitFor();
  for (const [index, x] of [0.1, 0.25].entries()) {
    await button(pdfPane, "Select region").click();
    const rect = await pdfPage.boundingBox();
    await page.mouse.move(rect.x + rect.width * x, rect.y + rect.height * 0.1);
    await page.mouse.down();
    await page.mouse.move(rect.x + rect.width * (x + 0.35), rect.y + rect.height * 0.35);
    await page.mouse.up();
    await pdfPane.getByText("Image region selected.", { exact: true }).waitFor();
    await annotate(page, "Add Markdown document", overlapPdfNotes[index], pdfPane.locator(".wb-active-mark").first());
  }
  const pdfRect = await pdfPage.boundingBox();
  await page.mouse.click(pdfRect.x + pdfRect.width * 0.3, pdfRect.y + pdfRect.height * 0.2);
  for (const title of overlapPdfNotes) await button(overlap, title + " · Markdown Document").waitFor();
  await button(overlap, overlapPdfNotes[1] + " · Markdown Document").click();
  const pdfNote = (await getForest()).notes.find(note => note.body.trim() === overlapPdfNotes[1]);
  await page.getByRole("tabpanel", { name: path.basename(pdfNote.relativePath), exact: true }).waitFor();

  await button(explorer, "Renamed.png").click();
  await button(imagePane, "Ask about this image").click();
  const imageDraft = page.getByRole("tabpanel", { name: "Unanchored conversation", exact: true });
  const wholeQuestion = "Could you read the entire chart?";
  await imageDraft.getByRole("textbox", { name: "Question", exact: true }).fill(wholeQuestion);
  await button(imageDraft, "Send question").click();
  await page.getByRole("tabpanel", { name: wholeQuestion, exact: true })
    .getByText("The mock model cannot interpret the supplied image.", { exact: true }).waitFor();
  await button(explorer, wholeQuestion).waitFor();
  const wholeImageConversation = (await getForest()).chats.find(chat => chat.title === wholeQuestion);
  assert.deepEqual(wholeImageConversation?.reference?.parent, { kind: "image", id: original.id });
  assert.equal(wholeImageConversation.reference.anchor, undefined);

  const reading = (await getForest()).forest.resources.find(resource => resource.relativePath === "Reading.md");
  assert.ok(reading);
  await button(explorer, "Reading.md").click();
  const source = page.getByRole("tabpanel", { name: "Reading.md", exact: true });
  await button(source, "Preview").click();
  await source.locator(".md-preview p").filter({ hasText: selectText }).evaluate(paragraph => {
    const range = document.createRange();
    range.selectNodeContents(paragraph);
    getSelection().removeAllRanges();
    getSelection().addRange(range);
  });
  await annotate(page, "Add Markdown document", noteText);
  const note = button(explorer, "Markdown document · " + noteText);
  await note.waitFor();
  assert.equal(await note.count(), 1);
  assert.equal(await explorer.locator('[data-folder-path^="_"]').count(), 0);
  const data = (await getForest()).notes.find(entry => entry.body.trim() === noteText);
  assert.match(data.anchor.redirectPath, /^\.meta\/redirects\//);
  assert.match(data.relativePath, /^_Reading\.md_childrens\/.+\.md$/);
  assert.match(await readFile(path.join(forest, data.relativePath), "utf8"), /A note saved as a Markdown document\./);
  await note.click();
  const child = page.getByRole("tabpanel", { name: path.basename(data.relativePath), exact: true });
  await child.locator(".cm-content").getByText(noteText, { exact: true }).waitFor();
  await button(child, "Jump to anchor").click();
  await page.waitForFunction(expected => getSelection().toString() === expected, selectText);
  await note.click({ button: "right" });
  await page.getByRole("menuitem", { name: "Jump to anchor", exact: true }).click();
  await page.waitForFunction(expected => getSelection().toString() === expected, selectText);

  await note.click();
  await button(child, "Preview").click();
  await child.locator(".md-preview p").filter({ hasText: noteText }).evaluate(paragraph => {
    const range = document.createRange();
    range.selectNodeContents(paragraph);
    getSelection().removeAllRanges();
    getSelection().addRange(range);
  });
  await annotate(page, "Add Markdown document", nestedText);
  const noteGroup = note.locator("xpath=ancestor::div[contains(concat(' ', normalize-space(@class), ' '), ' wb-tree-node ')][1]");
  await button(noteGroup, "Markdown document · " + nestedText).waitFor();
  assert.equal(await button(explorer, "Markdown document · " + nestedText).count(), 1);
  const nested = (await getForest()).notes.find(entry => entry.body.trim() === nestedText);
  assert.equal(nested?.anchor.source.resourceId, data.id);

  async function chooseParent(destination) {
    await note.click({ button: "right" });
    await page.getByRole("menuitem", { name: "Change parent", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Change parent", exact: true });
    await dialog.getByLabel("Destination", { exact: true }).selectOption(destination);
    return dialog;
  }
  async function jumpFromNote() {
    await note.click();
    await button(child, "Jump to anchor").click();
  }
  const chooseText = await chooseParent(reading.resourceId);
  await button(chooseText, "Choose an Anchor").click();
  const readingPreview = source.locator(".md-preview p").filter({ hasText: selectText });
  await readingPreview.evaluate(paragraph => {
    const range = document.createRange();
    range.selectNodeContents(paragraph);
    getSelection().removeAllRanges();
    getSelection().addRange(range);
  });
  const passageMenu = await openPassage(page);
  await passageMenu.getByRole("menuitem", { name: "Use as destination Anchor", exact: true }).click();
  const textDialog = page.getByRole("dialog", { name: "Change parent", exact: true });
  await button(textDialog, "Preview destination").click();
  await textDialog.getByText("Anchor: " + selectText, { exact: true }).waitFor();
  await textDialog.getByRole("status").filter({ hasText: /Reading\.md/ }).waitFor();
  await button(textDialog, "Confirm change").click();
  await textDialog.waitFor({ state: "hidden" });
  await jumpFromNote();
  await page.waitForFunction(expected => getSelection().toString() === expected, selectText);

  const imageStore = path.join(forest, ".meta", "image-store");
  const capturesBefore = await readdir(imageStore);
  async function previewImageAnchor() {
    const chooseImage = await chooseParent(original.id);
    await button(chooseImage, "Choose an Anchor").click();
    await button(imagePane, "Select region").click();
    const rect = await img.boundingBox();
    await page.mouse.move(rect.x + rect.width / 4, rect.y + rect.height / 4);
    await page.mouse.down();
    await page.mouse.move(rect.x + rect.width / 2, rect.y + rect.height / 2);
    await page.mouse.up();
    const menu = await openPassage(page, selectionBox);
    await menu.getByRole("menuitem", { name: "Use as destination Anchor", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Change parent", exact: true });
    await dialog.getByRole("img", { name: "Selected region", exact: true }).waitFor();
    await button(dialog, "Preview destination").click();
    await dialog.getByRole("status").filter({ hasText: /Renamed\.png/ }).waitFor();
    return dialog;
  }
  const canceledRegion = await previewImageAnchor();
  await button(canceledRegion, "Cancel").click();
  assert.deepEqual(await readdir(imageStore), capturesBefore);
  assert.equal((await getForest()).notes.find(entry => entry.id === data.id)?.anchor?.text.quote, selectText);

  const attachedRegion = await previewImageAnchor();
  await button(attachedRegion, "Confirm change").click();
  await attachedRegion.waitFor({ state: "hidden" });
  const imageChildren = explorer.locator(`.wb-node-children[data-path="${original.id}"]`);
  await button(imageChildren, "Markdown document · " + noteText).waitFor();
  assert.equal((await readdir(imageStore)).length, capturesBefore.length + 1);
  await button(explorer, "Reading.md").click();
  await source.getByRole("link", { name: selectText, exact: true }).click();
  const formerDestination = page.getByRole("dialog", { name: "Anchor destinations" });
  await formerDestination.getByText(/Unavailable/).waitFor();
  await button(formerDestination, "Close").click();

  await cp(forest, copied, { recursive: true });
  await renamePath(path.join(copied, ".meta", "conversation"), path.join(copied, ".meta", "chat"));
  const hiddenImage = (await getForest()).images.find(file => file.relativePath === "_hidden/Hidden chart.png");
  await writeFile(path.join(copied, "Node links.md"),
    `[Open the Conversation](.meta/conversation/${conversation.id}.json)\n` +
    `[Open the Image](.meta/images/${hiddenImage.id}.json)\n`);
  await choose(copied, "Open forest");
  await verifyImage("Renamed.png");
  assert.equal((await getForest()).images.find(file => file.relativePath === "figures/Renamed.png")?.id, original.id);
  const copiedSession = await getForest();
  await button(explorer, "Redirect.md").click();
  const copiedRedirectPane = page.getByRole("tabpanel", { name: "Redirect.md", exact: true });
  const copiedLink = copiedRedirectPane.getByRole("link", { name: "A passage with a branch. Further", exact: true });
  if (!await copiedLink.count()) await button(copiedRedirectPane, "Preview").click();
  await copiedLink.press("Enter");
  await chooser.getByText(missingPath + " · Unavailable", { exact: true }).waitFor();
  await button(chooser, redirectBranch.title + " · Conversation").click();
  await page.getByRole("tabpanel", { name: redirectBranch.title, exact: true }).locator(".wb-sent-question").filter({ hasText: redirectQuestion }).waitFor();
  const copiedNote = copiedSession.notes.find(entry => entry.id === data.id);
  assert.deepEqual(copiedSession.forest.resources.find(resource => resource.resourceId === data.id)?.parent,
    { kind: "image", id: original.id });
  assert.equal(copiedNote?.anchor?.kind, "image-region");
  assert.deepEqual(copiedSession.chats.find(chat => chat.id === conversation.id)?.reference, conversation.reference);
  await jumpFromNote();
  await selectionBox.waitFor();
  const movedSelection = await selectionBox.boundingBox();
  assert.ok(Math.abs(movedSelection.width - bounds.width * copiedNote.anchor.region.width) < 3);
  await button(noteGroup, "Markdown document · " + nestedText).waitFor();
  await imageNote.click();
  const imageNotePane = page.getByRole("tabpanel", { name: path.basename(imageNoteData.relativePath), exact: true });
  await button(imageNotePane, "Jump to anchor").click();
  await selectionBox.waitFor();
  const restored = await selectionBox.boundingBox();
  assert.ok(Math.abs(restored.width - bounds.width * imageNoteData.anchor.region.width) < 3);

  await note.click();
  const noteJump = button(child.locator(".md-filebar"), "Jump to anchor");
  await noteJump.waitFor();
  await note.click({ button: "right" });
  await page.getByRole("menuitem", { name: "Change parent", exact: true }).click();
  const detachNote = page.getByRole("dialog", { name: "Change parent", exact: true });
  await detachNote.getByLabel("Destination", { exact: true }).selectOption("");
  await detachNote.getByLabel("Folder for detached document", { exact: true }).selectOption("figures");
  await button(detachNote, "Preview destination").click();
  const newPath = "figures/" + path.basename(data.relativePath);
  await detachNote.getByRole("status").filter({ hasText: newPath }).waitFor();
  await button(detachNote, "Confirm change").click();
  await detachNote.waitFor({ state: "hidden" });
  const detachedNote = (await getForest()).forest.resources.find(resource => resource.resourceId === data.id);
  assert.equal(detachedNote?.relativePath, newPath);
  assert.equal(detachedNote?.parent, undefined);
  assert.match(await readFile(path.join(copied, newPath), "utf8"), /A note saved as a Markdown document\./);
  assert.equal((await getForest()).notes.find(entry => entry.id === nested.id)?.anchor.source.resourceId, data.id);
  await noteJump.waitFor({ state: "hidden" });

  async function followMetadataLink(label) {
    await button(explorer, "Node links.md").click();
    const links = page.getByRole("tabpanel", { name: "Node links.md", exact: true });
    const line = links.locator(".cm-line").filter({ hasText: label });
    await line.click();
    await page.keyboard.press("Home");
    await page.keyboard.press("Alt+Enter");
  }
  await followMetadataLink("Open the Conversation");
  await page.getByText(imageQuestion, { exact: true }).last().waitFor();
  await followMetadataLink("Open the Image");
  await page.getByRole("tabpanel", { name: "Hidden chart.png", exact: true }).getByRole("img").waitFor();
  console.log("Forest nodes passed metadata navigation after Conversation migration, Explorer reparenting, text and region Anchors, preview cancellation, relocation, return jumps, and forest copy checks.");
} finally {
  await app?.close();
  const resolved = await realpath(scratch);
  if (path.dirname(resolved) === temp && path.basename(resolved).startsWith("drawbridge-forest-nodes-")) {
    await rm(resolved, { recursive: true, force: true, maxRetries: 8, retryDelay: 100 });
  }
}
