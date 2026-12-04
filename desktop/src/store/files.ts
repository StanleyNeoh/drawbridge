import { createHash, randomUUID } from "node:crypto";
import { link, lstat, mkdir, open, readdir, realpath, rename, rm, unlink } from "node:fs/promises";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

export function missing(error: unknown) {
  return (error as NodeJS.ErrnoException)?.code === "ENOENT";
}

export function fileIdentity(stat: { dev: bigint; ino: bigint }) {
  return `${stat.dev}:${stat.ino}`;
}

// Callers supply either a validated resource path or an internally assembled metadata path.
export class ForestFiles {
  constructor(readonly root: string) {}

  private async resolvePath(name: string, allowMissingLeaf = false, allowMoveLink = false) {
    const path = resolve(this.root, name);
    const suffix = relative(this.root, path);
    const parts = suffix.split(sep);
    if (parts.includes("..") || isAbsolute(suffix)) throw new Error("Path outside forest");
    let current = this.root;
    // Check the selected directory too, since it can be replaced after the picker closes.
    for (const part of ["", ...parts.filter(Boolean)]) {
      current = join(current, part);
      let stat;
      try { stat = await lstat(current); } catch (error) {
        if (allowMissingLeaf && current === path && missing(error)) return path;
        throw error;
      }
      if (stat.isSymbolicLink() || (!stat.isDirectory() &&
          (!stat.isFile() || stat.nlink !== 1 && !(allowMoveLink && current === path && stat.nlink === 2)))
        || relative(current, await realpath(current)) !== "") throw new Error("Linked forest path refused");
    }
    return path;
  }

