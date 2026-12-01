const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");

async function tabTo(page, selector) {
  for (let n = 0; n < 90; n++) {
    if (await page.evaluate(selector => document.activeElement.matches(selector), selector)) return;
    await page.keyboard.press("Tab");
  }
  throw new Error("Tab could not reach " + selector);
}

async function highContrast(page) {
  const client = await page.createCDPSession();
  await client.send("Emulation.setEmulatedMedia", { features: [{ name: "forced-colors", value: "active" }] });
  assert.equal(await page.evaluate(() => matchMedia("(forced-colors: active)").matches), true);
  return client;
}

async function verifyKeyboard(app, root, waitUntil) {
  const file = path.join(root, "Keyboard.pdf");
  await fs.copyFile(path.join(__dirname, "fixtures", "project", "papers", "Mixed pages.pdf"), file);
  const reader = await app.openPdf(file);
  const ax = await highContrast(reader);
  await reader.waitForFunction(() => !document.querySelector("#choose-passage").disabled);
  await tabTo(reader, "#choose-passage");
  assert.ok(await reader.evaluate(() => parseFloat(getComputedStyle(document.activeElement).outlineWidth) >= 2));
  await reader.keyboard.press("Enter");
  await reader.waitForSelector("#excerpt-dialog[open]");
  const { nodes } = await ax.send("Accessibility.getFullAXTree");
  assert.ok(nodes.some(node => node.role.value === "dialog" && node.name.value === "Choose text on page 1"));
  assert.ok(nodes.some(node => node.role.value === "textbox" && node.name.value === "Selectable text"));
  await reader.keyboard.type("missing test phrase");
  await reader.keyboard.press("Enter");
  assert.match(await reader.$eval("#excerpt-message", el => el.textContent), /No matching text/);
  await reader.keyboard.press("Escape");
  await reader.waitForFunction(() => document.activeElement.id === "choose-passage");
  await reader.keyboard.press("Enter");
  const quote = "The bridge opens at noon.";
  await reader.keyboard.type(quote);
  await reader.keyboard.press("Enter");
  assert.match(await reader.$eval("#excerpt-message", el => el.textContent), /Occurrence 1 of 2/);
  await reader.keyboard.down("Shift"); await reader.keyboard.press("Tab"); await reader.keyboard.up("Shift");
  await reader.keyboard.press("Enter");
  assert.match(await reader.$eval("#excerpt-message", el => el.textContent), /Occurrence 2 of 2/);
  const expectedStart = await reader.$eval("#excerpt-text", el => el.selectionStart);
  await tabTo(reader, "#excerpt-use");
  await reader.keyboard.press("Enter");
  await reader.waitForFunction(() => document.activeElement.id === "ask" && !document.activeElement.disabled);
  const count = app.panels.length;
  await reader.keyboard.press("Enter");
  await waitUntil(() => app.panels.length > count);
  const chat = await app.mount(app.panels.at(-1));
  await highContrast(chat);
  await chat.waitForFunction(() => document.activeElement.id === "question");
  assert.equal(await chat.$eval("#quote", el => el.textContent), quote);
  await chat.keyboard.type("Keyboard passage question");
  await tabTo(chat, "#send");
  await chat.keyboard.press("Enter");
  await reader.bringToFront();
  const readerFocus = await reader.evaluate(() => document.activeElement.id);
  await waitUntil(async () => (await app.history()).some(item => item.turns?.[0].question === "Keyboard passage question" &&
    item.turns[0].attempts[0].status === "Completed"));
  const record = (await app.history()).find(item => item.turns?.[0].question === "Keyboard passage question");
  assert.equal(record.source.start, expectedStart);
  assert.equal(record.turns[0].attempts[0].unread, true);
  assert.equal(await reader.evaluate(() => document.activeElement.id), readerFocus);
  await chat.bringToFront();
  await tabTo(chat, "#pick-branch");
  await chat.keyboard.press("Enter");
  await chat.keyboard.type("selected passage");
  await chat.keyboard.press("Enter");
  await chat.keyboard.down("Shift"); await chat.keyboard.press("ArrowRight"); await chat.keyboard.up("Shift");
  const selected = await chat.$eval("#excerpt-text", el => el.value.slice(el.selectionStart, el.selectionEnd));
  assert.equal(selected, "selected passage ");
  await tabTo(chat, "#excerpt-use");
  const beforeBranch = app.panels.length;
  await chat.keyboard.press("Enter");
  await waitUntil(() => app.panels.length > beforeBranch);
  const branch = await app.mount(app.panels.at(-1));
  await branch.waitForFunction(expected => document.querySelector("#answer-quote").textContent === expected, {}, selected);
  await app.commands.get("drawbridge.removeDeepSeekApiKey")();
  await branch.keyboard.type("Keyboard retry");
  await tabTo(branch, "#provider");
  await branch.keyboard.press("End");
  assert.equal(await branch.$eval("#provider", el => el.getAttribute("aria-describedby")), "provider-disclosure");
  await tabTo(branch, "#search-options summary");
  await branch.keyboard.press("Space");
  await tabTo(branch, "#other-pdfs");
  await branch.keyboard.press("Space");
  assert.equal(await branch.$eval("#other-pdfs", el => el.checked), true);
  await branch.keyboard.press("Space");
  await tabTo(branch, "#send");
  await branch.keyboard.press("Enter");
  await branch.waitForFunction(() => document.querySelector("#attempt-announcement").textContent.includes("DeepSeek API key"));
  await tabTo(branch, "#provider");
  await branch.keyboard.press("Home");
  await tabTo(branch, "article button:last-child");
  assert.equal(await branch.evaluate(() => document.activeElement.textContent), "Retry with Local simulator");
  await branch.keyboard.press("Enter");
  await branch.waitForFunction(() => document.querySelector("article")?.textContent.includes("Local simulator · Completed"));
  console.log("Verified keyboard-only repeated PDF and answer selection, search controls, error announcements and retry, forced-colors focus, and background unread.");
}

module.exports = { verifyKeyboard };
