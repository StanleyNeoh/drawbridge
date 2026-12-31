// The Forest engine uses this subset of file operations. A browser library
// uses IndexedDB. A desktop mount goes through a directory capability in Rust.
import { basename, dirname, join } from "node:path";
import { disk, fileError, mounted, type FileInfo } from "./runtime";
import * as volume from "./volume";

const asBlob = (bytes: string | Uint8Array, type = "") =>
  new Blob([typeof bytes === "string" ? bytes : new Uint8Array(bytes)], { type });

function kinds(kind: FileInfo["kind"]) {
  return {
    isDirectory: () => kind === "directory",
    isFile: () => kind === "file",
    isSymbolicLink: () => kind === "link",
  };
}

function stats(data: FileInfo, options?: { bigint?: boolean }) {
  const value = (number: string | number) => options?.bigint ? BigInt(number) : Number(number);
  return {
    ...kinds(data.kind), size: value(data.size), mode: value(data.mode), dev: value(data.dev),
    ino: value(data.ino), nlink: value(data.nlink), uid: value(data.uid), gid: value(data.gid),
    mtimeNs: value(data.mtimeNs), ctimeNs: value(data.ctimeNs),
    mtimeMs: Number(data.mtimeNs) / 1e6, ctimeMs: Number(data.ctimeNs) / 1e6,
  };
}

async function info(path: string): Promise<FileInfo> {
  return mounted(path) ? disk<FileInfo>("stat", path) : volume.metadata(volume.getEntry(path));
}

export async function lstat(path: string, options?: { bigint?: boolean }) {
  return stats(await info(path), options);
}
export const stat = lstat;

export async function realpath(path: string) {
  // The mount is an opaque handle. Rust refuses symlink traversal at each
  // operation and never sends physical parent paths to the webview.
  if (mounted(path)) await disk("validate", path);
  else volume.getEntry(path);
  return path;
}

export async function access(path: string, mode = 0) {
  if (mounted(path)) return disk("access", path, { mode });
  volume.getEntry(path);
}

export async function readdir(path: string, options?: { withFileTypes?: boolean }) {
  const rows = mounted(path)
    ? await disk<{ name: string; kind: FileInfo["kind"] }[]>("list", path)
    : volume.children(path).map(item => ({ name: basename(item.path), kind: volume.metadata(item).kind }));
  return options?.withFileTypes ? rows.map(item => ({ name: item.name, ...kinds(item.kind) })) : rows.map(item => item.name);
}

export async function mkdir(path: string, options?: { recursive?: boolean }) {
  if (mounted(path)) return disk(options?.recursive ? "mkdirs" : "mkdir", path);
  if (options?.recursive) {
    try {
      if (volume.getEntry(path).data) throw fileError("ENOTDIR", "Expected a directory.");
      return;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      if (dirname(path) !== path) await mkdir(dirname(path), options);
    }
  }
  try { await volume.create(path); }
  catch (error) {
    if (!options?.recursive || (error as NodeJS.ErrnoException).code !== "EEXIST" || volume.getEntry(path).data) throw error;
  }
}

export async function rename(path: string, to: string) {
  if (mounted(path)) return disk("rename", path, { to });
  if (mounted(to)) throw fileError("EXDEV", "Cannot move across volumes.");
  return volume.move(path, to, false);
}

export async function link(path: string, to: string) {
  if (mounted(path)) return disk("link", path, { to });
  if (mounted(to)) throw fileError("EXDEV", "Cannot link across volumes.");
  return volume.move(path, to, true);
}

