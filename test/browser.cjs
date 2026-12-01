const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { setTimeout: delay } = require("node:timers/promises");
const puppeteer = require("puppeteer-core");
const { createWorkbench } = require("./helpers/workbench.cjs");

async function waitUntil(condition) {
  const deadline = Date.now() + 10000;
  while (!(await condition())) {
    if (Date.now() > deadline) throw new Error("Timed out waiting for the extension host.");
    await delay(25);
  }
}

const ready = page => page.waitForFunction(() => document.querySelector(".textLayer span") && !document.querySelector("#status").textContent);

async function checkOccurrence(page) {
  const delta = await page.evaluate(() => {
    const span = [...document.querySelectorAll(".textLayer span")].filter(el => el.textContent === "The bridge opens at noon.")[1];
    const range = new Range();
    range.selectNodeContents(span);
    const expected = range.getBoundingClientRect();
    const mark = document.querySelector(".mark").getBoundingClientRect();
    return Math.max(Math.abs(mark.left - expected.left), Math.abs(mark.top - expected.top), Math.abs(mark.width - expected.width));
  });
  assert.ok(delta < 1, "The highlight must cover the second occurrence to within one CSS pixel.");
}

async function smoke() {
  const [executablePath, paper] = process.argv.slice(2);
  if (!executablePath) throw new Error("Pass the local Chrome or Edge executable path, followed by an optional selectable public PDF.");
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "Drawbridge 研究 "));
  let browser, app;
  try {
    await fs.cp(path.join(__dirname, "fixtures", "project"), root, { recursive: true,
      filter: name => path.basename(name) !== ".drawbridge" });
    browser = await puppeteer.launch({ executablePath, headless: true, pipe: true, protocolTimeout: 20000 });
    app = await createWorkbench(browser, root);
    const file = path.join(root, "papers", "Mixed pages.pdf");
    const reader = await app.openPdf(file);
    await ready(reader);
    assert.equal(await reader.$eval("#page-count", el => el.textContent), "/ 3");
    await reader.evaluate(() => {
      const spans = [...document.querySelectorAll(".textLayer span")];
      const start = spans.filter(el => el.textContent === "The bridge opens at noon.")[1];
      const end = spans.find(el => el.textContent === "Traffic waits on the west bank.");
      const range = new Range();
      range.setStart(start.firstChild, 0);
      range.setEnd(end.firstChild, end.firstChild.length);
      window.getSelection().addRange(range);
    });
    await reader.waitForFunction(() => !document.querySelector("#ask").disabled);
    await reader.click("#ask");
    await waitUntil(() => app.panels.some(panel => panel.type === "chat"));
    const draft = app.panels.at(-1);
    let chat = await app.mount(draft);
    const quote = "The bridge opens at noon.\nTraffic waits on the west bank.";
    await chat.waitForFunction(q => document.querySelector("#quote").textContent === q, {}, quote);
    console.log("Captured the second repeated passage and its following line in the composer.");
    await chat.type("#question", "Which bank?");
    await chat.click("#send");
    await chat.waitForFunction(() => document.querySelector("article")?.textContent.includes("Running"));
    await reader.bringToFront();
    await reader.click("#next");
    await reader.waitForFunction(() => document.querySelector("#status").textContent.includes("selection is unavailable"));
    assert.equal(await reader.$eval("#page-number", el => el.value), "2");
    assert.ok(await reader.$eval("canvas", canvas => {
      const pixels = canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height).data;
      return pixels.some((value, i) => i % 4 === 0 && value < 100);
    }));
    await draft.dispose();
    await waitUntil(() => app.notices.length === 1);
    console.log("Rendered the scanned page and completed the question after closing chat.");
    await reader.click("#next");
    await ready(reader);
    const [record] = await app.history();
    assert.equal(record.source.quote, quote);
    await app.commands.get("drawbridge.openConversation")(record.id);
    chat = await app.mount(app.panels.at(-1));
    await chat.waitForSelector("article button");
    await chat.click("article button");
    await reader.bringToFront();
    await reader.waitForSelector(".mark.active");
    assert.equal(await reader.$eval("#page-number", el => el.value), "1");
    await checkOccurrence(reader);
    const width = await reader.$eval(".mark.active", mark => mark.getBoundingClientRect().width);
    await reader.select("#zoom", "1.5");
    await reader.waitForFunction(w => document.querySelector(".mark.active")?.getBoundingClientRect().width > w * 1.4, {}, width);
    await reader.reload();
    await reader.waitForSelector(".mark.active");
    assert.equal(await reader.$eval("#zoom", el => el.value), "1.5");
    await checkOccurrence(reader);
    const split = await app.openPdf(file);
    await split.waitForSelector(".mark");
    assert.equal(await split.$eval("#zoom", el => el.value), "1");
    await checkOccurrence(split);
    console.log("Restored the PDF citation at two zoom levels and after a reload.");
    await app.restart();
    const [restored] = await app.history();
    assert.deepEqual(restored, record);
    await app.commands.get("drawbridge.openConversation")(restored.id);
    chat = await app.mount(app.panels.at(-1));
    await chat.waitForSelector("article button");
    await chat.click("#jump");
    await waitUntil(() => app.panels.at(-1).type === "pdf" && app.panels.at(-1).page);
    const reopened = app.panels.at(-1).page;
    await reopened.waitForSelector(".mark.active");
    await checkOccurrence(reopened);
    await fs.appendFile(file, "\n% changed revision\n");
    await chat.bringToFront();
    await chat.click("#jump");
    await chat.waitForFunction(() => document.querySelector("#status").textContent.includes("Source unavailable"));
    assert.equal(await chat.$eval("#quote", el => el.textContent), quote);
    await app.commands.get("drawbridge.newConversation")();
    const empty = await app.mount(app.panels.at(-1));
    await empty.waitForFunction(() => !document.querySelector("#question").disabled);
    assert.equal(await empty.$eval("#source", el => el.hidden), true);
    for (const question of ["Where do I begin?", "What comes next?"]) {
      await empty.type("#question", question);
      await empty.click("#send");
      await empty.waitForFunction(q => [...document.querySelectorAll("article")].some(article =>
        article.textContent.includes(q) && article.textContent.includes("Completed")), {}, question);
    }
    assert.deepEqual((await app.history()).at(-1).turns.map(turn => turn.question), ["Where do I begin?", "What comes next?"]);
    const invalid = path.join(root, "papers", "Invalid.pdf");
    await fs.writeFile(invalid, "Incomplete PDF");
    const badReader = await app.openPdf(invalid);
    await badReader.waitForFunction(() => document.querySelector("#status").textContent.startsWith("Could not open this PDF."));
    assert.equal(await badReader.$eval("#ask", el => el.disabled), true);
    if (paper) {
      const publicFile = path.join(root, "papers", "Public paper.pdf");
      await fs.copyFile(paper, publicFile);
      const publicReader = await app.openPdf(publicFile);
      await ready(publicReader);
      const count = await publicReader.$eval("#page-number", el => Number(el.max));
      for (let n = 2; n <= count; n++) {
        await publicReader.click("#next");
        await publicReader.waitForFunction(number => {
          const status = document.querySelector("#status").textContent;
          return Number(document.querySelector("#page-number").value) === number
            && (!status || status === "Text selection is unavailable on this page.");
        }, {}, n);
      }
      console.log("Rendered all " + count + " pages of the supplied paper.");
    }
    assert.deepEqual(app.errors, []);
    console.log("Passed with " + await browser.version() + " · mixed pages, exact selection, background answer, source jump, zoom, split, reload and replacement.");
  } catch (error) {
    for (const panel of app?.panels ?? []) {
      if (panel.page && !panel.page.isClosed()) {
        const state = await panel.page.evaluate(() => ({
          page: document.querySelector("#page-number")?.value,
          status: document.querySelector("#status")?.textContent
        })).catch(() => undefined);
        console.error(panel.type, state);
      }
    }
    if (app?.errors.length) console.error(app.errors);
    throw error;
  } finally {
    if (app) await app.close(); else await browser?.close();
    await fs.rm(root, { recursive: true, force: true });
  }
}

smoke().catch(error => { console.error(error); process.exitCode = 1; });
