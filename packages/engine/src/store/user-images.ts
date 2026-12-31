import { createHash, randomUUID } from "node:crypto";
import { extname } from "node:path";
import { parseDocumentRevision, parseUuid, type ForestRelativePath } from "../shared/forest-contracts";
import { imageMetadataDirectory, parseImageRecord, type ImageRecord } from "../shared/image-records";
import { ForestFiles, missing } from "./files";
import { rebuildImageIndex } from "./managed-images";
import { atOrBelow, movedPath, type MoveImageEvidence, type PendingMove } from "./relocation";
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
// Recovery can move a file while an editor changes its format, leaving its
// extension stale. Recognize these generated names by content instead.
function recoveredImageFilename(path: string) {
  return /(?:^|\/)Recovered image-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(?:png|jpg|gif|webp|bin)$/i.test(path);
}
export function imageFilename(path: string) { return !!formatOf(path) || recoveredImageFilename(path); }
export function imageExtension(bytes: Buffer) { return Object.entries(formats).find(([, format]) => format.matches(bytes))?.[0]; }
function revisionOf(bytes: Buffer) { return parseDocumentRevision("sha256:" + createHash("sha256").update(bytes).digest("hex")); }

function decodeRecord(id: string, bytes: Buffer) {
  const image = parseImageRecord(JSON.parse(bytes.toString("utf8")));
  if (image.id !== id) throw new Error("Image metadata ID differs from its filename");
  if (image.anchor !== undefined) image.anchor = anchor(image.anchor);
  return image;
}

async function readRecord(files: ForestFiles, id: string) {
  return decodeRecord(id, await files.read(metadata(id)));
}

async function userRecords(files: ForestFiles, warnings?: string[]) {
  const records: UserImage[] = [];
  let entries;
  try { entries = await files.entries(imageMetadataDirectory); }
  catch (error) { if (missing(error)) return records; throw error; }
  for (const entry of entries) {
    if (!entry.isFile() || entry.name === "index.json" || !entry.name.endsWith(".json")) continue;
    const path = `${imageMetadataDirectory}/${entry.name}`;
    let bytes;
    try { bytes = await files.read(path); }
    catch (error) {
      if (!warnings && !missing(error)) throw error;
      warnings?.push(`Unable to read ${path}`);
      continue;
    }
    try {
      const record = decodeRecord(entry.name.slice(0, -5), bytes);
      if (record.storage === "user") records.push(record);
    } catch { warnings?.push(`Unable to read ${path}`); }
  }
  return records;
}

class IneligibleImageError extends Error {}

async function readBytes(files: ForestFiles, path: ForestRelativePath) {
  const info = await files.stat(path);
  if (!info.isFile() || info.size > 64n * 1024n * 1024n) throw new IneligibleImageError("Image must be a file of at most 64 MiB");
  const bytes = await files.read(path);
  if (bytes.byteLength > 64 * 1024 * 1024) throw new IneligibleImageError("Image must be at most 64 MiB");
  const format = recoveredImageFilename(path) ? formats[imageExtension(bytes) ?? ""] : formatOf(path);
  if (!format?.matches(bytes)) throw new IneligibleImageError("Image type does not match its filename");
  return { bytes, mediaType: format.mediaType, revision: revisionOf(bytes) };
}

export async function observeUserImage(files: ForestFiles, relativePath: ForestRelativePath): Promise<ObservedImage> {
  const { mediaType, revision } = await readBytes(files, relativePath);
  return { relativePath, mediaType, revision };
}

async function writeRecord(files: ForestFiles, record: UserImage) {
  await writeChanged(files, metadata(record.id), JSON.stringify(record, null, 2) + "\n");
}

function matchingPlacement(records: UserImage[], revision: UserImage["revision"]) {
  const matches = records.filter(record => record.revision === revision);
  return matches.find(record => record.available !== false) ?? (matches.length === 1 ? matches[0] : undefined);
}

