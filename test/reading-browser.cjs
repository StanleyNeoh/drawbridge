const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");

async function selectNoon(reader, words) {
  await reader.evaluate(length => {
    const span = [...document.querySelectorAll(".textLayer span")].filter(el => el.textContent === "The bridge opens at noon.")[1];
    const range = document.createRange();
    range.setStart(span.firstChild, 0);
    range.setEnd(span.firstChild, length);
    const selection = getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
  }, words.length);
  await reader.waitForFunction(() => !document.querySelector("#ask").disabled);
}

async function verifyReadingLibrary(app, root, waitUntil) {
  const file = path.join(root, "papers", "Library.pdf");
  await fs.copyFile(path.join(__dirname, "fixtures/project/papers/Mixed pages.pdf"), file);
  await fs.appendFile(file, "\n% reading library fixture\n");
  const full = "The bridge opens at noon.";
  let reader = await app.openPdf(file);
  await reader.waitForSelector(".textLayer span");
  await reader.click("#bookmark");
  await reader.waitForFunction(() => document.querySelector("#bookmark").getAttribute("aria-pressed") === "true");
  await selectNoon(reader, full);
  await reader.click("#add-note");
  await reader.type("#note-text", "Survey note");
  await reader.click("#note-form button");
  await reader.waitForFunction(() => document.querySelector("#reading-list").textContent.includes("Survey note"));
  await reader.reload();
  await reader.waitForSelector(".textLayer span");
  await reader.click("#saved-reading summary");
  await reader.waitForFunction(() => document.querySelector("#reading-list").textContent.includes("Survey note"));
  await reader.evaluate(() => [...document.querySelectorAll("#reading-list button")].find(el => el.textContent === "Edit note").click());
  await reader.$eval("#note-text", el => { el.value = "Updated survey note"; });
  await reader.click("#note-form button");
  await reader.waitForFunction(() => document.querySelector("#reading-list").textContent.includes("Updated survey note"));
  await reader.click("#saved-reading summary");

  for (const [passage, question] of [[full, "First reading?"], [full, "Second reading?"], ["The bridge", "Shorter reading?"]]) {
    await reader.bringToFront();
    await selectNoon(reader, passage);
    const before = app.panels.length;
    await reader.click("#ask");
    await waitUntil(() => app.panels.length > before);
    const chat = await app.mount(app.panels.at(-1));
    await chat.waitForFunction(() => !document.querySelector("#question").disabled);
    await chat.type("#question", question);
    await chat.click("#send");
    await chat.waitForFunction(() => document.querySelector("article")?.textContent.includes("Completed"));
  }
  await reader.bringToFront();
  const group = await reader.waitForSelector("button.mark[data-count='2']");
  assert.equal(await reader.$$eval("button.mark:not(.note-mark)", buttons => buttons.length), 2);
  await group.focus();
  await reader.keyboard.press("Enter");
  await reader.waitForSelector("#mark-choices:not([hidden]) button");
  assert.deepEqual(await reader.$$eval("#mark-choices button", buttons => buttons.map(el => el.textContent)),
    ["First reading?", "Second reading?", "Close"]);
  await reader.keyboard.press("Tab");
  await reader.keyboard.press("Enter");
  await reader.waitForSelector(".mark.active[data-count='2']");

  await app.restart();
  const moved = path.join(root, "Library moved.pdf");
  await fs.rename(file, moved);
  reader = await app.openPdf(moved);
  await reader.waitForSelector("button.mark[data-count='2']");
  await reader.click("#saved-reading summary");
  await reader.waitForFunction(() => document.querySelector("#reading-list").textContent.includes("Updated survey note"));
  await reader.evaluate(() => [...document.querySelectorAll("#reading-list button")].find(el => el.textContent === "Delete note").click());
  await reader.waitForFunction(() => !document.querySelector(".note-mark") && !document.querySelector("#reading-list").textContent.includes("Updated survey note"));
  assert.ok(await reader.$("button.mark[data-count='2']"));
  assert.equal(await reader.$eval("#bookmark", el => el.getAttribute("aria-pressed")), "true");
  console.log("Restored bookmarks, notes and grouped or overlapping passage links after reload and an in-project move.");
}

module.exports = { verifyReadingLibrary };
