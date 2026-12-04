import { createHash, randomUUID } from "node:crypto";
import { extname } from "node:path";
import { parseDocumentRevision, parseUuid, type ForestRelativePath } from "../shared/forest-contracts";
import { imageMetadataDirectory, parseImageRecord, type ImageRecord } from "../shared/image-records";
import { ForestFiles, missing } from "./files";
import { rebuildImageIndex } from "./managed-images";
import { atOrBelow, movedPath } from "./relocation";
import { writeChanged } from "./resource-metadata";
import { anchor } from "./records";

type UserImage = Extract<ImageRecord, { storage: "user" }>;
export type ObservedImage = Pick<UserImage, "relativePath" | "revision" | "mediaType">;
const pathKey = (path: string) => process.platform === "win32" ? path.toLowerCase() : path;
const metadata = (id: string) => `${imageMetadataDirectory}/${parseUuid(id)}.json`;
const png = Buffer.from("89504e470d0a1a0a", "hex");
const formats: Record<string, { mediaType: string; matches(bytes: Buffer): boolean }> = {
  ".png": { mediaType: "image/png", matches: bytes => bytes.subarray(0, 8).equals(png) },
  ".jpg": { mediaType: "image/jpeg", matches: bytes => bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255 },
  ".gif": { mediaType: "image/gif", matches: bytes => /^GIF8[79]a$/.test(bytes.toString("ascii", 0, 6)) },
  ".webp": { mediaType: "image/webp", matches: bytes => bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WEBP" },
};
formats[".jpeg"] = formats[".jpg"];

function formatOf(path: string) { return formats[extname(path).toLowerCase()]; }
export function imageFilename(path: string) { return !!formatOf(path); }
function revisionOf(bytes: Buffer) { return parseDocumentRevision("sha256:" + createHash("sha256").update(bytes).digest("hex")); }

async function readRecord(files: ForestFiles, id: string) {
  const image = parseImageRecord(JSON.parse((await files.read(metadata(id))).toString("utf8")));
  if (image.id !== id) throw new Error("Image metadata ID differs from its filename");
  if (image.anchor !== undefined) image.anchor = anchor(image.anchor);
  return image;
}

async function userRecords(files: ForestFiles, warnings?: string[]) {
  const records: UserImage[] = [];
  let entries;
  try { entries = await files.entries(imageMetadataDirectory); }
  catch (error) { if (missing(error)) return records; throw error; }
  for (const entry of entries) {
    if (!entry.isFile() || entry.name === "index.json" || !entry.name.endsWith(".json")) continue;
    try {
      const record = await readRecord(files, entry.name.slice(0, -5));
      if (record.storage === "user") records.push(record);
    } catch (error) {
      if (warnings) warnings.push(`Unable to read ${imageMetadataDirectory}/${entry.name}`);
      else if (!missing(error)) throw error;
    }
  }
  return records;
}

async function readBytes(files: ForestFiles, path: ForestRelativePath) {
  const info = await files.stat(path);
  if (!info.isFile() || info.size > 64n * 1024n * 1024n) throw new Error("Image must be a file of at most 64 MiB");
  const bytes = await files.read(path);
  if (bytes.byteLength > 64 * 1024 * 1024) throw new Error("Image must be at most 64 MiB");
  const format = formatOf(path);
  if (!format?.matches(bytes)) throw new Error("Image type does not match its filename");
  return { bytes, mediaType: format.mediaType, revision: revisionOf(bytes) };
}

export async function observeUserImage(files: ForestFiles, relativePath: ForestRelativePath): Promise<ObservedImage> {
  const { mediaType, revision } = await readBytes(files, relativePath);
  return { relativePath, mediaType, revision };
}

async function writeRecord(files: ForestFiles, record: UserImage) {
  await writeChanged(files, metadata(record.id), JSON.stringify(record, null, 2) + "\n");
}

export async function reconcileUserImages(files: ForestFiles, observations: ObservedImage[], warnings: string[]) {
  const old = (await userRecords(files, warnings)).filter(record => !record.deleted);
  const matches = new Map<ObservedImage, UserImage>();
  const assigned = new Set<UserImage>();
  for (const image of observations) {
    const same = old.find(record => pathKey(record.relativePath) === pathKey(image.relativePath) && record.revision === image.revision);
    if (same) { matches.set(image, same); assigned.add(same); }
  }
  for (const image of observations) {
    if (matches.has(image)) continue;
    const candidates = old.filter(record => !assigned.has(record) && record.revision === image.revision);
    if (candidates.length === 1 && observations.filter(value => value.revision === image.revision).length === 1) {
      matches.set(image, candidates[0]);
      assigned.add(candidates[0]);
    } else if (candidates.length) {
      warnings.push(`Multiple images match the saved identity of ${candidates[0].relativePath}. Its source links remain unavailable.`);
    }
  }
  for (const record of old) {
    if (!assigned.has(record) && record.available !== false) await writeRecord(files, { ...record, available: false });
  }
  const result: UserImage[] = [];
  for (const image of observations) {
    const previous = matches.get(image);
    const record: UserImage = previous
      ? { ...previous, ...image, available: true }
      : { version: 1, kind: "image", storage: "user", id: parseUuid(randomUUID()), ...image, available: true };
    await writeRecord(files, record);
    result.push(record);
  }
  await rebuildImageIndex(files);
  return result;
}

export async function readUserImage(files: ForestFiles, id: string) {
  const record = await readRecord(files, id);
  if (record.storage !== "user" || record.deleted) throw new Error("Unknown or deleted forest image");
  const { bytes, mediaType, revision } = await readBytes(files, record.relativePath);
  if (revision !== record.revision) throw new Error("The saved image is unavailable at this path");
  return { record, bytes: new Uint8Array(bytes), mediaType };
}

export async function imageResources(files: ForestFiles) {
  return (await userRecords(files, [])).filter(record => !record.deleted)
    .map(({ id, relativePath, revision }) => ({ kind: "image" as const, resourceId: id, relativePath, revision }));
}

export async function relocateUserImages(files: ForestFiles, from: ForestRelativePath, to: ForestRelativePath) {
  for (const record of await userRecords(files, [])) {
    if (!record.deleted && record.available !== false && atOrBelow(record.relativePath, from)) {
      await writeRecord(files, { ...record, relativePath: movedPath(record.relativePath, from, to) });
    }
  }
}

export async function deleteUserImagesAt(files: ForestFiles, path: string) {
  for (const record of await userRecords(files, [])) {
    if (!record.deleted && record.available !== false && atOrBelow(record.relativePath, path)) {
      await writeRecord(files, { ...record, deleted: true, available: false });
    }
  }
}
