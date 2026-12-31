import { createHash, randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { access, link, lstat, mkdir, open, readdir, realpath, rename, rm, unlink } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { parseDocumentRevision, type DocumentRevision } from "../shared/forest-contracts";

declare const filesystemEntryIdentityBrand: unique symbol;
export type FilesystemEntryIdentity = string & { readonly [filesystemEntryIdentityBrand]: true };

export function missing(error: unknown) {
  return (error as NodeJS.ErrnoException)?.code === "ENOENT";
}

export function backupPathFor(path: string, original: Uint8Array) {
  return path + "." + createHash("sha256").update(original).digest("hex") + ".bak";
}

export function filesystemEntryIdentity(stat: { dev: bigint; ino: bigint }): FilesystemEntryIdentity {
  return `${stat.dev}:${stat.ino}` as FilesystemEntryIdentity;
}

export function parseFilesystemEntryIdentity(value: unknown): FilesystemEntryIdentity {
  if (typeof value !== "string" || !/^\d+:\d+$/.test(value)) throw new Error("Invalid pending Forest entry identity");
  return value as FilesystemEntryIdentity;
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
    let canonicalParent = this.root;
    // Check the selected directory too, since it can be replaced after the picker closes.
    for (const part of ["", ...parts.filter(Boolean)]) {
      current = join(current, part);
      let stat;
      try { stat = await lstat(current); } catch (error) {
        if (allowMissingLeaf && current === path && missing(error)) return path;
        throw error;
      }
      if (stat.isSymbolicLink() || (!stat.isDirectory() &&
          (!stat.isFile() || stat.nlink !== 1 && !(allowMoveLink && current === path && stat.nlink === 2)))) {
        throw new Error("Linked forest path refused");
      }
      const canonical = await realpath(current);
      // A case-insensitive volume can return the stored spelling of an ordinary child.
      if (relative(current, canonical) !== "" && !(part && dirname(canonical) === canonicalParent &&
          basename(canonical).toLowerCase() === part.toLowerCase())) {
        throw new Error("Linked forest path refused");
      }
      canonicalParent = canonical;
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

  // Inspect a child itself without resolving or opening a symlink target.
  async statChild(folder: string, name: string) {
    if (!name || name === "." || name === ".." || name.includes("/") || name.includes("\\")) throw new Error("Invalid child name");
    return lstat(join(await this.resolvePath(folder), name), { bigint: true });
  }

  async stat(name: string) {
    return lstat(await this.resolvePath(name), { bigint: true });
  }

  async statIfPresent(name: string) {
    try { return await this.stat(name); }
    catch (error) { if (!missing(error)) throw error; }
  }

  // Inspect the leaf itself, including links and special entries, without following it.
  async statEntryIfPresent(name: string) {
    try { return await this.statChild(dirname(name), name.split(/[\\/]/).pop()!); }
    catch (error) { if (!missing(error)) throw error; }
  }

  async exists(name: string) {
    return (await this.statIfPresent(name)) !== undefined;
  }

  async createDirectory(name: string) {
    await mkdir(await this.resolvePath(name, true));
  }

  async move(from: string, to: string, expectedIdentity?: FilesystemEntryIdentity, preserveEntry = false) {
    const source = preserveEntry ? join(await this.resolvePath(dirname(from)), from.split(/[\\/]/).pop()!) : await this.resolvePath(from);
    const destination = await this.resolvePath(to, true);
    const caseChange = source !== destination && source.toLowerCase() === destination.toLowerCase();
    try {
      const existing = await lstat(destination, { bigint: true });
      const original = caseChange ? await lstat(source, { bigint: true }) : undefined;
      if (!original || existing.dev !== original.dev || existing.ino !== original.ino) throw new Error("That destination is occupied");
    } catch (error) { if (!missing(error)) throw error; }
    if (expectedIdentity !== undefined && filesystemEntryIdentity(await lstat(source, { bigint: true })) !== expectedIdentity) {
      throw new Error("The move source changed.");
    }
    await rename(source, destination);
  }

  relocateDetachedFile(from: string, to: string, revision: DocumentRevision, identity?: FilesystemEntryIdentity) {
    return this.relocateLinkedFile(from, to, revision, identity);
  }

  publishStagedFile(from: string, to: string, revision: DocumentRevision, identity: FilesystemEntryIdentity, beforeCommit?: () => Promise<void>) {
    return this.relocateLinkedFile(from, to, revision, identity, { beforeCommit });
  }

  private async relocateLinkedFile(from: string, to: string, revision: DocumentRevision, identity?: FilesystemEntryIdentity,
    publication?: { beforeCommit?: () => Promise<void> }) {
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
      if (missing(error) && (publication || original?.isFile() && original.nlink === 1n)) return false;
      throw error;
    }
    const existing = await stat(destination);
    async function matches(path: string, expected: NonNullable<typeof original>) {
      if (!expected.isFile() || identity !== undefined && filesystemEntryIdentity(expected) !== identity) return false;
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
        (identity === undefined ? await matches(destination, existing) : filesystemEntryIdentity(existing) === identity);
    }
    if (existing) {
      if (original.dev !== existing.dev || original.ino !== existing.ino) return false;
      if (original.nlink !== 2n || existing.nlink !== 2n) throw new Error("The pending move source changed");
      if (identity !== undefined && filesystemEntryIdentity(original) !== identity) throw new Error("The pending move source changed");
      if (!publication && !await matches(source, original)) {
        // An in-place edit reached both names. Roll back the published name
        // while the original still holds the edited bytes.
        await unlink(destination);
        return false;
      }
    } else {
      if (original.nlink !== 1n) throw new Error("The pending move source changed");
      if (!await matches(source, original)) return false;
      await publication?.beforeCommit?.();
      try { await link(source, destination); }
      catch (error) { if (missing(error) || (error as NodeJS.ErrnoException).code === "EEXIST") return false; throw error; }
    }
    await unlink(source);
    return true;
  }

  private async readWith<T>(name: string, read: (file: Awaited<ReturnType<typeof open>>) => Promise<T>) {
    for (let attempt = 0; ; attempt++) {
      const file = await open(await this.resolvePath(name), "r");
      try {
        const actual = await file.stat({ bigint: true });
        const expected = await lstat(await this.resolvePath(name), { bigint: true });
        if (actual.isFile() && actual.nlink === 1n && actual.dev === expected.dev && actual.ino === expected.ino) return await read(file);
        // An atomic save may have replaced the opened inode. Reopen and validate the new file.
        if (attempt >= 2 || actual.dev === expected.dev && actual.ino === expected.ino) throw new Error("Forest file changed during open");
      } finally { await file.close(); }
    }
  }

  read(name: string) { return this.readWith(name, file => file.readFile()); }

  contentRevision(name: string) {
    return this.readWith(name, async file => {
      const hash = createHash("sha256");
      const buffer = Buffer.alloc(64 * 1024);
      for (;;) {
        const { bytesRead } = await file.read(buffer);
        if (!bytesRead) return parseDocumentRevision("sha256:" + hash.digest("hex"));
        hash.update(buffer.subarray(0, bytesRead));
      }
    });
  }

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

  // Atomic rename uses directory permissions and can otherwise bypass a read-only file.
  async documentMode(name: string) {
    const path = await this.resolvePath(name);
    const stat = await lstat(path, { bigint: true });
    if (!stat.isFile() || stat.nlink !== 1n) throw new Error("Expected a regular document");
    const mode = Number(stat.mode & 0o777n);
    if (!(mode & 0o222)) return;
    try { await access(path, constants.W_OK); }
    catch (error) {
      if (["EROFS", "EPERM", "EACCES"].includes((error as NodeJS.ErrnoException).code ?? "")) return;
      throw error;
    }
    return { mode, uid: stat.uid, gid: stat.gid, identity: filesystemEntryIdentity(stat) };
  }

  async write(name: string, data: string | Uint8Array, options: {
    createOnly?: boolean; replaceDocument?: boolean; beforeCommit?: () => Promise<void>;
  } = {}) {
    const path = await this.resolvePath(name, true);
    const original = options.replaceDocument ? await this.documentMode(name) : undefined;
    if (options.replaceDocument && !original) throw new Error("This document is read-only. Save a copy to edit it.");
    const temporaryName = join(dirname(name), `.drawbridge-${randomUUID()}.tmp`);
    const temporary = await this.resolvePath(temporaryName, true);
    const file = await open(temporary, "wx", 0o600);
    try {
      try {
        await this.resolvePath(temporaryName);
        await file.writeFile(data);
        if (original && process.platform !== "win32") {
          const created = await file.stat({ bigint: true });
          if (created.uid !== original.uid || created.gid !== original.gid) {
            try { await file.chown(Number(original.uid), Number(original.gid)); }
            catch (cause) { throw new Error("Cannot preserve file ownership. Save an editable copy instead.", { cause }); }
          }
          await file.chmod(original.mode);
        }
        await file.sync();
      } finally { await file.close(); }
      for (let attempt = 0; ; attempt++) {
        await this.resolvePath(name, true);
        const ready = await this.resolvePath(temporaryName);
        await options.beforeCommit?.();
        if (original) {
          const current = await this.documentMode(name);
          if (current?.identity !== original.identity || current.mode !== original.mode ||
              current.uid !== original.uid || current.gid !== original.gid) throw new Error("The document changed while saving.");
        }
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

  async preserveBackup(name: string, original: Buffer) {
    try { await this.write(name, original, { createOnly: true }); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST" || !(await this.read(name)).equals(original)) throw error;
    }
  }

  async remove(name: string, expectedIdentity?: FilesystemEntryIdentity) {
    const path = await this.resolvePath(name);
    if (expectedIdentity !== undefined && filesystemEntryIdentity(await lstat(path, { bigint: true })) !== expectedIdentity) {
      throw new Error("The staged file changed.");
    }
    await unlink(path);
  }

  async removeStagedFolder(name: string, expectedIdentity?: FilesystemEntryIdentity) {
    if (!/^\.meta\/delete-folder-[0-9a-f-]{36}\.tmp$/.test(name)) throw new Error("Invalid staged folder path");
    const path = await this.resolvePath(name);
    const stat = await lstat(path, { bigint: true });
    if (!stat.isDirectory() || expectedIdentity !== undefined && filesystemEntryIdentity(stat) !== expectedIdentity) {
      throw new Error("The staged folder changed.");
    }
    await rm(path, { recursive: true });
  }
}
