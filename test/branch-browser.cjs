const assert = require("node:assert/strict");
const { setTimeout: delay } = require("node:timers/promises");

async function send(page, question) {
  const count = await page.$$eval("article", items => items.length);
  await page.type("#question", question);
  await page.click("#send");
  await page.waitForFunction(previous => document.querySelectorAll("article").length > previous &&
    document.querySelector("article:last-child")?.textContent.includes("Completed"), {}, count);
}

async function selectBranch(app, page, quote) {
  await page.bringToFront();
  await page.evaluate(quote => {
    const answer = document.querySelector("article:last-child .answer");
    const start = answer.textContent.indexOf(quote);
    if (start === -1) throw new Error("Selection missing from answer");
    const range = document.createRange();
    const walker = document.createTreeWalker(answer, NodeFilter.SHOW_TEXT);
    let offset = 0;
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const end = offset + node.length;
      if (start >= offset && start < end) range.setStart(node, start - offset);
      if (start + quote.length <= end) {
        range.setEnd(node, start + quote.length - offset);
        break;
      }
      offset = end;
    }
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
  }, quote);
  await page.waitForFunction(() => !document.querySelector("#branch-answer").disabled);
  const count = app.panels.length;
  await page.click("#branch-answer");
  const deadline = Date.now() + 8000;
  while (app.panels.length === count) {
    if (Date.now() >= deadline) throw new Error("Branch composer did not open.");
    await delay(20);
  }
  const child = await app.mount(app.panels.at(-1));
  await child.waitForFunction(q => document.querySelector("#answer-quote").textContent === q, {}, quote);
  return child;
}

async function checkBranches(app, root) {
  await send(root, "Explain **west** `bank`.");
  const child = await selectBranch(app, root, "west bank");
  await send(child, "Why this bank?");
  const nested = await selectBranch(app, child, "selected answer");
  await send(nested, "Clarify that phrase.");
  await nested.click("#parent-answer");
  await child.bringToFront();
  await child.waitForFunction(() => window.getSelection().toString() === "selected answer");
  await child.click("#parent-answer");
  await root.bringToFront();
  await root.waitForFunction(() => window.getSelection().toString() === "west bank");
  assert.ok(await root.$eval("article:last-child", article => article.querySelectorAll(".answer mark").length >= 2));
  const record = (await app.history()).find(chat => chat.turns.some(turn => turn.question.includes("Explain **west**")));
  const [branch] = await app.history(record);
  const [grandchild] = await app.history(branch);
  assert.equal(branch.parent.quote, "west bank");
  assert.equal(grandchild.parent.quote, "selected answer");
  await app.panels.at(-1).dispose();
  const count = app.panels.length;
  await child.bringToFront();
  await child.click("button[title='selected answer']");
  const deadline = Date.now() + 8000;
  while (app.panels.length === count) {
    if (Date.now() >= deadline) throw new Error("Saved branch did not reopen.");
    await delay(20);
  }
  const reopened = await app.mount(app.panels.at(-1));
  await reopened.waitForFunction(() => document.querySelector("#title").textContent === "Clarify that phrase.");
  console.log("Selected formatted answer text, reopened a nested branch, and jumped to both exact parent spans.");

  const command = (name, item) => app.commands.get("drawbridge." + name)(item);
  app.respond("West-bank reasoning");
  await command("renameConversation", branch);
  await command("bookmarkBranch", branch);
  app.respond("Reading group");
  await command("createChatFolder");
  const folder = (await app.history()).find(item => item.kind === "folder");
  app.respond(choices => choices.find(item => item.id === folder.id));
  await command("moveConversation", record);
  await command("copyConversationReference", { chatId: grandchild.parent.chatId, selection: grandchild.parent });
  const reference = app.clipboard();
  assert.match(reference, /^drawbridge:\/\/chat\/.*\/answer\//);
  await root.bringToFront();
  await send(root, "Return to " + reference);
  await app.restart();
  const [restoredRoot] = await app.history(folder);
  const [restoredChild] = await app.history(restoredRoot);
  assert.equal(restoredChild.title, "West-bank reasoning");
  assert.equal(restoredChild.bookmarked, true);
  await command("openConversation", restoredRoot.id);
  const restoredPage = await app.mount(app.panels.at(-1));
  await restoredPage.waitForSelector("article:last-child");
  await restoredPage.locator("::-p-text(Open referenced answer excerpt)").click();
  const until = Date.now() + 8000;
  while (!app.panels.at(-1).webview.html.includes(encodeURIComponent(restoredChild.id))) {
    if (Date.now() >= until) throw new Error("Pasted answer reference did not open its conversation.");
    await delay(20);
  }
  const restoredBranch = await app.mount(app.panels.at(-1));
  await restoredBranch.waitForFunction(() => window.getSelection().toString() === "selected answer");
  app.respond("Clarify that phrase");
  await command("searchConversations");
  const [group] = await app.searchResults();
  const hit = group.hits.find(item => item.type === "Message" && item.chatId === grandchild.id);
  assert.equal(group.rootId, restoredRoot.id);
  await command("openMatch", hit);
  const destination = await app.mount(app.panels.at(-1));
  await destination.waitForFunction(id => document.activeElement?.closest("article")?.dataset.turnId === id, {}, hit.turnId);
  app.respond("Remove folder");
  await command("removeChatFolder", folder);
  assert.ok((await app.history()).some(item => item.id === restoredRoot.id));
  console.log("Reopened the saved branch bookmark, folder, pasted excerpt reference and exact search destination after restart.");
}

module.exports = { checkBranches };
