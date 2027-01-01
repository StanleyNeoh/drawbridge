import { requireSupportedManifest } from "../shared/forest-format";
import { parseDocumentRevision, parseForestNodeRef, parseResourceRef, parseUuid, type ForestManifest, type ResourceRecord } from "../shared/forest-contracts";
import { backupPathFor, ForestFiles, missing } from "./files";
import { json, readJson } from "./forest-writes";
import { anchor, checkPdfSourceContext, manifest } from "./records";

export const resourceKinds = ["pdf", "markdown"] as const;
export const resourceDirectory = (kind: ResourceRecord["kind"]) => `.meta/${kind}`;
export const resourceMetadataPath = (kind: ResourceRecord["kind"], id: string) => `${resourceDirectory(kind)}/${parseUuid(id)}.json`;

export const backupDirectory = ".meta/file-backups";
const backupPath = (kind: string, id: string) => backupDirectory + "/" + kind + "-" + parseUuid(id) + ".bak";

export class ResourceReadError extends Error {
  readonly code?: string;
  constructor(path: string, cause: unknown) {
    const code = (cause as NodeJS.ErrnoException)?.code;
    const issue = code ? code + " — " + (cause as Error).message : (cause as Error).message;
    super("Cannot read " + path + ". " + issue, { cause });
    this.code = code;
  }
}

function parseMetadata(record: unknown, kind: ResourceRecord["kind"], id: ResourceRecord["resourceId"]): ResourceRecord {
  const ref = parseResourceRef(record);
  if (ref.kind !== kind || ref.resourceId !== id || !record || typeof record !== "object"
    || !("revision" in record) || !("version" in record) || record.version !== 1) {
    throw new Error("Forest metadata does not match the resource reference");
  }
  if ("sourceContext" in record) {
    if (kind !== "pdf") throw new Error("Unexpected PDF settings");
    checkPdfSourceContext(record.sourceContext);
  }
  if ("deleted" in record && record.deleted !== true) throw new Error("Invalid deletion marker");
  return { ...ref, revision: parseDocumentRevision(record.revision),
    ...("parent" in record && record.parent !== undefined && { parent: parseForestNodeRef(record.parent) }),
    ...("anchor" in record && record.anchor !== undefined && { anchor: anchor(record.anchor) }),
    ...("title" in record && typeof record.title === "string" && { title: record.title }),
    ...("sourceContext" in record && { sourceContext: record.sourceContext as ResourceRecord["sourceContext"] }),
    ...("deleted" in record && record.deleted === true ? { deleted: true as const } : {}) };
}

export async function readResourceMetadata(files: ForestFiles, kind: ResourceRecord["kind"], id: ResourceRecord["resourceId"]) {
  return parseMetadata(await readJson(files, resourceMetadataPath(kind, id)), kind, id);
}

function resourceEntry(entry: unknown) {
  if (!entry || typeof entry !== "object" || Object.keys(entry).length !== 2 || !("kind" in entry) || !("resourceId" in entry)
    || (entry.kind !== "pdf" && entry.kind !== "markdown")) throw new Error("Invalid forest resource reference");
  return { kind: entry.kind, resourceId: parseUuid(entry.resourceId) } as const;
}

// An edit changes a single authoritative record. Validate membership in the index
// without resolving every unrelated record or rewriting the unchanged index.
export async function indexedResource(files: ForestFiles, value: unknown, id: ResourceRecord["resourceId"]) {
  requireSupportedManifest(value);
  if (!("resources" in value) || !Array.isArray(value.resources)) throw new Error("Invalid forest resource index");
  const matches = value.resources.map(resourceEntry).filter(file => file.resourceId === id);
  if (matches.length > 1) throw new Error("Duplicate Forest Node ID");
  if (matches.length) return readResourceMetadata(files, matches[0].kind, id);
}

