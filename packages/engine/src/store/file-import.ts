import { lstat, open } from "node:fs/promises";
import { basename, extname, isAbsolute } from "node:path";
import type { FileImportDecision, FileImportResult } from "../shared/file-import";
import { ForestFiles } from "./files";
import { explorerPath, type PendingMove } from "./relocation";

function message(error: unknown) {
  const code = (error as NodeJS.ErrnoException)?.code;
  if (code === "EACCES" || code === "EPERM" || code === "EROFS") return "Permission denied. Check access to the source file and destination folder, then paste again.";
  if (code === "ENOENT") return "The file or destination folder is unavailable. Check it still exists, then paste again.";
  if (code === "ENOSPC") return "There is not enough disk space. Free some space, then paste again.";
  return error instanceof Error ? error.message : "Unable to copy this file. Check the source and destination, then paste again.";
}

// Only the host supplies source paths. Renderer callers can choose a Forest folder, never an arbitrary source.
export async function importFile(files: ForestFiles, pending: PendingMove, source: string, destination: string,
  decision?: FileImportDecision): Promise<FileImportResult> {
  const name = basename(source);
  let target: string | undefined;
  try {
    const folder = destination === "" ? "" : explorerPath(destination);
    if (!(await files.stat(folder)).isDirectory()) throw new Error("Choose an existing Forest folder, then paste again.");
    explorerPath(name);
    if ([...folder.split("/"), name].some(part => part.startsWith("_"))) {
      throw new Error("Names beginning with _ are hidden in the Forest Explorer. Rename the source or choose a visible folder, then paste again.");
    }
    if (!isAbsolute(source)) throw new Error("The clipboard file path is invalid. Copy the file again in File Explorer.");
    if (!/\.(pdf|md|markdown|png|jpe?g|gif|webp)$/i.test(name)) throw new Error("Choose a PDF, Markdown Document, PNG, JPEG, GIF or WebP image.");
    if (!(await lstat(source)).isFile()) throw new Error("Only regular files can be pasted. Copy files rather than folders or shortcuts.");
    target = folder ? folder + "/" + name : name;
    pending.assertAvailable(target);
    // Prefer the exact spelling when a case-sensitive Forest already contains both names.
    const occupied = async (path: string) => {
      const name = path.split("/").at(-1)!;
      const entries = await files.entries(folder);
      return entries.find(entry => entry.name === name) ?? entries.find(entry => entry.name.toLowerCase() === name.toLowerCase());
    };
    const existing = await occupied(target);
    let expected: string | undefined;
    if (existing) {
      target = folder ? folder + "/" + existing.name : existing.name;
      if (!(await files.stat(target)).isFile()) throw new Error("A folder already has this name. Rename the source file, then paste again.");
      expected = await files.contentRevision(target);
      if (!decision) return { name, path: target, status: "collision", version: expected };
      if (decision.action === "cancel") return { name, path: target, status: "cancelled" };
      if (decision.action === "replace" && decision.version !== expected) throw new Error("The destination changed. Paste again to review the replacement.");
      if (decision.action === "keep-both") {
        const extension = extname(name), stem = name.slice(0, -extension.length);
        for (let copy = 2; ; copy++) {
          target = (folder ? folder + "/" : "") + `${stem} (${copy})${extension}`;
          if (!await occupied(target)) break;
        }
        expected = undefined;
      }
    } else if (decision?.action === "cancel") return { name, path: target, status: "cancelled" };
    else if (decision?.action === "replace") throw new Error("The destination changed. Paste again to review the replacement.");
    pending.assertAvailable(target);
    const sourceFile = await open(source, "r");
    let bytes: Buffer;
    try {
      if (!(await sourceFile.stat()).isFile()) throw new Error("The source is no longer a regular file. Copy it again.");
      bytes = await sourceFile.readFile();
    } finally { await sourceFile.close(); }
    if (/\.pdf$/i.test(name) && !bytes.subarray(0, 1024).includes(Buffer.from("%PDF-"))) throw new Error("The file is not a readable PDF. Check the source file.");
    if (/\.(png|jpe?g|gif|webp)$/i.test(name)) {
      const extension = extname(name).toLowerCase();
      const valid = extension === ".png" ? bytes.subarray(0, 8).equals(Buffer.from("89504e470d0a1a0a", "hex")) :
        /\.jpe?g/.test(extension) ? bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255 :
        extension === ".gif" ? /^GIF8[79]a$/.test(bytes.toString("ascii", 0, 6)) : bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WEBP";
      if (!valid || bytes.byteLength > 64 * 1024 * 1024) throw new Error("Choose an image with matching file type, at most 64 MiB.");
    }
    await files.write(target, bytes, { createOnly: expected === undefined, beforeCommit: expected === undefined ? undefined : async () => {
      if (await files.contentRevision(target!) !== expected) throw new Error("The destination changed. Paste again to review the replacement.");
    } });
    // Existing metadata and connections stay intact. Reconciliation handles changed source identity;
    // the copy does not claim that any saved Anchor still describes replacement content.
    return { name, path: target, status: expected === undefined ? "copied" : "replaced" };
  } catch (error) { return { name, path: target, status: "failed", message: message(error) }; }
}
