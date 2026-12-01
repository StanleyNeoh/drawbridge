const path = require("node:path");
const { createHash } = require("node:crypto");
const { execFile } = require("node:child_process");

const pngHeader = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const version = "windows-ocr-v1";

function imageDimensions(image) {
  if (typeof image !== "string" || image.length > 16 * 1024 * 1024) throw new Error("OCR requires a page image under 12 MiB.");
  const header = Buffer.from(image.slice(0, 32), "base64");
  if (header.length !== 24 || !header.subarray(0, 8).equals(pngHeader) || header.toString("ascii", 12, 16) !== "IHDR") {
    throw new Error("OCR requires a PNG page image.");
  }
  const width = header.readUInt32BE(16), height = header.readUInt32BE(20);
  if (!width || !height || width > 2500 || height > 2500) throw new Error("The OCR page image is too large or empty.");
  return { width, height };
}

async function recognizeWindowsPage(image, signal) {
  if (process.platform !== "win32") throw new Error("Page recognition requires Windows and an installed OCR language.");
  const size = imageDimensions(image);
  const powershell = path.join(process.env.SystemRoot, "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
  const output = await new Promise((resolve, reject) => {
    const child = execFile(powershell, ["-NoLogo", "-NoProfile", "-NonInteractive", "-File", path.join(__dirname, "windows-ocr.ps1")],
      { windowsHide: true, timeout: 45000, maxBuffer: 4 * 1024 * 1024, signal }, (error, stdout, stderr) => {
        if (!error) return resolve(stdout);
        if (stderr.includes("OCR_LANGUAGE_MISSING")) return reject(new Error("Install an OCR language in Windows Language settings and try again."));
        reject(new Error("Windows could not recognize this page. Check that Windows PowerShell and an OCR language are available."));
      });
    child.stdin.on("error", () => {}); // The process can exit while the image is being written.
    child.stdin.end(image, "ascii");
  });
  const result = JSON.parse(output);
  if (result.width !== size.width || result.height !== size.height) throw new Error("Windows returned a different page image size.");
  return result;
}

function validPage(page) {
  return page && page.version === version && /^[a-f0-9]{64}$/.test(page.id) && /^[a-f0-9]{64}$/.test(page.revision)
    && Number.isSafeInteger(page.pageIndex) && page.pageIndex >= 0 && typeof page.language === "string"
    && Number.isInteger(page.width) && page.width > 0 && page.width <= 2500
    && Number.isInteger(page.height) && page.height > 0 && page.height <= 2500 && Number.isFinite(page.angle)
    && Array.isArray(page.lines) && page.lines.length > 0 && page.lines.every(line =>
      Array.isArray(line?.words) && line.words.length && line.words.every(word => typeof word?.text === "string" && word.text.length
        && [word.x, word.y, word.w, word.h].every(Number.isFinite) && word.w > 0 && word.h > 0));
}

function getOcrPage(snapshot, revision, pageIndex) {
  return snapshot.ocrPages?.find(page => page.revision === revision && page.pageIndex === pageIndex);
}

function ocrLines(page) {
  return page.lines.map(line => line.words.map(word => word.text).join(" "));
}

function checkOcrSelection(snapshot, document, selection) {
  if (selection.ocrId === undefined) return;
  const page = getOcrPage(snapshot, document.revision, selection.pageIndex);
  if (!page || page.id !== selection.ocrId || ocrLines(page).join("\n").slice(selection.start, selection.end) !== selection.quote) {
    throw new Error("The saved OCR text differs from this selection. Select the passage again.");
  }
}

async function saveOcrPage(store, revision, pageIndex, image, signal, recognize = recognizeWindowsPage) {
  if (!Number.isSafeInteger(pageIndex) || pageIndex < 0) throw new Error("Choose a PDF page to recognize.");
  const existing = getOcrPage(store.snapshot, revision, pageIndex);
  if (existing) return existing;
  if (!store.writable) throw new Error("Open the writable project window to recognize this page.");
  const result = await recognize(image, signal);
  if (!result.lines.length) throw new Error("Windows OCR found no text on this page.");
  const id = createHash("sha256").update(JSON.stringify([version, revision, pageIndex, result])).digest("hex");
  const page = { ...result, id, version, revision, pageIndex };
  if (!validPage(page)) throw new Error("Windows returned an unsupported OCR result.");
  return store.change(snapshot => {
    const prior = getOcrPage(snapshot, revision, pageIndex);
    if (prior) return prior;
    (snapshot.ocrPages ??= []).push(page);
    return page;
  });
}

module.exports = { imageDimensions, recognizeWindowsPage, getOcrPage, saveOcrPage, validPage, checkOcrSelection, ocrLines };
