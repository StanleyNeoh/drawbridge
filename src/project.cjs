const fs = require("node:fs/promises");
const path = require("node:path");
const { createHash } = require("node:crypto");

function localUri(uri) {
  return uri?.scheme === "file" && !uri.authority && !/^[\\/]{2}/.test(uri.fsPath);
}

function projectFolder(folders, remoteName) {
  if (remoteName) throw new Error("Open the project in a local desktop VS Code window. Remote workspaces are outside the pilot.");
  if (folders?.length !== 1) throw new Error("Use Drawbridge: Open Project Folder to open one local folder in its own window.");
  if (!localUri(folders[0].uri)) throw new Error("Choose a local project folder on disk. Virtual folders and network shares are outside the pilot.");
  return folders[0].uri;
}

function relativeInside(root, file) {
  const relative = path.relative(root, file);
  if (!relative || relative === ".." || relative.startsWith(".." + path.sep) || path.isAbsolute(relative)) {
    throw new Error("Choose a PDF inside the current project folder.");
  }
  return relative.split(path.sep).join("/");
}

function isPdfPath(value) {
  return typeof value === "string" && !/[\\:\0]/.test(value) && /\.pdf$/i.test(value)
    && value.split("/").every(part => part && part !== "." && part !== "..");
}

function samePath(left, right) {
  return process.platform === "win32" ? left.toLowerCase() === right.toLowerCase() : left === right;
}

async function readPdf(rootPath, filePath) {
  if (!isPdfPath(relativeInside(rootPath, filePath))) throw new Error("Choose a PDF inside the project folder.");
  const [root, file] = await Promise.all([fs.realpath(rootPath), fs.realpath(filePath)]);
  const relativePath = relativeInside(root, file);
  if (!isPdfPath(relativePath) || !(await fs.stat(file)).isFile()) throw new Error("Choose a regular PDF file inside the project.");
  const bytes = await fs.readFile(file);
  const revision = createHash("sha256").update(bytes).digest("hex");
  return { relativePath, revision, bytes };
}

function isSelection(selection) {
  return selection && Number.isSafeInteger(selection.pageIndex) && selection.pageIndex >= 0
    && Number.isSafeInteger(selection.start) && Number.isSafeInteger(selection.end)
    && selection.start >= 0 && selection.end > selection.start
    && typeof selection.quote === "string" && Boolean(selection.quote.trim())
    && selection.quote.length === selection.end - selection.start
    && typeof selection.prefix === "string" && typeof selection.suffix === "string";
}

function isSource(source) {
  return isSelection(source) && isPdfPath(source.relativePath) && /^[a-f0-9]{64}$/.test(source.revision);
}

module.exports = { localUri, projectFolder, readPdf, samePath, isSelection, isSource };
