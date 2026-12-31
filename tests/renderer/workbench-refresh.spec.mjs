import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { panelGroup, replaceMarkdown, test } from "./fixture.mjs";

test.describe.configure({ timeout: 150_000 });

test("refreshes preserve edits and reject obsolete reads, writes and answers", async ({ page }) => {
  const close = panel => panelGroup(panel).getByRole("button", { name: "Close", exact: true });
  const control = name => page.getByRole("button", { name, exact: true });
  const topic = letter => page.getByRole("complementary", { name: "Explorer" }).getByRole("button", { name: "Topic " + letter, exact: true });
  const mount = (name, pending, withReaders = false) => page.evaluate(args => window.refreshFixture.mount(...args), [name, pending, withReaders]);
  const waitSnapshot = (forest, count) => page.waitForFunction(([forest, count]) => window.refreshFixture.forests[forest].snapshotCount >= count, [forest, count]);
  const waitProgress = (forest, count) => page.waitForFunction(([forest, count]) => window.refreshFixture.forests[forest].progressCount >= count, [forest, count]);
  const progress = (forest, read, option) => page.evaluate(([forest, read, option]) => window.refreshFixture.forests[forest].progress(read, option), [forest, read, option]);
  const snapshot = (forest, read, option) => page.evaluate(([forest, read, option]) => window.refreshFixture.forests[forest].snapshot(read, option), [forest, read, option]);
  const waitTranscript = (forest, count) => page.waitForFunction(([forest, count]) => window.refreshFixture.forests[forest].transcriptTopics.length >= count, [forest, count]);
  const transcript = (forest, read, text) => page.evaluate(([forest, read, text]) => window.refreshFixture.forests[forest].transcript(read, text), [forest, read, text]);
  const counts = forest => page.evaluate(forest => {
    const { snapshotCount, transcriptTopics } = window.refreshFixture.forests[forest];
    return { snapshotCount, transcriptTopics };
  }, forest);

  await mount("Before mutation", true);
  await waitProgress(0, 1);
  await page.getByRole("heading", { name: "Before mutation" }).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Add folder" }).click();
  await page.getByLabel("Folder name").fill("Mutation folder");
  await control("Add folder").click();
  await page.waitForFunction(() => window.refreshFixture.forests[0].folders.includes("Mutation folder"));
  assert.equal((await counts(0)).snapshotCount, 0);
  await progress(0, 0);
  await waitSnapshot(0, 1);
  await snapshot(0, 0);
  await page.getByText("Mutation folder", { exact: true }).waitFor();

  await mount("Reopened Conversation", false);
  await topic("A").click();
  await waitTranscript(1, 1);
  const panel = page.getByRole("tabpanel", { name: "Topic A", exact: true });
  await panelGroup(panel).getByRole("button", { name: "Close", exact: true }).click();
  await topic("A").click();
  await waitTranscript(1, 2);
  await transcript(1, 1, "Replacement transcript");
  await page.getByText("Replacement transcript", { exact: true }).waitFor();
  await transcript(1, 0, "Obsolete transcript");
  assert.equal(await page.getByText("Obsolete transcript", { exact: true }).count(), 0);

  const answer = panel.locator("[data-passage-message]").getByText("Replacement transcript", { exact: true });
  const originalAnswer = await answer.elementHandle();
  const composer = panel.getByRole("textbox", { name: "Question", exact: true });
  await composer.fill("Keep this draft");
  await page.evaluate(() => {
    window.drawbridgePanels.confirmDiscard = async (_name, forms, questions) => {
      window.discardedDrafts = { forms, questions };
      return false;
    };
  });
  await close(panel).click();
  await page.waitForFunction(() => !!window.discardedDrafts);
  assert.deepEqual(await page.evaluate(() => window.discardedDrafts), { forms: 0, questions: 1 });
  assert.equal(await composer.inputValue(), "Keep this draft");
  assert.equal(await page.evaluate(() => window.refreshFixture.forests.at(-1).mounted.dirtyQuestions()), 1);
  await page.evaluate(() => { window.drawbridgePanels.confirmDiscard = async () => true; });
  await panel.getByRole("button", { name: "Add Files", exact: true }).click();
  const picker = page.getByRole("dialog", { name: "Add Files", exact: true });
  await page.waitForFunction(() => window.refreshFixture.fileLists === 1);
  await page.evaluate(() => window.refreshFixture.listFile(0));
  await picker.getByRole("checkbox", { name: /Fixture attachment.pdf/ }).check();
  await picker.getByRole("button", { name: "Apply selection", exact: true }).click();
  await panel.getByText("Fixture attachment.pdf", { exact: true }).waitFor();
  await panel.getByRole("button", { name: "Remove Fixture attachment.pdf", exact: true }).click();
  assert.equal(await composer.inputValue(), "Keep this draft");
  assert.ok(await answer.evaluate((node, original) => node === original, originalAnswer));
  assert.deepEqual((await counts(1)).transcriptTopics, ["A", "A"]);
  await originalAnswer.dispose();
  await panel.getByRole("button", { name: "Add Files", exact: true }).click();
  await page.waitForFunction(() => window.refreshFixture.fileLists === 2);

  await mount("Pending Attempt", true);
  await page.evaluate(() => window.refreshFixture.listFile(1));
  assert.equal(await picker.count(), 0);
  assert.equal(await page.getByText("Fixture attachment.pdf", { exact: true }).count(), 0);
  await topic("A").click();
  await topic("B").click();
  await waitTranscript(2, 2);
  await waitProgress(2, 1);
  await progress(2, 0);
  await waitProgress(2, 2);
  assert.equal((await counts(2)).snapshotCount, 0);
  await progress(2, 1, "fail");
  await page.getByRole("region", { name: "Notifications", exact: true }).getByRole("status").waitFor();
  await page.getByText("Could not refresh conversations.", { exact: true }).waitFor();
  await control("Dismiss notification").press("Enter");
  await waitProgress(2, 3);
  await progress(2, 2, "complete");
  await waitSnapshot(2, 1);
  await snapshot(2, 0);
  await page.getByText("Published during Attempt", { exact: true }).waitFor();
  await page.getByText("Answer ready in Topic A.", { exact: true }).waitFor();
  await control("Dismiss notification").press("Enter");
  await page.getByText("Could not refresh conversations.", { exact: true }).waitFor({ state: "hidden" });
  assert.equal(await topic("A").getAttribute("data-unread"), "");
  await waitTranscript(2, 3);
  assert.deepEqual((await counts(2)).transcriptTopics, ["A", "B", "A"]);
  await page.evaluate(() => window.refreshFixture.forests[2].failTranscript(2));
  await topic("A").click();
  assert.equal(await topic("A").getAttribute("data-unread"), null);
  await page.getByText("Temporary transcript failure", { exact: true }).waitFor();
  await waitProgress(2, 4);
  await progress(2, 3);
  await waitTranscript(2, 4);
  await transcript(2, 3, "Completed answer A");
  await page.getByText("Completed answer A", { exact: true }).waitFor();
  await page.getByText("Temporary transcript failure", { exact: true }).waitFor({ state: "hidden" });
  await transcript(2, 0, "Obsolete Attempt");
  assert.equal(await page.getByText("Obsolete Attempt", { exact: true }).count(), 0);

  await mount("Leaving Forest", true);
  await waitProgress(3, 1);
  await progress(3, 0, "wrong-session");
  await page.getByText("Could not refresh conversations.", { exact: true }).waitFor();
  await control("Dismiss notification").press("Enter");
  assert.equal(await page.getByText("Other Forest folder", { exact: true }).count(), 0);
  await waitProgress(3, 2);
  await mount("Replacement Forest", false);
  const previousText = await page.evaluate(() => window.refreshFixture.forests[3].detachedText);
  await progress(3, 1, "complete");
  await page.getByRole("heading", { name: "Replacement Forest" }).waitFor();
  await page.waitForTimeout(900);
  assert.equal(await page.evaluate(() => window.refreshFixture.forests[3].detachedText), previousText);
  assert.equal((await counts(3)).snapshotCount, 0);

  const pdfBytes = (await readFile(new URL("../../packages/engine/data/fixtures/forests/windows/forest/papers/mixed-scan.pdf", import.meta.url))).toString("base64");
  await mount("Reader Forest", false, true);
  await page.waitForFunction(() => window.refreshFixture.forests.at(-1).pdfReads === 1);
  const pdf = page.getByRole("tabpanel", { name: "Reader.pdf", exact: true }).getByRole("region", { name: "Reader.pdf", exact: true });
  const originalPdf = await pdf.elementHandle();
  await close(pdf).click();
  await control("Reader.pdf").click();
  await page.waitForFunction(() => window.refreshFixture.forests.at(-1).pdfReads === 2);
  await page.evaluate(bytes => window.refreshFixture.forests.at(-1).pdf(1, bytes), pdfBytes);
  const pageNumber = pdf.getByRole("spinbutton", { name: "Page number" });
  await pdf.getByRole("button", { name: "Ask about this document", exact: true }).click({ trial: true });
  await control("Highlight · Page 2 region").click();
  await pdf.locator(".wb-active-mark").first().waitFor();
  assert.equal(await pageNumber.inputValue(), "2");
  await page.evaluate(bytes => window.refreshFixture.forests.at(-1).pdf(0, bytes), pdfBytes);
  assert.equal(await originalPdf.evaluate(panel => panel.querySelector("canvas") !== null), false);
  await close(pdf).click();
  await control("Reader.pdf").click();
  await page.waitForFunction(() => window.refreshFixture.forests.at(-1).pdfReads === 3);
  await page.evaluate(bytes => window.refreshFixture.forests.at(-1).pdf(2, bytes), pdfBytes);
  await pdf.getByRole("button", { name: "Ask about this document", exact: true }).click({ trial: true });
  assert.equal(await pageNumber.inputValue(), "2");

  await control("Preview.png").click();
  await page.waitForFunction(() => window.refreshFixture.forests.at(-1).imageReads === 1);
  const image = page.getByRole("tabpanel", { name: "Preview.png", exact: true }).getByRole("region", { name: "Preview.png", exact: true });
  const originalImage = await image.elementHandle();
  await close(image).click();
  await control("Preview.png").click();
  await page.waitForFunction(() => window.refreshFixture.forests.at(-1).imageReads === 2);
  await page.evaluate(() => window.refreshFixture.forests.at(-1).image(1, 100));
  const preview = image.locator("img");
  await preview.waitFor();
  await page.evaluate(() => window.refreshFixture.forests.at(-1).image(0, 25));
  await control("Highlight · Whole answer").click();
  await image.locator(".wb-image-selection").waitFor();
  assert.equal(await originalImage.evaluate(panel => panel.querySelector("img").naturalWidth), 0);
  assert.equal(await preview.evaluate(img => img.naturalWidth), 100);

  await control("Reader.md").click();
  await page.waitForFunction(() => window.refreshFixture.forests.at(-1).markdownReads === 1);
  const markdown = page.getByRole("tabpanel", { name: "Reader.md", exact: true });
  const editor = markdown.getByRole("textbox", { name: "Markdown editor", exact: true });
  const oldMarkdown = await markdown.locator(".wb-markdown-panel").elementHandle();
  await close(markdown).click();
  await control("Reader.md").click();
  await page.waitForFunction(() => window.refreshFixture.forests.at(-1).markdownReads === 2);
  await page.evaluate(() => window.refreshFixture.forests.at(-1).readMarkdown(1));
  await editor.getByText("Initial Markdown", { exact: true }).waitFor();
  await page.evaluate(() => window.refreshFixture.forests.at(-1).readMarkdown(0, "Obsolete Markdown"));
  assert.equal(await oldMarkdown.evaluate(panel => panel.querySelector(".cm-editor") !== null), false);
  assert.equal(await editor.getByText("Obsolete Markdown", { exact: true }).count(), 0);

  await replaceMarkdown(editor, "Pending Markdown write");
  await page.waitForFunction(() => window.refreshFixture.forests.at(-1).markdownWrites.length === 1);
  await page.getByRole("tab").filter({ hasText: "Reader.md" }).getByRole("status", { name: "Saving changes", exact: true }).waitFor();
  await control("Reader.md").getByRole("status", { name: "Saving changes", exact: true }).waitFor();
  await page.evaluate(() => window.refreshFixture.forests.at(-1).flush());
  await close(markdown).click();
  await control("Reader.md").click();
  assert.deepEqual(await page.evaluate(() => {
    const { flushStatus, markdownReads } = window.refreshFixture.forests.at(-1);
    return { flushStatus, markdownReads };
  }), { flushStatus: "pending", markdownReads: 2 });
  await page.evaluate(() => window.refreshFixture.forests.at(-1).writeMarkdown(0, "1"));
  await page.waitForFunction(() => window.refreshFixture.forests.at(-1).flushStatus === "saved");
  await markdown.waitFor({ state: "detached" });
  await control("Reader.md").click();
  await page.waitForFunction(() => window.refreshFixture.forests.at(-1).markdownReads === 3);
  await page.evaluate(() => window.refreshFixture.forests.at(-1).readMarkdown(2));
  await editor.getByText("Pending Markdown write", { exact: true }).waitFor();

  await replaceMarkdown(editor, "Unsaved Markdown draft");
  await page.waitForFunction(() => window.refreshFixture.forests.at(-1).markdownWrites.length === 2);
  await page.evaluate(() => window.refreshFixture.forests.at(-1).writeMarkdown(1));
  await page.getByText(/Unsaved Markdown.*fixture recovery write failed/).waitFor();
  await page.evaluate(() => window.refreshFixture.forests.at(-1).flush());
  await page.waitForFunction(() => window.refreshFixture.forests.at(-1).flushStatus === "failed");
  await close(markdown).click();
  await page.getByRole("dialog", { name: "Unsaved changes", exact: true }).getByRole("button", { name: "Cancel", exact: true }).click();
  await control("Reader.md").click();
  await editor.getByText("Unsaved Markdown draft", { exact: true }).waitFor();
  assert.equal(await page.evaluate(() => window.refreshFixture.forests.at(-1).markdownReads), 3);
  await replaceMarkdown(editor, "Retried Markdown draft");
  await page.waitForFunction(() => window.refreshFixture.forests.at(-1).markdownWrites.length === 3);
  assert.equal(await page.evaluate(() => window.refreshFixture.forests.at(-1).markdownWrites[2].expectedRevision), "sha256:" + "1".repeat(64));
  await page.evaluate(() => {
    const forest = window.refreshFixture.forests.at(-1);
    forest.writeMarkdown(2, "2");
    forest.flush();
  });
  await page.waitForFunction(() => window.refreshFixture.forests.at(-1).flushStatus === "saved");

  await markdown.getByRole("button", { name: "Split editor", exact: true }).click();
  const second = markdown.getByRole("textbox", { name: "Second Markdown editor", exact: true });
  await second.click();
  await page.evaluate(() => window.refreshFixture.forests.at(-1).changeMarkdownOnDisk("External revision", "3"));
  await page.getByRole("heading", { name: "Reader Forest", exact: true }).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Add folder" }).click();
  await page.getByLabel("Folder name").fill("Trigger refresh");
  await control("Add folder").click();
  await waitSnapshot(5, 1);
  await snapshot(5, 0);
  await page.waitForFunction(() => window.refreshFixture.forests.at(-1).markdownReads === 4);
  await page.evaluate(() => window.refreshFixture.forests.at(-1).readMarkdown(3));
  await editor.getByText("External revision", { exact: true }).waitFor();
  await second.getByText("External revision", { exact: true }).waitFor();
  for (const pane of [second, editor]) {
    await pane.click();
    for (const key of ["ControlOrMeta+z", "ControlOrMeta+Shift+z"]) {
      await pane.press(key);
      for (const view of [editor, second]) assert.equal(await view.innerText(), "External revision", key);
    }
    assert.equal(await page.evaluate(() => window.refreshFixture.forests.at(-1).markdownWrites.length), 3);
  }
  await replaceMarkdown(second, "Ordinary edit");
  await page.waitForFunction(() => window.refreshFixture.forests.at(-1).markdownWrites.length === 4);
  await page.evaluate(() => window.refreshFixture.forests.at(-1).writeMarkdown(3, "4"));
  await second.press("ControlOrMeta+z");
  await editor.getByText("External revision", { exact: true }).waitFor();
  await page.waitForFunction(() => window.refreshFixture.forests.at(-1).markdownWrites.length === 5);
  await page.evaluate(() => window.refreshFixture.forests.at(-1).writeMarkdown(4, "5"));

  await mount("Draft lifecycle", false);
  const draft = page.getByRole("tabpanel", { name: "New chat", exact: true });
  const draftQuestion = draft.getByRole("textbox", { name: "Question", exact: true });
  const send = draft.getByRole("button", { name: "Send question", exact: true });
  await control("New chat").click();
  await draftQuestion.fill("Original draft question");
  await send.click();
  await page.waitForFunction(() => window.refreshFixture.forests.at(-1).submissions === 1);
  await close(draft).click();
  await control("New chat").click();
  await draftQuestion.fill("Replacement draft question");
  await page.evaluate(() => window.refreshFixture.forests.at(-1).submit(0));
  await waitSnapshot(6, 1);
  await snapshot(6, 0);
  await control("Original draft question").waitFor();
  assert.equal(await draftQuestion.inputValue(), "Replacement draft question");
  await send.click();
  await page.waitForFunction(() => window.refreshFixture.forests.at(-1).submissions === 2);
  await page.evaluate(() => window.refreshFixture.forests.at(-1).submit(1));
  await waitSnapshot(6, 2);
  await draftQuestion.fill("My next draft");
  await snapshot(6, 1);
  await draft.waitFor({ state: "detached" });
  await page.getByRole("tabpanel", { name: "Replacement draft question", exact: true })
    .getByText("Answer to Replacement draft question", { exact: true }).waitFor();
  const promoted = page.getByRole("tabpanel", { name: "Replacement draft question", exact: true });
  assert.equal(await promoted.getByRole("textbox", { name: "Question" }).inputValue(), "My next draft");

  const anchoredDraft = page.getByRole("tabpanel", { name: "Anchored conversation", exact: true });
  const anchoredQuestion = anchoredDraft.getByRole("textbox", { name: "Question", exact: true });
  const sendAnchored = anchoredDraft.getByRole("button", { name: "Send question", exact: true });
  const mountAnchorDraft = () => page.evaluate(async () => {
    await window.refreshFixture.mountAnchorDraft();
    return window.refreshFixture.forests.length - 1;
  });
  const anchoredSubmissions = forest => page.evaluate(forest =>
    window.refreshFixture.forests[forest].anchoredSubmissions, forest);
  async function requestAnchorValidation(forest, question, index = 0) {
    await anchoredQuestion.fill(question);
    await sendAnchored.click();
    await page.waitForFunction(([forest, index]) =>
      window.refreshFixture.forests[forest].anchorPreviews > index, [forest, index]);
    return (stale = false) => page.evaluate(([forest, index, stale]) =>
      window.refreshFixture.forests[forest].releaseAnchorPreview(index, stale), [forest, index, stale]);
  }

  const closedForest = await mountAnchorDraft();
  const releaseClosedPreview = await requestAnchorValidation(closedForest, "Close during Anchor validation");
  await close(anchoredDraft).click();
  await control("New chat").click();
  await draftQuestion.fill("Keep this replacement draft");
  await releaseClosedPreview();
  assert.deepEqual(await anchoredSubmissions(closedForest), []);
  assert.equal(await draftQuestion.inputValue(), "Keep this replacement draft");

  const oldForest = await mountAnchorDraft();
  const releaseOldPreview = await requestAnchorValidation(oldForest, "Leave this Forest before validation finishes");
  const liveForest = await mountAnchorDraft();
  const liveQuestion = "Keep this question in the current Forest";
  const releaseLivePreview = await requestAnchorValidation(liveForest, liveQuestion);
  await releaseOldPreview();
  assert.deepEqual(await anchoredSubmissions(oldForest), []);
  await anchoredDraft.getByText(liveQuestion, { exact: true }).waitFor();

  await releaseLivePreview(true);
  await anchoredDraft.getByText(/Markdown document changed/i).waitFor();
  await sendAnchored.click({ trial: true });
  assert.equal(await anchoredQuestion.inputValue(), liveQuestion);
  assert.deepEqual(await anchoredSubmissions(liveForest), []);

  const releaseAcceptedPreview = await requestAnchorValidation(liveForest, liveQuestion, 1);
  await releaseAcceptedPreview();
  await page.waitForFunction(forest => window.refreshFixture.forests[forest].submissions === 1, liveForest);
  assert.deepEqual(await anchoredSubmissions(liveForest), [liveQuestion]);
  await page.evaluate(forest => window.refreshFixture.forests[forest].submit(0), liveForest);
  await waitSnapshot(liveForest, 1);
  await snapshot(liveForest, 0, "fail");
  await anchoredDraft.getByRole("button", { name: "Open sent Conversation" }).waitFor();
  assert.equal(await anchoredQuestion.inputValue(), "");
  await anchoredDraft.getByRole("button", { name: "Open sent Conversation" }).click();
  await waitSnapshot(liveForest, 2);
  await snapshot(liveForest, 1, "wrong-session");
  await anchoredDraft.getByText(/snapshot belongs to another Forest session/i).waitFor();
  assert.equal(await page.getByText("Other Forest folder", { exact: true }).count(), 0);
  await anchoredDraft.getByRole("button", { name: "Open sent Conversation" }).click();
  await waitSnapshot(liveForest, 3);
  await snapshot(liveForest, 2);
  await anchoredDraft.waitFor({ state: "detached" });
  await page.getByRole("tabpanel", { name: liveQuestion, exact: true })
    .getByText("Answer to " + liveQuestion, { exact: true }).waitFor();
  assert.deepEqual(await anchoredSubmissions(liveForest), [liveQuestion]);

  const explainForest = await page.evaluate(async () => {
    await window.refreshFixture.mount("Explain lifecycle", false, true);
    return window.refreshFixture.forests.length - 1;
  });
  async function openExplainSource(read) {
    await control("Reader.md").click();
    await page.waitForFunction(([forest, read]) =>
      window.refreshFixture.forests[forest].markdownReads > read, [explainForest, read]);
    await page.evaluate(([forest, read]) =>
      window.refreshFixture.forests[forest].readMarkdown(read), [explainForest, read]);
    await editor.getByText("Initial Markdown", { exact: true }).waitFor();
  }
  async function requestExplain(question, preview) {
    await editor.press("Control+End");
    await editor.press("Shift+F10");
    const menu = page.getByRole("menu", { name: "Markdown cursor" });
    await menu.getByRole("menuitem", { name: "Explain this", exact: true }).click();
    const prompt = page.getByRole("dialog", { name: "Markdown cursor", exact: true });
    const questionInput = prompt.getByRole("textbox", { name: "Markdown content or question", exact: true });
    await questionInput.fill(question);
    await questionInput.press("Enter");
    await page.waitForFunction(([forest, preview]) =>
      window.refreshFixture.forests[forest].anchorPreviews > preview, [explainForest, preview]);
    return () => page.evaluate(([forest, preview]) =>
      window.refreshFixture.forests[forest].releaseAnchorPreview(preview), [explainForest, preview]);
  }

  await openExplainSource(0);
  const releaseClosedExplain = await requestExplain("Close the source during preview", 0);
  await close(markdown).click();
  await openExplainSource(1);
  await releaseClosedExplain();
  assert.deepEqual(await anchoredSubmissions(explainForest), []);

  const explainedQuestion = "Keep the admitted Explain Turn";
  const releaseExplain = await requestExplain(explainedQuestion, 1);
  await releaseExplain();
  await page.waitForFunction(forest => window.refreshFixture.forests[forest].submissions === 1, explainForest);
  await page.evaluate(forest => window.refreshFixture.forests[forest].submit(0), explainForest);
  await waitSnapshot(explainForest, 1);
  await snapshot(explainForest, 0, "fail");
  const reopenExplain = page.getByRole("dialog", { name: "Markdown cursor" })
    .getByRole("button", { name: "Open sent Conversation" });
  await reopenExplain.click();
  await waitSnapshot(explainForest, 2);
  await close(markdown).click();
  await openExplainSource(2);
  await snapshot(explainForest, 1);
  assert.deepEqual(await anchoredSubmissions(explainForest), [explainedQuestion]);
  await control(explainedQuestion).waitFor();
  const explainedConversation = page.getByRole("tabpanel", { name: explainedQuestion, exact: true });
  assert.equal(await markdown.isVisible(), true);
  assert.equal(await explainedConversation.count(), 0);
  await control(explainedQuestion).click();
  await explainedConversation.getByText("Answer to " + explainedQuestion, { exact: true }).waitFor();

  await mount("Admission rejected", false);
  await control("New chat").click();
  await draftQuestion.fill("Restore this question");
  await send.click();
  await page.waitForFunction(() => window.refreshFixture.forests.at(-1).submissions === 1);
  await page.evaluate(() => window.refreshFixture.forests.at(-1).rejectSubmission(0));
  await draft.getByText("Question was not admitted", { exact: true }).waitFor();
  assert.equal(await draftQuestion.inputValue(), "Restore this question");
  assert.equal(await draft.getByRole("button", { name: "Open sent Conversation" }).count(), 0);

  await send.click();
  await page.waitForFunction(() => window.refreshFixture.forests.at(-1).submissions === 2);
  await draftQuestion.fill("A newer unsent question");
  await page.evaluate(() => window.refreshFixture.forests.at(-1).rejectSubmission(1));
  const recovered = page.getByRole("tab", { name: "Recovered question", exact: true });
  await recovered.waitFor();
  assert.equal(await draftQuestion.inputValue(), "A newer unsent question");
  await recovered.click();
  const recoveredQuestion = page.getByRole("tabpanel", { name: "Recovered question", exact: true })
    .getByRole("textbox", { name: "Question", exact: true });
  assert.equal(await recoveredQuestion.inputValue(), "Restore this question");

  await mount("Streaming progress", true);
  const streaming = await page.evaluate(() => window.refreshFixture.forests.length - 1);
  await topic("A").click();
  await waitTranscript(streaming, 1);
  await transcript(streaming, 0, "Initial transcript");
  await waitProgress(streaming, 1);
  await progress(streaming, 0, "running");
  await waitTranscript(streaming, 2);
  await waitProgress(streaming, 2);
  await progress(streaming, 1, "title");
  await page.getByRole("tab", { name: "Updated title", exact: true }).waitFor();
  assert.deepEqual(await counts(streaming), { snapshotCount: 0, transcriptTopics: ["A", "A"] });
  await transcript(streaming, 1, "Streamed text");
  await page.getByText("Streamed text", { exact: true }).waitFor();

  await page.evaluate(() => window.refreshFixture.mountRegisteredConversation());
  await control("Topic A").click();
  const registered = page.getByRole("tabpanel", { name: "Topic A", exact: true });
  await registered.getByText("Registered Conversation panel", { exact: true }).waitFor();
  await page.waitForFunction(() => window.refreshFixture.registrations[0]?.documentRefreshes > 0);
  await close(registered).click();
  await registered.waitFor({ state: "detached" });
  await control("Topic A").click();
  await registered.getByText("Registered Conversation panel", { exact: true }).waitFor();
  const registrations = await page.evaluate(() => window.refreshFixture.registrations);
  assert.deepEqual(registrations.map(({ id }) => id), Array(2).fill("30000000-0000-4000-8000-000000000010"));
  assert.deepEqual(registrations.map(({ disposals }) => disposals), [1, 0]);
});
