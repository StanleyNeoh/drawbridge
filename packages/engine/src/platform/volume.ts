import { basename, dirname } from "node:path";
import { commitWrites, database, readEntry, storeEntries, type Entry } from "./database";
import { fileError, mounted, type FileInfo } from "./runtime";

// Persist a group of related directory entries in one transaction. Blobs are
// read on demand so opening a library doesn't read every PDF into memory.
const entries = new Map<string, Entry>();
let pending = Promise.resolve();
const prefix = (directory: string) => directory === "/" ? "/" : directory + "/";
const within = (path: string, root: string) => path === root || path.startsWith(prefix(root));

function inode() {
  const bytes = crypto.getRandomValues(new Uint32Array(2));
  return ((BigInt(bytes[0]) << 32n) | BigInt(bytes[1])).toString();
}

export function entry(path: string, data?: Blob, mode = data ? 0o600 : 0o700): Entry {
  return { path, inode: inode(), links: 1, time: Date.now(), data, mode };
}

export function getEntry(path: string) {
  const item = entries.get(path);
  if (!item) throw fileError("ENOENT", "Missing file or directory: " + path);
  return item;
}

function validateParent(path: string) {
  if (getEntry(dirname(path)).data) throw fileError("ENOTDIR", "Expected a directory.");
}

export function metadata(item: Entry): FileInfo {
  const stamp = String(BigInt(item.time) * 1000000n);
  return {
    dev: "1", ino: item.inode, kind: item.data ? "file" : "directory", nlink: item.links,
    size: item.data?.size ?? 0, mtimeNs: stamp, ctimeNs: stamp, mode: item.mode, uid: 0, gid: 0,
  };
}

function queued<T>(operation: () => Promise<T>) {
  const next = pending.then(operation);
  pending = next.then(() => {}, () => {});
  return next;
}

function subtree(root: string) {
  return Array.from(entries.values()).filter(item => within(item.path, root));
}

export function children(path: string) {
  if (getEntry(path).data) throw fileError("ENOTDIR", "Expected a directory.");
  return [...entries.values()].filter(item => item.path !== path && dirname(item.path) === path)
    .sort((a, b) => basename(a.path).localeCompare(basename(b.path)));
}

// A remote editing session owns only memory. Its entries, including Store
// upgrades, must never reach the device library or survive closing the session.
const remote = new Map<string, () => void>();
export const remotePath = (path: string) => path.startsWith("/remote/");

export function mountRemote(root: string, files: Map<string, Blob | undefined>, changed: () => void) {
  if (!remotePath(root) || root.split("/").length !== 4 || entries.has(root)) {
    throw fileError("EINVAL", "Invalid remote workspace path.");
  }
  const staged = stage(root, files);
  const parent = dirname(root);
  entries.set(parent, entry(parent));
  for (const item of staged) entries.set(item.path, item);
  remote.set(root, changed);
  return () => {
    remote.delete(root);
    for (const item of subtree(parent)) entries.delete(item.path);
  };
}

const opening = new Set<string>();
const durable = ({ path }: Entry) => !remotePath(path) && !path.startsWith("/inbox/") && !path.startsWith("/samples/")
  && !Array.from(opening).some(root => within(path, root));

async function persist(puts: Entry[], deletes: Entry[]) {
  if (!puts.length && !deletes.length) return;
  const rows = await storeEntries(puts);
  const tx = (await database()).transaction("entries", "readwrite");
  await commitWrites(tx, changes => {
    for (const item of deletes) changes.push(tx.store.delete(item.path));
    for (const row of rows) changes.push(tx.store.put(row));
  });
}

async function apply(puts: Entry[], deletes: Entry[] = []) {
  await persist(puts.filter(durable), deletes.filter(durable));
  for (const item of deletes) entries.delete(item.path);
  for (const item of puts) entries.set(item.path, item);
  for (const [root, changed] of remote) {
    if (opening.has(root)) continue;
    const touches = ({ path }: Entry) => within(path, root) && !within(path, root + "/.meta/provider-traffic");
    if (puts.some(touches) || deletes.some(touches)) changed();
  }
}

// Called after acquiring the Forest lock, before publishing a session. Stage
// the seed and Store upgrades in memory, then commit only the changed entries.
// Other Forests (including jobs finishing on the previous one) still persist.
export async function initializeForest<T>(root: string, action: () => Promise<T>) {
  if (mounted(root)) return action();
  const original = await queued(async () => {
    if (opening.has(root)) throw fileError("EBUSY", "Forest is already opening.");
    opening.add(root);
    return new Map(subtree(root).map(item => [item.path, item]));
  });
  try {
    const result = await action();
    await queued(async () => {
      const changed = subtree(root).filter(item => original.get(item.path) !== item);
      const removed = Array.from(original.values()).filter(item => !entries.has(item.path));
      if (!remotePath(root)) await persist(changed, removed);
      opening.delete(root);
    });
    return result;
  } catch (error) {
    await queued(async () => {
      for (const item of subtree(root)) entries.delete(item.path);
      for (const [path, item] of original) entries.set(path, item);
      opening.delete(root);
    });
    throw error;
  }
}

