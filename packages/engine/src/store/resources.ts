import { randomUUID } from "node:crypto";
import { parseUuid, type ResourceRecord } from "../shared/forest-contracts";

export type ObservedResource = Omit<ResourceRecord, "resourceId">;
const key = (path: string) => process.platform === "win32" ? path.toLowerCase() : path;

function grouped<T>(items: T[], by: (item: T) => string) {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const id = by(item);
    const group = groups.get(id);
    if (group) group.push(item);
    else groups.set(id, [item]);
  }
  return groups;
}

// Old records stay in the manifest so that a replacement at a former path cannot inherit
// annotations. Moving an original PDF back can restore it even after several replacements.
export function reconcile(resources: ResourceRecord[], files: ObservedResource[], warnings: string[], pendingMove: (path: string) => boolean) {
  const active = resources.filter(record => !record.deleted && !pendingMove(record.relativePath));
  const previousPaths = grouped(active, item => key(item.relativePath));
  const matched = new Set<ResourceRecord>();
  const unmatched: ObservedResource[] = [];
  let changed = false;
  for (const file of files) {
    const existing = previousPaths.get(key(file.relativePath))?.find(record =>
      record.kind === file.kind && (file.kind === "markdown" || file.revision === record.revision));
    if (!existing) { unmatched.push(file); continue; }
    if (existing.revision !== file.revision || existing.relativePath !== file.relativePath) {
      Object.assign(existing, file);
      changed = true;
    }
    matched.add(existing);
  }
  const old = grouped(active.filter(record => record.kind === "pdf" && !matched.has(record)), item => item.revision);
  const copies = grouped(files.filter(file => file.kind === "pdf"), item => item.revision);
  for (const [revision, former] of old) {
    if ((copies.get(revision)?.length ?? 0) > 1 || (copies.has(revision) && former.length > 1)) {
      warnings.push(`Multiple PDFs match the saved identity of ${former.map(item => item.relativePath).join(", ")}. Its source links remain unavailable.`);
    }
  }
  for (const file of unmatched) {
    const candidates = old.get(file.revision);
    if (file.kind === "pdf" && candidates?.length === 1 && copies.get(file.revision)?.length === 1) {
      const record = candidates[0];
      record.relativePath = file.relativePath;
      matched.add(record);
    } else {
      const record = { ...file, resourceId: parseUuid(randomUUID()) };
      resources.push(record);
      matched.add(record);
    }
    changed = true;
  }
  return { changed, availableResourceIds: [...matched].map(record => record.resourceId) };
}