export async function reconcileUserImages(files: ForestFiles, observations: ObservedImage[], warnings: string[],
  pendingMove: (path: string) => boolean) {
  const old = (await userRecords(files, warnings)).filter(record => !record.deleted && !pendingMove(record.relativePath));
  const matches = new Map<ObservedImage, UserImage>();
  const assigned = new Set<UserImage>();
  for (const image of observations) {
    const samePath = old.filter(record => pathKey(record.relativePath) === pathKey(image.relativePath));
    const same = matchingPlacement(samePath, image.revision);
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

export async function readUserImage(files: ForestFiles, id: string, pendingMove: PendingMove) {
  const record = await readRecord(files, id);
  if (record.storage !== "user" || record.deleted) throw new Error("Unknown or deleted forest image");
  pendingMove.assertAvailable(record.relativePath);
  const { bytes, mediaType, revision } = await readBytes(files, record.relativePath);
  if (revision !== record.revision) throw new Error("The saved image is unavailable at this path");
  if (record.available === false) {
    const recordsAtPath = (await userRecords(files, [])).filter(other => !other.deleted &&
      pathKey(other.relativePath) === pathKey(record.relativePath));
    if (matchingPlacement(recordsAtPath, revision)?.id !== record.id) throw new Error("The saved image is unavailable at this path");
  }
  return { record, bytes: new Uint8Array(bytes), mediaType };
}

export async function imageResources(files: ForestFiles, { availableOnly = false } = {}) {
  return (await userRecords(files, [])).filter(record => !record.deleted && (!availableOnly || record.available !== false))
    .map(({ id, relativePath, revision }) => ({ kind: "image" as const, resourceId: id, relativePath, revision }));
}

function imagesByPath(images: UserImage[]) {
  const byPath = new Map<string, UserImage[]>();
  for (const record of images) {
    const key = pathKey(record.relativePath);
    const records = byPath.get(key);
    if (records) records.push(record);
    else byPath.set(key, [record]);
  }
  return byPath;
}

export async function captureMoveImages(files: ForestFiles, from: ForestRelativePath) {
  const images = (await userRecords(files)).filter(record => !record.deleted && atOrBelow(record.relativePath, from));
  const evidence: MoveImageEvidence[] = [];
  for (const sources of imagesByPath(images).values()) {
    const source = sources[0].relativePath;
    let image;
    try { image = await observeUserImage(files, source); }
    catch (error) {
      if (missing(error) || error instanceof IneligibleImageError) continue;
      throw error;
    }
    const record = matchingPlacement(sources, image.revision);
    if (record) evidence.push({ id: record.id, relativePath: record.relativePath, revision: record.revision });
  }
  return evidence;
}

export async function relocateUserImages(files: ForestFiles, from: ForestRelativePath, to: ForestRelativePath,
  staged?: MoveImageEvidence[]) {
  const images = (await userRecords(files)).filter(record => !record.deleted);
  const byPath = imagesByPath(images);
  // A partly published legacy move can leave two available records at the same path.
  if (staged === undefined && [...byPath.values()].some(records => {
    const { relativePath } = records[0];
    return (atOrBelow(relativePath, from) || atOrBelow(relativePath, to)) &&
      records.filter(record => record.available !== false).length > 1;
  })) return false;
  const byId = new Map(images.map(record => [record.id, record]));
  // A legacy journal cannot identify a withdrawn record as belonging to the moved source.
  const sources = staged ?? images.filter(record => record.available !== false && atOrBelow(record.relativePath, from));
  const verified: UserImage[] = [];
  const withdrawn: UserImage[] = [];
  for (const { id, relativePath, revision } of sources) {
    const destination = movedPath(relativePath, from, to);
    const record = byId.get(id);
    if (record?.revision !== revision ||
      (pathKey(record.relativePath) !== pathKey(relativePath) && pathKey(record.relativePath) !== pathKey(destination))) return false;
    const sourceFormat = formatOf(relativePath);
    if (sourceFormat && formatOf(destination)?.mediaType !== sourceFormat.mediaType) {
      // An extension change can move the file without giving the Image a new placement.
      withdrawn.push({ ...record, available: false });
      continue;
    }
    let image;
    try { image = await observeUserImage(files, destination); }
    catch (error) {
      if (staged === undefined && missing(error)) continue;
      return false;
    }
    if (image.revision !== revision) return false;
    verified.push({ ...record, ...image, available: true });
  }
  for (const record of withdrawn) await writeRecord(files, record);
  for (const record of verified) {
    // Publish the verified source only after clearing conflicting destination metadata.
    for (const previous of byPath.get(pathKey(record.relativePath)) ?? []) {
      if (previous.id !== record.id && previous.available !== false) {
        await writeRecord(files, { ...previous, available: false });
      }
    }
    await writeRecord(files, record);
  }
  return true;
}

export async function deleteUserImagesAt(files: ForestFiles, path: string, beforeDelete?: (record: UserImage) => Promise<void>) {
  for (const record of await userRecords(files, [])) {
    if (!record.deleted && record.available !== false && atOrBelow(record.relativePath, path)) {
      await beforeDelete?.(record);
      await writeRecord(files, { ...record, deleted: true, available: false });
    }
  }
}