export function reload(root = "/") {
  return queued(async () => {
    const db = await database();
    const first = prefix(root);
    const rows = await db.getAll("entries", IDBKeyRange.bound(first, first.slice(0, -1) + "0", false, true));
    const top = root !== "/" ? await db.get("entries", root) : undefined;
    for (const item of subtree(root)) entries.delete(item.path);
    if (top) entries.set(top.path, readEntry(top));
    for (const item of rows) entries.set(item.path, readEntry(item));
    if (root === "/") {
      for (const path of ["/", "/profile", "/profile/examples", "/libraries", "/inbox", "/samples", "/remote"]) {
        if (!entries.has(path)) entries.set(path, entry(path));
      }
    }
  });
}

// Validate a complete archive before opening its transaction.
export function stage(root: string, files: Map<string, Blob | undefined>) {
  const imported = new Map([[root, entry(root)]]);
  for (const [name, data] of files) {
    const parts = name.split("/");
    let path = root;
    for (let i = 0; i < parts.length; i++) {
      const part = parts[i];
      if (!part || part === ".." || part === "." || /[\\\x00]/.test(part)) throw fileError("EINVAL", "Invalid import path.");
      path += "/" + part;
      const leaf = i + 1 === parts.length;
      const existing = imported.get(path);
      if (existing?.data || (existing && leaf && data)) throw fileError("EINVAL", "Conflicting file and folder names.");
      if (!existing) imported.set(path, entry(path, leaf ? data : undefined));
    }
  }
  return [...imported.values()];
}

export function install(root: string, files: Map<string, Blob | undefined>, replace = false) {
  return queued(async () => {
    validateParent(root);
    const previous = subtree(root);
    if (!replace && previous.some(item => item.path !== root || item.data)) {
      throw fileError("EEXIST", "This Forest already exists.");
    }
    await apply(stage(root, files), previous);
  });
}

export function create(path: string, data?: Blob, mode?: number, exclusive = true) {
  return queued(async () => {
    validateParent(path);
    const old = entries.get(path);
    if (old && exclusive) throw fileError("EEXIST", "Entry already exists.");
    if (old && (!old.data || old.links !== 1)) throw fileError("EPERM", "Expected a regular file.");
    const next = entry(path, data, mode);
    await apply([next]);
    return next;
  });
}

export function write(path: string, original: Entry, data: Blob, mode: number) {
  return queued(async () => {
    const current = getEntry(path);
    if (current.inode !== original.inode || current.links !== 1) throw fileError("ESTALE", "File changed while saving.");
    await apply([{ ...current, time: Date.now(), data, mode }]);
  });
}

export function move(from: string, to: string, link: boolean) {
  return queued(async () => {
    const source = getEntry(from);
    validateParent(to);
    const destination = entries.get(to);
    if (link) {
      if (destination) throw fileError("EEXIST", "Destination is occupied.");
      if (!source.data || source.links !== 1) throw fileError("EPERM", "Expected an unlinked file.");
      await apply([{ ...source, links: 2 }, { ...source, path: to, links: 2 }]);
      return;
    }
    if (from === to) return;
    if (within(to, from) || (destination && (!source.data || !destination.data || destination.links !== 1))) {
      throw fileError("EEXIST", "Destination is occupied.");
    }
    const items = subtree(from);
    await apply(items.map(item => ({ ...item, path: to + item.path.slice(from.length) })), items);
  });
}

export function remove(path: string, recursive = false) {
  return queued(async () => {
    const source = getEntry(path);
    if (!source.data && !recursive) throw fileError("EISDIR", "Expected a file.");
    const removed = subtree(path);
    const linked = new Set(removed.filter(item => item.links > 1).map(item => item.inode));
    const remaining = linked.size ? [...entries.values()].filter(item =>
      !within(item.path, path) && linked.has(item.inode)).map(item => ({ ...item, links: 1 })) : [];
    await apply(remaining, removed);
  });
}

export async function snapshot(root: string) {
  await pending;
  getEntry(root);
  return new Map(subtree(root).filter(item => item.path !== root)
    .map(item => [item.path.slice(root.length + 1), item.data] as const));
}
