import { BlobReader, BlobWriter, ZipReader, ZipWriter } from "@zip.js/zip.js";
import { createHash, randomUUID } from "node:crypto";
import { unpack, type Forest } from "@drawbridge/core";

export const archiveLimit = 512 * 1024 * 1024;
const entryLimit = 20000;
export type Tree = Map<string, Blob | undefined>;
const zipOptions = { useWebWorkers: false, useCompressionStream: true };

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
  if (files.has(".meta/forest.json")) return files;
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

  const manifest = files.get(".meta/forest.json");
  if (manifest && manifest.size < 32 * 1024 * 1024) {
    let format: unknown;
    try { format = JSON.parse(await manifest.text()).format; }
    catch { /* The Forest Store handles interrupted metadata writes. */ }
    if (format === "drawbridge-v2-preview-1") return readPreview(new Uint8Array(await blob.arrayBuffer()));
  }
  return forestContents(files);
}

// Preserve the first v2 preview's public IDs, message text and page anchors
// when it is first opened with the full portable Forest Store.
export function readPreview(bytes: Uint8Array) {
  const forest: Forest = unpack(bytes);
  const files: Tree = new Map();
  const resources: object[] = [];
  const trees: object[] = [];
  const children: object[] = [];
  const images: Record<string, object> = Object.create(null);
  const json = (path: string, value: object) => files.set(".meta/" + path + ".json", new Blob([JSON.stringify(value, null, 2)]));
  const revision = (value: Uint8Array | string) => "sha256:" + createHash("sha256").update(value).digest("hex");
  const createdAt = new Date().toISOString();
  const message = (text: string) => ({ id: randomUUID(), text, revision: revision(text), createdAt });
  for (const { name, id, kind, bytes } of forest.files) {
    files.set(name, new Blob([new Uint8Array(bytes)]));
    const ref = { kind, relativePath: name, resourceId: id };
    const hash = revision(bytes);
    children.push({ kind, id });
    if (kind === "image") {
      const mediaType = /\.png$/i.test(name) ? "image/png" : /\.webp$/i.test(name) ? "image/webp" : "image/jpeg";
      images[name] = { id, metaPath: ".meta/images/" + id + ".json" };
      json("images/" + id, { version: 1, kind, storage: "user", id, mediaType, relativePath: name, revision: hash, available: true });
    } else {
      resources.push({ resourceId: id, kind });
      json(kind + "/" + id, { version: 1, ...ref, revision: hash });
    }
    const conversations = forest.conversations.filter(chat => chat.parentId === id);
    if (!conversations.length) continue;
    const treeId = randomUUID();
    trees.push({ version: 1, id: treeId, root: ref, title: name, overrides: {} });
    for (const chat of conversations) {
      const anchor = chat.anchor && {
        version: 1, kind: "pdf-text", source: ref, revision: hash, pageIndex: chat.anchor.page - 1, extractionVersion: "pdfjs-textlayer-v1",
        text: { from: chat.anchor.from, to: chat.anchor.from + chat.anchor.quote.length, quote: chat.anchor.quote, prefix: "", suffix: "" },
      };
      json("conversation/" + chat.id, {
        version: 1, id: chat.id, treeId, label: chat.title, reference: { parent: { kind, id }, anchor },
        turns: chat.turns.map(turn => ({
          question: message(turn.question),
          attempt: { id: randomUUID(), startedAt: createdAt, finishedAt: createdAt, status: "completed", answer: message(turn.answer) },
        })),
      });
    }
  }
  if (Object.keys(images).length) json("images/index", images);
  json("forest", {
    version: 2, id: forest.id, resources, trees, children,
    settings: { webSearch: "ask", otherResources: "ask", exclusions: { resourceIds: [], directories: [] }, model: { provider: "mock", modelId: "deterministic" } },
  });
  return files;
}
