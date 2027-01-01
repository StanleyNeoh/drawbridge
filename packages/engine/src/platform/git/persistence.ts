import type { Tree } from "../archives";
import { updateFiles } from "../client";
import { link, mkdir, open, rename, unlink } from "../files";
import { readForest } from "../library";
import { disk, mounted } from "../runtime";
import { applySnapshot } from "../volume";
import { repositoryPath } from "./filesystem";

function difference(before: Tree, after: Tree) {
  return [...new Set([...before.keys(), ...after.keys()])].filter(name =>
    before.has(name) !== after.has(name) || before.get(name) !== after.get(name));
}

async function same(a: Blob | undefined, b: Blob | undefined) {
  if (a === b) return true;
  if (!a || !b || a.size !== b.size) return false;
  const left = new Uint8Array(await a.arrayBuffer());
  const right = new Uint8Array(await b.arrayBuffer());
  return left.every((value, i) => value === right[i]);
}

const temporary = (path: string) => path.slice(0, path.lastIndexOf("/") + 1) + ".drawbridge-" + crypto.randomUUID() + ".tmp";

// Use the desktop's existing no-follow, locked directory capability. Preserve
// the original files until the Store has opened and validated the checkout.
function diskTransaction(root: string) {
  const undo: (() => Promise<unknown>)[] = [];
  const obsolete: string[] = [];
  return {
    async apply(before: Tree, after: Tree, changed: string[]) {
      const current = await readForest(root, "git");
      const conflict = new Error("The folder changed on disk. Check git status and try again.");
      if (before.size !== current.size) throw conflict;
      for (const [name, value] of before) {
        if (!current.has(name) || !await same(value, current.get(name))) throw conflict;
      }
      const folders = changed.filter(name => after.has(name) && !after.get(name)).sort();
      for (const name of folders) {
        const path = root + "/" + name;
        await mkdir(path);
        undo.push(() => disk("rmdir", path));
      }
      const staged = new Map<string, string>();
      for (const name of changed) {
        const data = after.get(name);
        if (!data) continue;
        const path = temporary(root + "/" + name);
        const file = await open(path, "wx");
        undo.push(() => unlink(path).catch(error => {
          if (error.code !== "ENOENT") throw error;
        }));
        try {
          await file.writeFile(new Uint8Array(await data.arrayBuffer()));
          await file.sync();
        } finally { await file.close(); }
        staged.set(name, path);
      }
      for (const name of changed) {
        const path = root + "/" + name;
        if (before.get(name)) {
          const original = temporary(path);
          await rename(path, original);
          obsolete.push(original);
          undo.push(() => rename(original, path));
        }
        const file = staged.get(name);
        if (file) {
          // Publish exclusively. Even an externally created file between our
          // comparison and this step must not be overwritten.
          await link(file, path);
          undo.push(() => unlink(path));
          await unlink(file);
        }
      }
    },
    async rollback() {
      let failed = false;
      for (const restore of undo.reverse()) {
        try { await restore(); } catch { failed = true; }
      }
      if (failed) throw new Error("Git could not restore every file on disk. Check the folder and its .drawbridge-*.tmp recovery files.");
    },
    async finish() {
      for (const file of obsolete) await unlink(file).catch(() => console.warn("Could not clean up a staged Git file."));
    },
  };
}

export async function publish(root: string, before: Tree, after: Tree) {
  const changed = difference(before, after);
  if (!changed.length) return;
  const refresh = changed.some(name => !repositoryPath(name));
  const transaction = mounted(root) ? diskTransaction(root) : undefined;
  try {
    const result = await updateFiles(root, refresh, () => transaction ?
      transaction.apply(before, after, changed) : applySnapshot(root, before, after));
    await transaction?.finish();
    return result;
  } catch (error) {
    await transaction?.rollback();
    throw error;
  }
}
