const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");

async function verifyWindowsOcr(app, root) {
  const file = path.join(root, "OCR page.pdf");
  await fs.copyFile(path.join(__dirname, "fixtures", "project", "papers", "Mixed pages.pdf"), file);
  const page = await app.openPdf(file);
  await page.waitForFunction(() => !document.getElementById("next").disabled);
  await page.click("#next");
  await page.waitForSelector("#ocr", { visible: true });
  await page.click("#ocr");
  await page.waitForSelector("#ocr-layer span", { timeout: 45000 });
  const recognized = await page.$eval("#ocr-layer span", el => el.textContent.trim());
  assert.ok(recognized.length);
  const selectWord = () => page.evaluate(() => {
    const word = document.querySelector("#ocr-layer span");
    const range = new Range();
    range.selectNodeContents(word);
    getSelection().removeAllRanges();
    getSelection().addRange(range);
  });
  await selectWord();
  await page.waitForFunction(() => !document.getElementById("add-note").disabled);
  await page.click("#add-note");
  await page.type("#note-text", "OCR annotation");
  await page.click("#note-form button");
  await page.waitForSelector(".note-mark");
  await page.select("#zoom", "1.5");
  await page.waitForSelector(".note-mark");
  await page.reload();
  await page.waitForSelector(".note-mark");
  const snapshot = JSON.parse(await fs.readFile(path.join(root, ".drawbridge", "project.json"), "utf8"));
  const note = snapshot.reading.find(item => item.text === "OCR annotation");
  assert.equal(note.source.quote.trim(), recognized);
  assert.equal(note.source.pageIndex, 1);
  assert.equal(snapshot.ocrPages.find(item => item.id === note.source.ocrId).revision, note.source.revision);
  await selectWord();
  const oldCount = app.panels.length;
  await page.waitForFunction(() => !document.getElementById("ask").disabled);
  await page.click("#ask");
  const deadline = Date.now() + 5000;
  while (app.panels.length === oldCount && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 20));
  assert.ok(app.panels.length > oldCount);
  const chat = await app.mount(app.panels.at(-1));
  await chat.waitForFunction(value => document.querySelector("#quote")?.textContent.trim() === value, {}, recognized);
  await chat.type("#question", "Which word was recognized?");
  await chat.click("#send");
  await chat.waitForFunction(() => document.querySelector("article")?.textContent.includes("Completed"));
  await chat.click("#jump");
  await page.bringToFront();
  await page.waitForSelector(".mark.active");
  console.log("Windows OCR read the SCAN plate as " + JSON.stringify(recognized) + ". Its annotation and conversation returned to the saved word.");
}

module.exports = { verifyWindowsOcr };