export async function rm(path: string, options?: { force?: boolean; recursive?: boolean }) {
  try {
    if (mounted(path)) await disk(options?.recursive ? "rmtree" : "unlink", path);
    else await volume.remove(path, options?.recursive);
  } catch (error) {
    if (!options?.force || (error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
}
export const unlink = (path: string) => rm(path);

export async function open(path: string, flags: "r" | "wx", mode = 0o600) {
  const create = flags === "wx";
  const external = mounted(path);
  if (create) {
    if (external) await disk("create", path, { mode });
    else await volume.create(path, new Blob(), mode);
  }
  const original = external ? undefined : volume.getEntry(path);
  const data = original ? volume.metadata(original) : await info(path);
  if (data.kind !== "file") throw fileError("EINVAL", "Expected a regular file.");
  const identity = data.dev + ":" + data.ino;
  let position = 0;
  let bytes: Buffer | undefined;
  let closed = false;
  let dirty = false;
  let owner = data.uid + ":" + data.gid;
  function ensureOpen() {
    if (closed) throw fileError("EBADF", "File has been closed.");
  }
  async function readBuffer() {
    ensureOpen();
    if (!bytes) {
      bytes = original ? Buffer.from(await original.data!.arrayBuffer())
        : Buffer.from(await disk<ArrayBuffer>("read", path, { identity }));
    }
    return bytes;
  }
  async function sync() {
    ensureOpen();
    if (!dirty || !bytes) return;
    if (original) await volume.write(path, original, asBlob(bytes), mode);
    else await disk("write", path, { identity: identity + ":" + owner, value: bytes.toString("base64"), mode });
    dirty = false;
  }
  return {
    async stat(options?: { bigint?: boolean }) { ensureOpen(); return stats(data, options); },
    async readFile(encoding?: "utf8") {
      const value = await readBuffer();
      return encoding ? value.toString(encoding) : value;
    },
    async read(target: Uint8Array) {
      const value = await readBuffer();
      const chunk = value.subarray(position, position + target.length);
      target.set(chunk);
      position += chunk.byteLength;
      return { bytesRead: chunk.byteLength };
    },
    async writeFile(value: string | Uint8Array) {
      ensureOpen();
      if (!create) throw fileError("EBADF", "File was opened for reading.");
      bytes = typeof value === "string" ? Buffer.from(value) : Buffer.from(value);
      dirty = true;
    },
    async chmod(permissions: number) { ensureOpen(); mode = permissions; },
    async chown(uid: number, gid: number) { ensureOpen(); owner = uid + ":" + gid; },
    sync,
    async close() {
      if (closed) return;
      closed = true;
      bytes = undefined;
    },
  };
}

export async function readFile(path: string, encoding?: "utf8") {
  const file = await open(path, "r");
  try { return await file.readFile(encoding); }
  finally { await file.close(); }
}

export async function writeFile(path: string, value: string | Uint8Array) {
  if (mounted(path)) return disk("stage", path, { value: Buffer.from(value as Uint8Array).toString("base64") });
  await volume.create(path, asBlob(value), 0o600, false);
}

export function copyFile(from: string, to: string) {
  const data = volume.getEntry(from).data;
  if (!data) throw fileError("EISDIR", "Cannot copy a directory as a file.");
  return volume.create(to, data);
}

async function cp(from: string, to: string) {
  if (volume.getEntry(from).data) { await copyFile(from, to); return; }
  await mkdir(to);
  for (const item of volume.children(from)) await cp(item.path, join(to, basename(item.path)));
}

export const constants = { W_OK: 2, COPYFILE_EXCL: 1 };

export async function openAsBlob(path: string, options?: { type?: string }) {
  const file = await readFile(path);
  return asBlob(file, options?.type);
}

// Only the provider preferences and the simulated Provider Store use the
// synchronous profile API. Real user documents never enter localStorage.
const key = (path: string) => {
  if (!/^\/profile\/(provider|mock-files)\.json(\.tmp)?$/.test(path)) throw fileError("EINVAL", "Invalid profile key.");
  return "drawbridge:" + path;
};
const staged = new Map<string, string>();

export function readFileSync(path: string) {
  const value = localStorage.getItem(key(path));
  if (value === null) throw fileError("ENOENT", "Missing profile setting.");
  return value;
}

export function writeFileSync(path: string, data: string) {
  staged.set(key(path), data);
}

export function renameSync(path: string, to: string) {
  const value = staged.get(key(path));
  if (value === undefined) throw fileError("ENOENT", "No staged setting.");
  localStorage.setItem(key(to), value);
  staged.delete(key(path));
}

export default { access, mkdir, lstat, stat, realpath, readdir, open, rename, link, unlink, rm, readFile, writeFile,
  cp, copyFile, constants, openAsBlob, readFileSync, writeFileSync, renameSync };
