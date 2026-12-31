import { unzipSync, ZipPassThrough, zipSync } from "fflate";
import { fileName, makeDocument, manifest, MAX_BYTES, MAX_FILES, type Forest } from "./forest.ts";

const manifestPath = ".meta/forest.json";
const sizeError = "This Forest exceeds the 32 MiB preview limit.";

// A stored ZIP keeps the source bytes intact and lets the reader bound the
// entire allocation before extraction. Filenames are never passed to the OS.
export function pack(forest: Forest) {
  const metadata = manifest.parse({
    ...forest,
    files: forest.files.map(({ id, name, kind }) => ({ id, name, kind })),
  });
  const files: Record<string, Uint8Array> = Object.create(null);
  files[manifestPath] = new TextEncoder().encode(JSON.stringify(metadata, null, 2));
  let size = files[manifestPath].length;
  for (const item of forest.files) {
    size += item.bytes.length;
    files[item.name] = item.bytes;
  }
  if (size > MAX_BYTES) throw new Error(sizeError);
  const bytes = zipSync(files, { level: 0 });
  if (bytes.length > MAX_BYTES) throw new Error(sizeError);
  return bytes;
}

// unzipSync reads the directory but does not check CRCs. Our stored ZIPs
// have sequential local headers and no trailing data descriptors. Check
// each source before it can replace a user's current working copy.
function verifyFiles(bytes: Uint8Array, entries: Record<string, Uint8Array>) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let offset = 0;
  for (const [name, data] of Object.entries(entries)) {
    const nameStart = offset + 30;
    const nameEnd = nameStart + view.getUint16(offset + 26, true);
    const dataStart = nameEnd + view.getUint16(offset + 28, true);
    const checksum = new ZipPassThrough(name);
    checksum.ondata = () => {};
    checksum.push(data, true);
    if (view.getUint32(offset, true) !== 0x04034b50 ||
        view.getUint32(offset + 14, true) !== (checksum.crc >>> 0) ||
        view.getUint32(offset + 18, true) !== data.length ||
        decoder.decode(bytes.subarray(nameStart, nameEnd)) !== name) {
      throw new Error("A Forest file is damaged.");
    }
    offset = dataStart + data.length;
  }
}

export function unpack(bytes: Uint8Array): Forest {
  if (bytes.length > MAX_BYTES) throw new Error(sizeError);
  const names = new Set<string>();
  let total = 0;
  const entries = unzipSync(bytes, {
    filter(entry) {
      total += entry.originalSize;
      if (entry.compression !== 0 || entry.size !== entry.originalSize || total > MAX_BYTES ||
          names.size >= MAX_FILES + 1 || names.has(entry.name) ||
          (entry.name !== manifestPath && (!fileName.safeParse(entry.name).success || !entry.name.includes(".")))) {
        throw new Error("Invalid Drawbridge archive entry.");
      }
      names.add(entry.name);
      return true;
    },
  });
  if (!entries[manifestPath]) throw new Error("This archive has no Forest manifest.");
  verifyFiles(bytes, entries);
  const raw = new TextDecoder("utf-8", { fatal: true }).decode(entries[manifestPath]);
  const metadata = manifest.parse(JSON.parse(raw));
  if (names.size !== metadata.files.length + 1) throw new Error("Unexpected Forest files.");
  const files = metadata.files.map(info => {
    if (!names.has(info.name)) throw new Error("Missing Forest file.");
    return makeDocument(info.name, entries[info.name], info.id);
  });
  return { ...metadata, files };
}
