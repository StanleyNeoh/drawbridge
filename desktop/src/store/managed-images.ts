import { createHash } from "node:crypto";
import { parseDocumentRevision, parseUuid, type UUID } from "../shared/forest-contracts";
import {
  imageMetadataDirectory, imageStoreDirectory, managedImagePath, parseImageRecord, type ImageProvenance, type ImageRecord,
} from "../shared/image-records";
import { ForestFiles, missing } from "./files";

const legacyDirectory = ".meta/screenshots";
const indexPath = `${imageMetadataDirectory}/index.json`;
const metadataPath = (id: UUID) => `${imageMetadataDirectory}/${id}.json`;
const pngSignature = Buffer.from("89504e470d0a1a0a", "hex");

function screenshotRevision(bytes: Buffer) {
  return parseDocumentRevision("sha256:" + createHash("sha256").update(bytes).digest("hex"));
}

function assertPng(bytes: Buffer) {
  if (!bytes.subarray(0, pngSignature.length).equals(pngSignature)) throw new Error("Expected PNG screenshot");
}

async function entries(files: ForestFiles, directory: string) {
  try { return await files.entries(directory); }
  catch (error) { if (missing(error)) return []; throw error; }
}

function idsIn(directory: Awaited<ReturnType<typeof entries>>, extension: string) {
  return directory.flatMap(entry => {
    if (!entry.isFile() || !entry.name.endsWith(extension)) return [];
    try { return [parseUuid(entry.name.slice(0, -extension.length))]; } catch { return []; }
  }).sort();
}

export async function hasImageStorage(files: ForestFiles) {
  const directories = await Promise.all([legacyDirectory, imageStoreDirectory, imageMetadataDirectory].map(path => entries(files, path)));
  return directories.some(directory => directory.some(entry => /\.(png|json)$/i.test(entry.name)));
}

export async function readImageRecord(files: ForestFiles, id: UUID) {
  const image = parseImageRecord(JSON.parse((await files.read(metadataPath(id))).toString("utf8")));
  if (image.id !== id) throw new Error("Image metadata ID differs from its filename");
  return image;
}

async function managedRecord(files: ForestFiles, id: UUID) {
  const image = await readImageRecord(files, id);
  if (image.storage !== "managed") throw new Error("Managed screenshot ID is occupied by a user image");
  return image;
}

async function createManagedRecord(files: ForestFiles, id: UUID, bytes: Buffer, provenance?: ImageProvenance) {
  const image: ImageRecord = {
    version: 1, kind: "image", id, relativePath: managedImagePath(id), storage: "managed",
    mediaType: "image/png", revision: screenshotRevision(bytes), provenance,
  };
  await files.write(metadataPath(id), JSON.stringify(image, null, 2) + "\n", { createOnly: true });
}

async function publish(files: ForestFiles, id: UUID, bytes: Buffer, provenance?: ImageProvenance) {
  assertPng(bytes);
  let existingRecord;
  try { existingRecord = await managedRecord(files, id); }
  catch (error) { if (!missing(error)) throw error; }
  if (existingRecord && existingRecord.revision !== screenshotRevision(bytes))
    throw new Error("Screenshot ID is already assigned to different image content");
  const target = managedImagePath(id);
  try {
    if (!(await files.read(target)).equals(bytes)) throw new Error("Screenshot ID is already assigned to different image content");
  } catch (error) {
    if (!missing(error)) throw error;
    await files.write(target, bytes, { createOnly: true });
  }
  if (!existingRecord) await createManagedRecord(files, id, bytes, provenance);
}

export async function rebuildImageIndex(files: ForestFiles) {
  const ids = idsIn(await entries(files, imageMetadataDirectory), ".json");
  const index = new Map<string, { id: UUID; metaPath: string }>();
  const paths = new Set<string>();
  for (const id of ids) {
    let image;
    try { image = await readImageRecord(files, id); } catch { continue; }
    if (image.storage === "user" && (image.deleted || image.available === false)) continue;
    const key = process.platform === "win32" ? image.relativePath.toLowerCase() : image.relativePath;
    if (paths.has(key)) throw new Error("Multiple image metadata records refer to the same file");
    paths.add(key);
    index.set(image.relativePath, { id, metaPath: metadataPath(id) });
  }
  const content = JSON.stringify(Object.fromEntries(index), null, 2) + "\n";
  try { if ((await files.read(indexPath)).toString("utf8") === content) return; }
  catch (error) { if (!missing(error)) throw error; }
  await files.write(indexPath, content);
}

export async function prepareManagedImages(files: ForestFiles) {
  await files.directory(imageStoreDirectory);
  await files.directory(imageMetadataDirectory);
  for (const id of idsIn(await entries(files, legacyDirectory), ".png")) {
    await publish(files, id, await files.read(`${legacyDirectory}/${id}.png`));
  }
  // A crash after publishing PNG bytes leaves their UUID available for metadata recovery.
  for (const id of idsIn(await entries(files, imageStoreDirectory), ".png")) {
    try { await managedRecord(files, id); }
    catch (error) {
      if (!missing(error)) throw error;
      const bytes = await files.read(managedImagePath(id));
      assertPng(bytes);
      await createManagedRecord(files, id, bytes);
    }
  }
  await rebuildImageIndex(files);
}

export async function readManagedScreenshot(files: ForestFiles, value: string) {
  const image = await managedRecord(files, parseUuid(value));
  const bytes = await files.read(image.relativePath);
  if (screenshotRevision(bytes) !== image.revision) throw new Error("Managed screenshot content no longer matches its saved revision");
  return bytes;
}

export async function explorerManagedImages(files: ForestFiles) {
  const ids = idsIn(await entries(files, imageMetadataDirectory), ".json");
  const images: ImageRecord[] = [];
  for (const id of ids) {
    try {
      const image = await readImageRecord(files, id);
      if (image.storage === "managed" && (image.explorerVisible === true || image.parent)) {
        await readManagedScreenshot(files, id);
        images.push(image);
      }
    } catch { continue; }
  }
  return images;
}

export async function writeImageRecord(files: ForestFiles, image: ImageRecord) {
  await files.write(metadataPath(image.id), JSON.stringify(image, null, 2) + "\n");
}

export async function saveManagedScreenshot(files: ForestFiles, id: UUID, png: Uint8Array, provenance?: ImageProvenance) {
  await publish(files, id, Buffer.from(png), provenance);
  await rebuildImageIndex(files);
}

export async function discardInterruptedScreenshot(files: ForestFiles, id: UUID, bytes: Buffer) {
  const image = await readImageRecord(files, id).catch(error => { if (!missing(error)) throw error; });
  if (image && (image.storage !== "managed" || image.revision !== screenshotRevision(bytes) || image.explorerVisible || image.parent)) return;
  const path = managedImagePath(id);
  const saved = await files.read(path).catch(error => { if (!missing(error)) throw error; });
  if (saved && !saved.equals(bytes)) return;
  if (image) await files.remove(metadataPath(id));
  if (saved) await files.remove(path);
  if (image || saved) await rebuildImageIndex(files);
}
