import { parseDocumentRevision, parseForestNodeRef, parseResourceRef, parseUuid, type ForestManifestV1, type ResourceRecord } from "../shared/forest-contracts";
import { ForestFiles, missing } from "./files";
import { anchor, manifest } from "./records";

export const storageVersion = 2;
const kinds = ["pdf", "markdown"] as const;
const directory = (kind: ResourceRecord["kind"]) => `.meta/${kind}`;
const metadata = (kind: ResourceRecord["kind"], id: string) => `${directory(kind)}/${parseUuid(id)}.json`;
const json = (value: unknown) => JSON.stringify(value, null, 2) + "\n";

async function readJson(files: ForestFiles, path: string) {
  return JSON.parse((await files.read(path)).toString("utf8")) as unknown;
}

export async function readResourceMetadata(files: ForestFiles, kind: ResourceRecord["kind"], id: ResourceRecord["resourceId"]) {
  const record = await readJson(files, metadata(kind, id));
  const ref = parseResourceRef(record);
  if (ref.kind !== kind || ref.resourceId !== id || !record || typeof record !== "object"
    || !("revision" in record) || !("version" in record) || record.version !== 1) {
    throw new Error("Forest metadata does not match the resource reference");
  }
  return { ...ref, revision: parseDocumentRevision(record.revision),
    ...("parent" in record && record.parent !== undefined && { parent: parseForestNodeRef(record.parent) }),
    ...("anchor" in record && record.anchor !== undefined && { anchor: anchor(record.anchor) }),
    ...("title" in record && typeof record.title === "string" && { title: record.title }),
    ...("sourceContext" in record && { sourceContext: record.sourceContext }),
    ...("deleted" in record && record.deleted === true ? { deleted: true as const } : {}) };
}

export async function writeChanged(files: ForestFiles, path: string, data: string) {
  try { if ((await files.read(path)).toString("utf8") === data) return; }
  catch (error) { if (!missing(error)) throw error; }
  await files.write(path, data);
}

export async function readStorageManifest(files: ForestFiles, value: unknown) {
  if (!value || typeof value !== "object" || !("version" in value) || value.version !== storageVersion) {
    return { ...manifest(value), needsStorageUpgrade: true };
  }
  if (!("resources" in value) || !Array.isArray(value.resources)) throw new Error("Invalid forest resource index");
  const resources = await Promise.all(value.resources.map(async (entry: unknown) => {
    if (!entry || typeof entry !== "object" || !("kind" in entry) || !("resourceId" in entry)
      || (entry.kind !== "pdf" && entry.kind !== "markdown")) throw new Error("Invalid forest resource reference");
    return readResourceMetadata(files, entry.kind, parseUuid(entry.resourceId));
  }));
  return { ...manifest({ ...value, version: 1, resources }), needsStorageUpgrade: false };
}

export async function rebuildResourceIndexes(files: ForestFiles, resources: ResourceRecord[]) {
  for (const kind of kinds) {
    const index = new Map<string, { id: string; metaPath: string }>();
    for (const resource of resources) {
      if (!resource.deleted && resource.kind === kind) {
        index.set(resource.relativePath, { id: resource.resourceId, metaPath: metadata(kind, resource.resourceId) });
      }
    }
    const ordered = Array.from(index).sort(([left], [right]) => left.localeCompare(right));
    await writeChanged(files, `${directory(kind)}/index.json`, json(Object.fromEntries(ordered)));
  }
}

export async function writeResourceMetadata(files: ForestFiles, resource: ResourceRecord, detachManagedMarkdown = false) {
  const path = metadata(resource.kind, resource.resourceId);
  let additional: object = {};
  try {
    const previous = await readJson(files, path);
    if (previous && typeof previous === "object" && "resourceId" in previous && previous.resourceId === resource.resourceId) {
      additional = previous;
    }
  } catch (error) { if (!missing(error)) throw error; }
  await writeChanged(files, path, json({ ...additional, version: 1, ...resource, deleted: resource.deleted,
    sourceContext: resource.sourceContext, parent: resource.parent, anchor: resource.anchor,
    ...(detachManagedMarkdown ? { note: undefined } : {}) }));
}

export async function writeStorageManifest(files: ForestFiles, forest: ForestManifestV1) {
  await Promise.all(kinds.map(kind => files.directory(directory(kind))));
  for (let first = 0; first < forest.resources.length; first += 8) {
    const writes = await Promise.allSettled(forest.resources.slice(first, first + 8).map(resource => writeResourceMetadata(files, resource)));
    for (const write of writes) if (write.status === "rejected") throw write.reason;
  }
  const resources = forest.resources.map(({ resourceId, kind }) => ({ resourceId, kind }));
  return json({ ...forest, version: storageVersion, resources });
}
