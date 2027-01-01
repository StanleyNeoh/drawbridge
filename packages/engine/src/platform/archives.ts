import { BlobReader, BlobWriter, ZipReader, ZipWriter } from "@zip.js/zip.js";
import { backupPath, manifestJournal, manifestPath, missingManifestMessage, parseManifestCopy, pendingManifest } from "../shared/forest-format";

export const archiveLimit = 512 * 1024 * 1024;
export const entryLimit = 20000;
export type Tree = Map<string, Blob | undefined>;
const zipOptions = { useWebWorkers: false, useCompressionStream: true };

export const gitPath = (name: string) => /(^|\/)(?:\.git|git~\d+)(\/|$)/i.test(name);

export function validatePath(name: string) {
  const parts = name.split("/");
  if (parts.length > 96 || name.length > 4096 || parts.some(part =>
    !part || part === "." || part === ".." || /[\\:\x00-\x1f]/.test(part))) {
    throw new Error("This archive has a path outside the Forest or an invalid name.");
  }
  return name;
}

function uniquePath(seen: Set<string>, path: string) {
  const canonical = validatePath(path).normalize("NFC").toLowerCase();
  if (seen.has(canonical)) throw new Error("Archive contains duplicate names.");
  seen.add(canonical);
  return path;
}

// Compressing a folder in Finder or Explorer puts the entire Forest one
// level down. Restore that root so the Store sees the original .meta records.
function forestContents(files: Tree) {
  if (files.has(manifestPath)) return files;
  const outer = [...files.keys()].find(name => /^[^/]+\/\.meta\/forest\.json$/.test(name))?.split("/")[0];
  if (!outer) return files;
  const result: Tree = new Map();
  for (const [name, data] of files) {
    if (name.startsWith(outer + "/")) result.set(name.slice(outer.length + 1), data);
    else if ((name === outer && !data) || name === ".DS_Store" || name === "__MACOSX" || name.startsWith("__MACOSX/")) continue;
    else throw new Error("This ZIP has files outside the Forest. Import one Forest folder at a time.");
  }
  return result;
}

export async function packLibrary(files: Tree) {
  const zip = new ZipWriter(new BlobWriter("application/zip"), { ...zipOptions, level: 0 });
  if (files.size > entryLimit) throw new Error("Too many files to export in a single ZIP.");
  const seen = new Set<string>();
  let total = 0;
  for (const [path, data] of files) {
    if (gitPath(path)) continue;
    uniquePath(seen, path);
    total += data?.size ?? 0;
    if (total > archiveLimit) throw new Error("This Forest exceeds the 512 MiB archive limit.");
    if (data) await zip.add(path, new BlobReader(data));
    else await zip.add(path + "/", undefined, { directory: true });
  }
  const blob = await zip.close();
  if (blob.size > archiveLimit) throw new Error("This Forest exceeds the 512 MiB archive limit.");
  return blob;
}

export async function unpackLibrary(blob: Blob): Promise<Tree> {
  if (blob.size > archiveLimit) throw new Error("This archive exceeds 512 MiB.");
  const reader = new ZipReader(new BlobReader(blob), { ...zipOptions, filenameValidation: "strict" });
  const files: Tree = new Map();
  const seen = new Set<string>();
  let remaining = archiveLimit;
  try {
    for await (const item of reader.getEntriesGenerator()) {
      const name = uniquePath(seen, item.directory ? item.filename.replace(/\/$/, "") : item.filename);
      if (item.encrypted || item.symlink) throw new Error("Encrypted files and links cannot be imported.");
      remaining -= item.uncompressedSize;
      if (remaining < 0 || seen.size > entryLimit) throw new Error("Archive expands beyond the import limit.");
      if (gitPath(name)) continue;
      if (item.directory) { files.set(name, undefined); continue; }
      const data = await item.getData(new BlobWriter(), {
        checkSignature: true,
        onprogress(bytes) {
          if (bytes > item.uncompressedSize) throw new Error("Unexpected expanded file size.");
        },
      });
      if (data.size !== item.uncompressedSize) throw new Error("Incomplete file in ZIP.");
      files.set(name, data);
    }
  } finally { await reader.close(); }

  const contents = forestContents(files);
  await checkForestFormat(contents);
  return contents;
}

// A folder of source documents may have no manifest yet. A damaged JSON
// file can still be recovered by the Store from the current backup.
export async function checkForestFormat(files: Tree) {
  let supported = false;
  for (const name of [manifestPath, backupPath]) {
    const copy = files.get(name);
    if (files.has(name) && !copy) throw new Error("Expected a Forest manifest file.");
    if (copy && parseManifestCopy(await copy.text())) { supported = true; break; }
  }
  const journal = files.get(manifestJournal);
  if (journal) { pendingManifest(JSON.parse(await journal.text())); return; }
  if (supported) return;
  for (const [path, data] of files) {
    if (/^\.chats(?:\/|$)/i.test(path) || (data && /^\.meta(?:\/|$)/i.test(path))) {
      throw new Error(missingManifestMessage);
    }
  }
}
