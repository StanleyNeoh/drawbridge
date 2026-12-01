const test = require("node:test");
const assert = require("node:assert/strict");
const { imageDimensions, saveOcrPage, checkOcrSelection, validPage, ocrLines } = require("../src/ocr.cjs");
const { isSelection } = require("../src/project.cjs");

test("OCR persists a portable extraction revision and verifies exact selections against its saved text", async () => {
  const revision = "a".repeat(64);
  const store = { snapshot: {}, writable: true, change: async update => update(store.snapshot) };
  const recognize = async () => ({ width: 300, height: 100, language: "en-GB", angle: 0,
    lines: [{ words: [{ text: "Clear", x: 1, y: 2, w: 10, h: 6 }, { text: "scan", x: 12, y: 2, w: 10, h: 6 }] }] });
  const page = await saveOcrPage(store, revision, 1, "unretained pixels", undefined, recognize);
  assert.equal(validPage(page), true);
  assert.deepEqual(ocrLines(page), ["Clear scan"]);
  assert.ok(!JSON.stringify(store.snapshot).includes("unretained pixels"));
  assert.equal((await saveOcrPage(store, revision, 1, "", undefined, assert.fail)).id, page.id);
  const source = { pageIndex: 1, ocrId: page.id, start: 6, end: 10, quote: "scan", prefix: "Clear ", suffix: "" };
  assert.equal(isSelection(source), true);
  assert.doesNotThrow(() => checkOcrSelection(store.snapshot, { revision }, source));
  assert.throws(() => checkOcrSelection(store.snapshot, { revision: "b".repeat(64) }, source), /differs/);
  assert.throws(() => checkOcrSelection(store.snapshot, { revision }, { ...source, quote: "SCAN" }), /differs/);
  assert.equal(isSelection({ ...source, ocrId: 1 }), false);
  assert.doesNotThrow(() => checkOcrSelection({}, { revision }, { ...source, ocrId: undefined }));
  await assert.rejects(saveOcrPage(store, revision, 2, "", undefined, async () => ({ lines: [] })), /no text/);
  assert.equal(store.snapshot.ocrPages.length, 1);
  store.writable = false;
  await assert.rejects(saveOcrPage(store, revision, 2, "", undefined, assert.fail), /writable/);
});

test("OCR limits raster dimensions before launching a Windows process", () => {
  const header = Buffer.alloc(24);
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]).copy(header);
  header.write("IHDR", 12);
  header.writeUInt32BE(800, 16);
  header.writeUInt32BE(600, 20);
  assert.deepEqual(imageDimensions(header.toString("base64")), { width: 800, height: 600 });
  header.writeUInt32BE(3000, 20);
  assert.throws(() => imageDimensions(header.toString("base64")), /large/);
  assert.throws(() => imageDimensions("not a PNG"), /PNG/);
});
