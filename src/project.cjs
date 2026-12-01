const fs = require("node:fs/promises");
const { createReadStream } = require("node:fs");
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

async function locatePdf(rootPath, filePath) {
  if (!isPdfPath(relativeInside(rootPath, filePath))) throw new Error("Choose a PDF inside the project folder.");
  const [root, file] = await Promise.all([fs.realpath(rootPath), fs.realpath(filePath)]);
  const relativePath = relativeInside(root, file);
  if (!isPdfPath(relativePath) || !(await fs.stat(file)).isFile()) throw new Error("Choose a regular PDF file inside the project.");
  return { file, relativePath };
}

async function readPdf(rootPath, filePath, authorize) {
  const { file, relativePath } = await locatePdf(rootPath, filePath);
  if (authorize && !authorize(relativePath)) throw new Error("This PDF is outside the current search permissions.");
  const bytes = await fs.readFile(file);
  const revision = createHash("sha256").update(bytes).digest("hex");
  return { relativePath, revision, bytes };
}

async function* projectPdfPaths(rootPath, { includeDirectories = false, includeDirectory } = {}) {
  const root = await fs.realpath(rootPath);
  const directories = [root];
  while (directories.length) {
    const directory = directories.pop();
    if (directory !== root && ((includeDirectory && !includeDirectory(relativeInside(root, directory) + "/")) ||
        !samePath(await fs.realpath(directory), directory))) continue;
    if (includeDirectories && directory !== root) yield relativeInside(root, directory) + "/";
    for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
      const file = path.join(directory, entry.name);
      if (entry.isDirectory() && ![".drawbridge", ".git"].includes(entry.name.toLowerCase())) {
        directories.push(file);
      } else if (entry.isFile() && isPdfPath(relativeInside(root, file))) {
        yield (await locatePdf(root, file)).relativePath;
      }
    }
  }
}

async function fingerprint(root, relativePath) {
  const located = await locatePdf(root, path.join(root, relativePath));
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(located.file)) hash.update(chunk);
  return { relativePath: located.relativePath, revision: hash.digest("hex") };
}

async function resolvePdfSource(root, source) {
  if (!source || !isPdfPath(source.relativePath) || !/^[a-f0-9]{64}$/.test(source.revision)) {
    throw new Error("Source unavailable. The saved PDF reference is invalid.");
  }
  let original;
  try {
    original = await fingerprint(root, source.relativePath);
  } catch (error) {
    if (error.code !== "ENOENT") throw new Error("Source unavailable. The original path cannot be read inside this project.");
  }
  if (original) {
    if (original.revision === source.revision) return original;
    throw new Error("Source unavailable. A different PDF now occupies the original path.");
  }
  let match;
  for await (const relativePath of projectPdfPaths(root)) {
    const candidate = await fingerprint(root, relativePath);
    if (candidate.revision !== source.revision) continue;
    if (match) throw new Error("Source unavailable. Multiple PDFs have the saved content. Restore the intended file at its original path.");
    match = candidate;
  }
  if (!match) throw new Error("Source unavailable. The saved PDF is missing from this project.");
  return match;
}

function isSelection(selection) {
  return selection && Number.isSafeInteger(selection.pageIndex) && selection.pageIndex >= 0
    && (selection.ocrId === undefined || (typeof selection.ocrId === "string" && /^[a-f0-9]{64}$/.test(selection.ocrId)))
    && Number.isSafeInteger(selection.start) && Number.isSafeInteger(selection.end)
    && selection.start >= 0 && selection.end > selection.start
    && typeof selection.quote === "string" && Boolean(selection.quote.trim())
    && selection.quote.length === selection.end - selection.start
    && typeof selection.prefix === "string" && typeof selection.suffix === "string";
}

function isSource(source) {
  return isSelection(source) && isPdfPath(source.relativePath) && /^[a-f0-9]{64}$/.test(source.revision);
}

module.exports = { localUri, projectFolder, readPdf, samePath, isSelection, isSource, isPdfPath, projectPdfPaths, resolvePdfSource };
