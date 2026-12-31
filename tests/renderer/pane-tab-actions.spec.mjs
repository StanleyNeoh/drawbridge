import assert from "node:assert/strict";
import { panelGroup, replaceMarkdown, test } from "./fixture.mjs";
import { dock } from "../panels.ts";

test.describe.configure({ timeout: 150_000 });
test.use({ panelControls: true });

test("tab actions preserve drafts and references in docked and detached panels", async ({ page, context }) => {
  const explorer = page.getByRole("complementary", { name: "Explorer" });
  await page.evaluate(() => window.refreshFixture.mount("Conversation tooltip", false));
  await explorer.getByRole("button", { name: "Topic A", exact: true }).click();
  await page.waitForFunction(() => window.refreshFixture.forests.at(-1).transcriptTopics.length === 1);
  await page.evaluate(() => window.refreshFixture.forests.at(-1).transcript(0, "A paragraph in the Conversation.\n\n".repeat(80)));
  const topicTab = owner => owner.getByRole("tab", { name: "Topic A", exact: true });
  async function checkTooltip(owner) {
    const history = owner.locator(".wb-history");
    await history.getByText("A paragraph in the Conversation.", { exact: true }).first().waitFor();
    // A detached viewport is adopted by its new window before layout and
    // the initial scroll-to-latest have finished.
    await owner.waitForFunction(() => {
      const history = document.querySelector(".wb-history");
      if (!history?.clientHeight || history.scrollHeight <= history.clientHeight) return false;
      history.scrollTop = 0;
      return document.querySelector('button[aria-label="Scroll to bottom"]')?.disabled === false;
    });
    const button = owner.getByRole("button", { name: "Scroll to bottom", exact: true });
    const tooltip = owner.getByRole("tooltip", { name: "Scroll to bottom", exact: true });
    await button.hover();
    await tooltip.waitFor();
    await owner.mouse.move(1, 1);
    await tooltip.waitFor({ state: "hidden" });
    const composer = owner.getByRole("textbox", { name: "Question", exact: true });
    await composer.evaluate(node => node.focus({ preventScroll: true }));
    await history.evaluate(node => { node.scrollTop = 0; });
    await owner.waitForFunction(() => {
      const button = document.querySelector('button[aria-label="Scroll to bottom"]');
      return button && !button.disabled;
    });
    await composer.press("Shift+Tab");
    assert.equal(await owner.evaluate(() => document.activeElement?.getAttribute("aria-label")), "Scroll to bottom");
    await tooltip.waitFor();
    await button.press("Escape");
    await tooltip.waitFor({ state: "hidden" });
  }
  await checkTooltip(page);
  const detachedConversation = context.waitForEvent("page");
  await panelGroup(topicTab(page)).getByRole("button", { name: "Detach panel" }).click();
  const conversationWindow = await detachedConversation;
  await checkTooltip(conversationWindow);
  assert.equal(await page.getByRole("tooltip", { name: "Scroll to bottom", exact: true }).count(), 0);
  await dock(conversationWindow);
  await checkTooltip(page);

  await page.evaluate(() => window.refreshFixture.mount("Pane actions", false, true));
  await explorer.getByRole("button", { name: "Reader.md", exact: true }).click();
  await page.waitForFunction(() => window.refreshFixture.forests.at(-1).markdownReads === 1);
  await page.evaluate(() => window.refreshFixture.forests.at(-1).readMarkdown(0));
  const tab = page.getByRole("tab", { name: "Reader.md", exact: true });
  await tab.click({ button: "right" });
  await page.getByRole("menuitem", { name: "Close Tab", exact: true }).click();
  await tab.waitFor({ state: "detached" });
  await explorer.getByRole("button", { name: "Reader.md", exact: true }).click();
  await page.waitForFunction(() => window.refreshFixture.forests.at(-1).markdownReads === 2);
  await page.evaluate(() => window.refreshFixture.forests.at(-1).readMarkdown(1));
  await page.getByRole("textbox", { name: "Markdown editor", exact: true }).getByText("Initial Markdown", { exact: true }).waitFor();

  for (const detached of [false, true]) {
    await page.evaluate(() => window.refreshFixture.mount("Scoped tab actions", false, true));
    const open = name => explorer.getByRole("button", { name, exact: true }).click();
    await open("Topic A");
    await open("Reader.md");
    await open("Reader.pdf");
    await open("Preview.png");
    let owner = page;
    if (detached) {
      const popup = context.waitForEvent("page", { timeout: 15000 });
      await panelGroup(page.getByRole("tabpanel", { name: "Preview.png", exact: true }))
        .getByRole("button", { name: "Detach panel", exact: true }).click({ force: true });
      owner = await popup;
    }
    const tabFor = name => owner.getByRole("tab", { name, exact: true });
    const action = async (name, command, keyboard = false) => {
      const tab = tabFor(name);
      if (keyboard) { await tab.focus(); await tab.press("Shift+F10"); }
      else await tab.click({ button: "right" });
      const menu = owner.getByRole("menu", { name: "Tab actions", exact: true });
      assert.deepEqual(await menu.getByRole("menuitem").allTextContents(),
        ["Close Tab", "Close All Tabs", "Close Tabs to the Right", "Close Other Tabs"]);
      await menu.getByRole("menuitem", { name: command, exact: true }).press("Enter").catch(error => {
        if (!/Target page, context or browser has been closed/.test(error.message) || !owner.isClosed()) throw error;
      });
    };
    await tabFor("Reader.md").focus();
    await tabFor("Reader.md").press("Shift+F10");
    await owner.getByRole("menu", { name: "Tab actions", exact: true }).press("Escape");
    assert.equal(await tabFor("Reader.md").evaluate(tab => tab.ownerDocument.activeElement === tab), true);
    await action("Reader.pdf", "Close Tab");
    await tabFor("Reader.pdf").waitFor({ state: "detached" });
    await tabFor("Reader.md").waitFor();
    await tabFor("Preview.png").waitFor();
    // Right-click targets an inactive tab as well as the active tab.
    await tabFor("Preview.png").click();
    await action("Reader.md", "Close Tabs to the Right", true);
    await tabFor("Preview.png").waitFor({ state: "detached" });
    assert.equal(await tabFor("Reader.md").getAttribute("aria-selected"), "true");
    // The closing popover releases focus in its toggle event, after the tab disappears.
    await owner.waitForFunction(() => document.activeElement?.closest('[role="menu"]') === null);
    if (detached) {
      // Dock before reopening siblings so the Explorer uses its usual pane.
      await dock(owner);
      owner = page;
    }
    await open("Reader.pdf");
    await open("Preview.png");
    if (detached) {
      const popup = context.waitForEvent("page", { timeout: 15000 });
      await panelGroup(tabFor("Reader.pdf")).getByRole("button", { name: "Detach panel", exact: true }).click({ force: true });
      owner = await popup;
    }
    await action("Reader.pdf", "Close Other Tabs", true);
    await tabFor("Reader.md").waitFor({ state: "detached" });
    await tabFor("Preview.png").waitFor({ state: "detached" });
    await tabFor("Reader.pdf").waitFor();
    await page.getByRole("tab", { name: "Topic A", exact: true }).waitFor();
    await action("Reader.pdf", "Close All Tabs");
    if (!detached) await tabFor("Reader.pdf").waitFor({ state: "detached" });
    await page.getByRole("tab", { name: "Topic A", exact: true }).waitFor();
    await explorer.getByRole("button", { name: "Reader.md", exact: true }).waitFor();
    await explorer.getByRole("button", { name: "Reader.pdf", exact: true }).waitFor();
    await open("Preview.png");
    await page.waitForFunction(() => window.refreshFixture.forests.at(-1).imageReads === 3);
    await page.evaluate(() => window.refreshFixture.forests.at(-1).image(2, 100));
    await explorer.getByRole("button", { name: "Highlight · Whole answer", exact: true }).click();
    await page.getByRole("tabpanel", { name: "Preview.png", exact: true }).locator(".wb-image-selection").waitFor();
  }

  for (const detached of [false, true]) {
    await page.evaluate(() => window.refreshFixture.mount("Bulk safe close", false, true));
    const open = name => explorer.getByRole("button", { name, exact: true }).click();
    await open("Topic A");
    await open("Reader.md");
    await page.waitForFunction(() => window.refreshFixture.forests.at(-1).markdownReads === 1);
    await page.evaluate(() => window.refreshFixture.forests.at(-1).readMarkdown(0));
    await open("Reader.pdf");
    const initialEditor = page.getByRole("textbox", { name: "Markdown editor", exact: true });
    await page.getByRole("tab", { name: "Reader.md", exact: true }).click();
    await replaceMarkdown(initialEditor, "Protected bulk draft");
    const writes = n => page.waitForFunction(n => window.refreshFixture.forests.at(-1).markdownWrites.length === n, n);
    const complete = (index, digit) => page.evaluate(([index, digit]) => window.refreshFixture.forests.at(-1).writeMarkdown(index, digit), [index, digit]);
    await writes(1);
    await complete(0);
    await page.getByRole("tab", { name: "Reader.md", exact: true }).getByRole("status", { name: "Unsaved changes", exact: true }).waitFor();
    let owner = page;
    if (detached) {
      const popup = context.waitForEvent("page", { timeout: 15000 });
      await panelGroup(page.getByRole("tab", { name: "Reader.md", exact: true }))
        .getByRole("button", { name: "Detach panel", exact: true }).click({ force: true });
      owner = await popup;
    }
    const editor = owner.getByRole("textbox", { name: "Markdown editor", exact: true });
    const dialog = owner.getByRole("dialog", { name: "Unsaved changes", exact: true });
    const closeAll = async () => {
      await owner.getByRole("tab", { name: "Reader.pdf", exact: true }).click({ button: "right" });
      await owner.getByRole("menuitem", { name: "Close All Tabs", exact: true }).click();
    };
    await closeAll();
    await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
    await editor.getByText("Protected bulk draft", { exact: true }).waitFor();
    await owner.getByRole("tab", { name: "Reader.pdf", exact: true }).waitFor();
    await closeAll();
    await dialog.getByRole("button", { name: "Retry Save", exact: true }).click();
    await writes(2);
    await complete(1);
    await dialog.getByRole("button", { name: "Retry Save", exact: true }).waitFor();
    await owner.getByRole("tab", { name: "Reader.md", exact: true }).waitFor();
    await owner.getByRole("tab", { name: "Reader.pdf", exact: true }).waitFor();
    await dialog.getByRole("button", { name: "Retry Save", exact: true }).click();
    await writes(3);
    const closed = detached && owner.waitForEvent("close");
    await complete(2, "2");
    if (closed) await closed;
    else await owner.getByRole("tab", { name: "Reader.md", exact: true }).waitFor({ state: "detached" });
    await page.getByRole("tab", { name: "Topic A", exact: true }).waitFor();
    await open("Reader.md");
    await page.waitForFunction(() => window.refreshFixture.forests.at(-1).markdownReads === 2);
    await page.evaluate(() => window.refreshFixture.forests.at(-1).readMarkdown(1));
    await initialEditor.getByText("Protected bulk draft", { exact: true }).waitFor();
    // Explicit discard closes just the requested siblings, leaving the context tab.
    await replaceMarkdown(initialEditor, "Explicitly discarded bulk draft");
    await writes(4);
    await complete(3);
    await page.getByRole("tab", { name: "Reader.md", exact: true }).getByRole("status", { name: "Unsaved changes", exact: true }).waitFor();
    await open("Reader.pdf");
    if (detached) {
      const popup = context.waitForEvent("page", { timeout: 15000 });
      await panelGroup(page.getByRole("tab", { name: "Reader.md", exact: true }))
        .getByRole("button", { name: "Detach panel", exact: true }).click({ force: true });
      owner = await popup;
    }
    await owner.getByRole("tab", { name: "Reader.pdf", exact: true }).click({ button: "right" });
    await owner.getByRole("menuitem", { name: "Close Other Tabs", exact: true }).click();
    await owner.getByRole("dialog", { name: "Unsaved changes", exact: true }).getByRole("button", { name: "Discard Changes", exact: true }).click();
    await owner.getByRole("tab", { name: "Reader.md", exact: true }).waitFor({ state: "detached" });
    await owner.getByRole("tab", { name: "Reader.pdf", exact: true }).waitFor();
    await page.getByRole("tab", { name: "Topic A", exact: true }).waitFor();
    if (detached) await dock(owner);
    await open("Reader.md");
    await page.waitForFunction(() => window.refreshFixture.forests.at(-1).markdownReads === 3);
    await page.evaluate(() => window.refreshFixture.forests.at(-1).readMarkdown(2));
    await initialEditor.getByText("Protected bulk draft", { exact: true }).waitFor();
  }
  await page.evaluate(() => window.refreshFixture.mount("Removed Forest Nodes", true, true));
  for (const name of ["Topic A", "Topic B", "Reader.md"]) await explorer.getByRole("button", { name, exact: true }).click();
  await page.waitForFunction(() => window.refreshFixture.forests.at(-1).markdownReads === 1);
  await page.evaluate(() => window.refreshFixture.forests.at(-1).readMarkdown(0));
  const markdownTab = owner => owner.getByRole("tab", { name: "Reader.md", exact: true });
  const editor = owner => owner.getByRole("textbox", { name: "Markdown editor", exact: true });
  await replaceMarkdown(editor(page), "Keep removed document draft");
  await page.waitForFunction(() => window.refreshFixture.forests.at(-1).markdownWrites.length === 1);
  await page.evaluate(() => window.refreshFixture.forests.at(-1).writeMarkdown(0));
  const detachedMarkdown = context.waitForEvent("page");
  await panelGroup(markdownTab(page)).getByRole("button", { name: "Detach panel" }).click();
  const removedWindow = await detachedMarkdown;
  await page.getByRole("button", { name: "New chat", exact: true }).click();
  await markdownTab(removedWindow).click({ button: "right" });
  await removedWindow.getByRole("menuitem", { name: "Close Tab", exact: true }).click();
  const keepDraft = removedWindow.getByRole("dialog", { name: "Unsaved changes" }).getByRole("button", { name: "Cancel" });
  await keepDraft.waitFor();
  await page.waitForFunction(() => window.refreshFixture.forests.at(-1).progressCount === 1);
  await page.evaluate(() => window.refreshFixture.forests.at(-1).progress(0, "remove-nodes"));
  await page.waitForFunction(() => window.refreshFixture.forests.at(-1).snapshotCount === 1);
  await page.evaluate(() => window.refreshFixture.forests.at(-1).snapshot(0));
  await explorer.getByRole("button", { name: "Topic A", exact: true }).waitFor({ state: "detached" });
  await keepDraft.click();
  for (const name of ["Topic A", "Topic B"]) await page.getByRole("tab", { name, exact: true }).waitFor({ state: "detached" });
  await removedWindow.getByRole("tab", { name: "Reader.pdf", exact: true }).waitFor({ state: "detached" });
  await editor(removedWindow).getByText("Keep removed document draft", { exact: true }).waitFor();
  assert.equal(await page.getByRole("tab", { name: "New chat", exact: true }).getAttribute("aria-selected"), "true");
  await removedWindow.getByRole("button", { name: "Retry Save", exact: true }).click();
  await page.waitForFunction(() => window.refreshFixture.forests.at(-1).markdownWrites.length === 2);
  const removedClosed = removedWindow.waitForEvent("close");
  await page.evaluate(() => window.refreshFixture.forests.at(-1).writeMarkdown(1, "2"));
  await removedClosed;
});
