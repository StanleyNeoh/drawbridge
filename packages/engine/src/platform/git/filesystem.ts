import { Buffer } from "buffer";
import type { PromiseFsClient } from "isomorphic-git";
import { archiveLimit, entryLimit, type Tree, validatePath } from "../archives";

// Every Git operation sees a private snapshot rooted here. There is no bridge
// from this filesystem to the app profile, another Forest or the operating system.
export const dir = "/forest";
export const gitdir = dir + "/.git";
export const repositoryPath = (path: string) => path === ".git" || path.startsWith(".git/");

export function privatePath(path: string) {
  return /(^|\/)(\.git|\.ssh|\.gnupg|\.env(?:\..*)?|\.netrc|\.npmrc|\.git-credentials|\.drawbridge-.*\.tmp)(\/|$)/i.test(path)
    || /^\.meta\/(provider-traffic|file-backups)(\/|$)/i.test(path)
    || /^\.meta\/(links\.json|[^/]+\/index\.json|.*\.(?:bak|pending\.json|tmp))(\/|$)/i.test(path)
    || /\.[a-f0-9]{64}\.bak$/i.test(path);
}

// Also reject names that can alias a control directory on disk. Tree entries
// must be single components, even when they come from a Git server.
export function checkName(name: string) {
  if (!name || /[\\/<>:"|?*\x00-\x1f\x7f]|[. ]$/.test(name) ||
      /^(?:\.git|git~\d+|\.gitmodules|con|nul|prn|aux|com\d|lpt\d)(?:$|\.)/i.test(name) ||
      /[\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/.test(name)) {
    throw new Error("Unsupported Git path component: " + JSON.stringify(name));
  }
}

export function checkTracked(path: string) {
  validatePath(path);
  for (const part of path.split("/")) checkName(part);
  if (privatePath(path)) throw new Error("This file is reserved for local use: " + path);
  return path;
}

export function checkSize(files: Tree) {
  let size = 0;
  for (const data of files.values()) size += data?.size ?? 0;
  if (files.size > entryLimit || size > archiveLimit) throw new Error("This repository exceeds 20,000 entries or 512 MiB including Git history.");
}

function failure(code: string, path: string) {
  return Object.assign(new Error(code + ": " + path), { code });
}

export function gitWorkspace(source: Tree) {
  const files = new Map(source);
  if (files.get(".git")) throw new Error("Linked Git worktrees are not supported. Open the main Forest folder.");
  const children = new Map<string, Set<string>>();
  const parent = (key: string) => key.slice(0, Math.max(key.lastIndexOf("/"), 0));
  const name = (key: string) => key.slice(key.lastIndexOf("/") + 1);
  function index(key: string) {
    const directory = parent(key);
    if (!children.has(directory)) children.set(directory, new Set());
    children.get(directory)!.add(name(key));
  }
  for (const path of files.keys()) {
    if (!repositoryPath(path) && privatePath(path)) continue;
    index(path);
  }

  function relative(path: string, write = false) {
    const key = path === dir || path === dir + "/" ? "" : path.slice(dir.length + 1).split("/").filter(part => part && part !== ".").join("/");
    if (path !== dir && !path.startsWith(dir + "/")) throw failure("EACCES", path);
    if (key) validatePath(key);
    if (write && (!repositoryPath(key) || /^\.git\/(hooks|modules|worktrees)\//i.test(key))) throw failure("EACCES", path);
    if (!repositoryPath(key) && privatePath(key)) throw failure("ENOENT", path);
    return key;
  }

  function get(path: string) {
    const key = relative(path);
    if (key && !files.has(key)) throw failure("ENOENT", path);
    return files.get(key);
  }

  // Never rely on a size + mtime match for a file from a different snapshot.
  const stamp = new Date();
  async function stat(path: string) {
    const data = get(path);
    return { isFile: () => !!data, isDirectory: () => !data, isSymbolicLink: () => false,
      mtime: stamp, ctime: stamp, mtimeMs: stamp.getTime(), ctimeMs: stamp.getTime(),
      dev: 1, ino: 0, nlink: 1, uid: 0, gid: 0, mode: data ? 0o100644 : 0o040755, size: data?.size ?? 0 };
  }

  function put(path: string, data?: Blob) {
    const key = relative(path, true);
    if (parent(key) && !files.has(parent(key))) throw failure("ENOENT", path);
    if (files.get(parent(key))) throw failure("ENOTDIR", path);
    if (files.has(key) && !data) throw failure("EEXIST", path);
    if (files.has(key) && !files.get(key)) throw failure("EISDIR", path);
    files.set(key, data);
    index(key);
  }
  function remove(path: string, folder: boolean) {
    const key = relative(path, true);
    if (!!get(path) === folder) throw failure(folder ? "ENOTDIR" : "EISDIR", path);
    if (children.get(key)?.size) throw failure("ENOTEMPTY", path);
    children.get(parent(key))?.delete(name(key));
    files.delete(key);
  }
  const fs: PromiseFsClient = {
    promises: {
      stat, lstat: stat,
      async readFile(path: string, options?: string | { encoding?: string }) {
        const data = get(path);
        if (!data) throw failure("EISDIR", path);
        const encoding = typeof options === "string" ? options : options?.encoding;
        const bytes = Buffer.from(await data.arrayBuffer());
        return encoding ? bytes.toString(encoding as BufferEncoding) : bytes;
      },
      async readdir(path: string) {
        if (get(path)) throw failure("ENOTDIR", path);
        return [...(children.get(relative(path)) ?? [])];
      },
      async writeFile(path: string, data: string | Uint8Array) {
        put(path, new Blob([typeof data === "string" ? data : new Uint8Array(data)]));
      },
      async mkdir(path: string) {
        if (path === dir || path === "/") throw failure("EEXIST", path);
        put(path);
      },
      async rmdir(path: string) { remove(path, true); },
      async unlink(path: string) { remove(path, false); },
      async readlink(path: string) { throw failure("EINVAL", path); },
      async symlink() { throw new Error("Links are not supported in a Forest."); },
    },
  };
  return { files, fs, dir, gitdir, cache: {} };
}
export type GitWorkspace = ReturnType<typeof gitWorkspace>;