  async directory(name: string) {
    const path = await this.resolvePath(name, true);
    try { await mkdir(path); } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    }
    if (!(await lstat(await this.resolvePath(name))).isDirectory()) throw new Error("Expected a forest directory");
  }

  async entries(name: string) {
    return readdir(await this.resolvePath(name), { withFileTypes: true });
  }

  async stat(name: string) {
    return lstat(await this.resolvePath(name), { bigint: true });
  }

  async createDirectory(name: string) {
    await mkdir(await this.resolvePath(name, true));
  }

  async move(from: string, to: string) {
    const source = await this.resolvePath(from);
    const destination = await this.resolvePath(to, true);
    const caseChange = process.platform === "win32" && source !== destination && source.toLowerCase() === destination.toLowerCase();
    try {
      const existing = await lstat(destination, { bigint: true });
      const original = caseChange ? await lstat(source, { bigint: true }) : undefined;
      if (!original || existing.dev !== original.dev || existing.ino !== original.ino) throw new Error("That destination is occupied");
    } catch (error) { if (!missing(error)) throw error; }
    await rename(source, destination);
  }

  async relocateDetachedFile(from: string, to: string, revision: string, identity?: string) {
    // A journaled hard link claims the destination atomically. If interrupted before
    // unlinking, replay recognizes the exact same entry rather than claiming an occupied name.
    const source = await this.resolvePath(from, true, true);
    async function stat(path: string) {
      try { return await lstat(path, { bigint: true }); }
      catch (error) { if (missing(error)) return undefined; throw error; }
    }
    const original = await stat(source);
    let destination: string;
    try { destination = await this.resolvePath(to, true, true); }
    catch (error) {
      if (missing(error) && original?.isFile() && original.nlink === 1n) return false;
      throw error;
    }
    const existing = await stat(destination);
    async function matches(path: string, expected: NonNullable<typeof original>) {
      if (!expected.isFile() || identity !== undefined && fileIdentity(expected) !== identity) return false;
      const file = await open(path, "r");
      try {
        const actual = await file.stat({ bigint: true });
        if (actual.dev !== expected.dev || actual.ino !== expected.ino || actual.nlink !== expected.nlink) return false;
        const hash = createHash("sha256").update(await file.readFile()).digest("hex");
        return "sha256:" + hash === revision;
      } finally { await file.close(); }
    }
    if (!original) {
      return !!existing && existing.isFile() && existing.nlink === 1n &&
        (identity === undefined ? await matches(destination, existing) : fileIdentity(existing) === identity);
    }
    if (existing) {
      if (original.dev !== existing.dev || original.ino !== existing.ino) return false;
      if (original.nlink !== 2n || existing.nlink !== 2n) throw new Error("The pending move source changed");
      if (identity !== undefined && fileIdentity(original) !== identity) throw new Error("The pending move source changed");
      if (!await matches(source, original)) {
        // An in-place edit reached both names. Roll back the published name
        // while the original still holds the edited bytes.
        await unlink(destination);
        return false;
      }
    } else {
      if (original.nlink !== 1n) throw new Error("The pending move source changed");
      if (!await matches(source, original)) return false;
      try { await link(source, destination); }
      catch (error) { if (missing(error) || (error as NodeJS.ErrnoException).code === "EEXIST") return false; throw error; }
    }
    await unlink(source);
    return true;
  }

  private async readWith<T>(name: string, read: (file: Awaited<ReturnType<typeof open>>) => Promise<T>) {
    const path = await this.resolvePath(name);
    const file = await open(path, "r");
    try {
      const actual = await file.stat({ bigint: true });
      const expected = await lstat(await this.resolvePath(name), { bigint: true });
      if (!actual.isFile() || actual.nlink !== 1n || actual.dev !== expected.dev || actual.ino !== expected.ino) {
        throw new Error("Forest file changed during open");
      }
      return await read(file);
    } finally { await file.close(); }
  }

  read(name: string) { return this.readWith(name, file => file.readFile()); }

  readFirstLine(name: string) {
    return this.readWith(name, async file => {
      const chunks: Buffer[] = [];
      for (;;) {
        const buffer = Buffer.alloc(4096);
        const { bytesRead } = await file.read(buffer);
        const chunk = buffer.subarray(0, bytesRead);
        const newline = chunk.indexOf(10);
        chunks.push(newline < 0 ? chunk : chunk.subarray(0, newline));
        if (!bytesRead || newline >= 0) return Buffer.concat(chunks).toString("utf8");
      }
    });
  }

  async write(name: string, data: string | Uint8Array, options: { createOnly?: boolean; beforeCommit?: () => Promise<void> } = {}) {
    const path = await this.resolvePath(name, true);
    const temporaryName = join(dirname(name), `.drawbridge-${randomUUID()}.tmp`);
    const temporary = await this.resolvePath(temporaryName, true);
    const file = await open(temporary, "wx", 0o600);
    try {
      try {
        await this.resolvePath(temporaryName);
        await file.writeFile(data);
        await file.sync();
      } finally { await file.close(); }
      for (let attempt = 0; ; attempt++) {
        await this.resolvePath(name, true);
        const ready = await this.resolvePath(temporaryName);
        await options.beforeCommit?.();
        if (options.createOnly) {
          // Publishing a hard link creates the name atomically and fails if any entry already occupies it.
          await link(ready, path);
          await unlink(ready);
          return;
        }
        try { await rename(ready, path); return; }
        catch (error) {
          // Windows can reject replacement while a reader briefly holds the existing file open.
          if (process.platform !== "win32" || (error as NodeJS.ErrnoException).code !== "EPERM" || attempt >= 4) throw error;
          await delay(15 * (attempt + 1));
        }
      }
    } finally {
      try { await this.remove(temporaryName); } catch (error) { if (!missing(error)) throw error; }
    }
  }

  async remove(name: string) { await unlink(await this.resolvePath(name)); }

  async removeStagedFolder(name: string) {
    if (!/^\.meta\/delete-folder-[0-9a-f-]{36}\.tmp$/.test(name)) throw new Error("Invalid staged folder path");
    const path = await this.resolvePath(name);
    if (!(await lstat(path)).isDirectory()) throw new Error("Expected a staged folder");
    await rm(path, { recursive: true });
  }
}