async function loadRecord(files: ForestFiles, { kind, resourceId: id }: ReturnType<typeof resourceEntry>,
  recover?: (warning: string) => void) {
  const path = resourceMetadataPath(kind, id);
  const backup = backupPath(kind, id);
  try {
    let bytes: Buffer | undefined;
    try { bytes = await files.read(path); }
    catch (error) { if (!recover || !missing(error)) throw error; }
    let record;
    if (bytes) {
      try { record = JSON.parse(bytes.toString("utf8")); }
      catch (error) { if (!recover) throw error; }
      if (record && typeof record === "object" && "version" in record && record.version !== 1)
        throw new Error("Unsupported Forest Node version. Use its matching application version.");
    }
    let resource;
    try { resource = parseMetadata(record, kind, id); }
    catch (error) {
      if (!recover) throw error;
      const saved = await files.read(backup).catch(reason => {
        if (!missing(reason)) throw reason;
        throw new Error("No recovery copy is available. Restore this individual record from a Forest backup.");
      });
      resource = parseMetadata(JSON.parse(saved.toString("utf8")), kind, id);
      const damaged = bytes && backupPathFor(backup, bytes);
      if (damaged && bytes) await files.preserveBackup(damaged, bytes);
      await files.write(path, saved, { createOnly: !bytes, beforeCommit: async () => {
        if (bytes && !bytes.equals(await files.read(path))) throw new Error("Record changed during recovery.");
      } });
      recover("Restored " + path + " from its recovery copy." + (damaged ? " Original saved at " + damaged + "." : ""));
      return resource;
    }
    if (recover && bytes) await writeChanged(files, backup, bytes.toString("utf8"));
    return resource;
  } catch (error) {
    // An unreadable reference is independent of either copy of the manifest.
    throw new ResourceReadError(path, error);
  }
}

export async function writeChanged(files: ForestFiles, path: string, data: string) {
  try { if ((await files.read(path)).toString("utf8") === data) return; }
  catch (error) { if (!missing(error)) throw error; }
  await files.write(path, data);
}

export function readStorageManifest(files: ForestFiles, value: unknown, recover?: (warning: string) => void) {
  return resolveManifest(value, entry => loadRecord(files, entry, recover));
}

// Validate an incoming version using only the files it contains. A backup in
// the current working copy cannot establish that a Git tree is complete.
export function inspectStorageManifest(value: unknown, read: (path: string) => Promise<unknown>) {
  return resolveManifest(value, async ({ kind, resourceId }) => {
    const path = resourceMetadataPath(kind, resourceId);
    try { return parseMetadata(await read(path), kind, resourceId); }
    catch (error) { throw new ResourceReadError(path, error); }
  });
}

async function resolveManifest(value: unknown, load: (entry: ReturnType<typeof resourceEntry>) => Promise<ResourceRecord>) {
  requireSupportedManifest(value);
  if (!("resources" in value) || !Array.isArray(value.resources)) throw new Error("Invalid forest resource index");
  const entries = value.resources.map(resourceEntry);
  const resources: ResourceRecord[] = [];
  for (let first = 0; first < entries.length; first += 8) {
    const batch = await Promise.allSettled(entries.slice(first, first + 8).map(load));
    for (const result of batch) {
      if (result.status === "rejected") throw result.reason;
      resources.push(result.value);
    }
  }
  return manifest({ ...value, resources });
}

export async function writeResourceMetadata(files: ForestFiles, resource: ResourceRecord, detachManagedMarkdown = false) {
  const path = resourceMetadataPath(resource.kind, resource.resourceId);
  let additional: object = {};
  let original: string | undefined;
  try {
    original = (await files.read(path)).toString("utf8");
    const previous = JSON.parse(original);
    if (previous && typeof previous === "object" && "resourceId" in previous && previous.resourceId === resource.resourceId) {
      additional = previous;
    }
  } catch (error) { if (!missing(error)) throw error; }
  const data = json({ ...additional, version: 1, ...resource, deleted: resource.deleted,
    sourceContext: resource.sourceContext, parent: resource.parent, anchor: resource.anchor,
    ...(detachManagedMarkdown ? { note: undefined } : {}) });
  if (original !== data) await files.write(path, data);
  await writeChanged(files, backupPath(resource.kind, resource.resourceId), data);
}

export async function writeStorageManifest(files: ForestFiles, forest: ForestManifest) {
  await Promise.all(resourceKinds.map(kind => files.directory(resourceDirectory(kind))));
  for (let first = 0; first < forest.resources.length; first += 8) {
    const writes = await Promise.allSettled(forest.resources.slice(first, first + 8).map(resource => writeResourceMetadata(files, resource)));
    for (const write of writes) if (write.status === "rejected") throw write.reason;
  }
  const resources = forest.resources.map(({ resourceId, kind }) => ({ resourceId, kind }));
  return json({ ...forest, resources });
}
