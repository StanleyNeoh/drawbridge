import { expect, test } from "bun:test";
import { mkdtemp, readFile, readdir, realpath, rm, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ForestStore } from "./forest-store";
import type { UUID } from "../shared/forest-contracts";
import { ForestFiles } from "./files";

async function fixture(count: number, run: (root: string, store: ForestStore, ids: UUID[]) => Promise<void>) {
  const root = await mkdtemp(join(await realpath(tmpdir()), "drawbridge-records-"));
  try {
    for (let n = 0; n < count; n++) await writeFile(join(root, n + ".md"), "Original " + n);
    const store = await ForestStore.open(root);
    const { availableResourceIds } = await store.explorerSnapshot();
    await run(root, store, availableResourceIds);
  } finally { await rm(root, { recursive: true, force: true }); }
}

test("one damaged or missing Markdown record recovers by ID without rolling back the Forest", async () => {
  await fixture(3, async (root, store, ids) => {
    const files = new ForestFiles(root);
    const first = await store.readResource(ids[0]);
    const revision = await store.writeMarkdown(ids[0], first.resource.revision, "Latest text");
    const [bad, missing, good] = ids.map(id => ".meta/markdown/" + id + ".json");
    const [before, sibling, manifest] = await Promise.all([files.read(bad), files.read(good), files.read(".meta/forest.json")]);
    await writeFile(join(root, bad), "{");
    await unlink(join(root, missing));
    const restored = await ForestStore.open(root);
    const snapshot = await restored.explorerSnapshot();
    expect(snapshot.availableResourceIds.sort()).toEqual(ids.sort());
    expect(snapshot.warnings.join(" ")).toContain(bad);
    expect(snapshot.warnings.join(" ")).toContain(missing);
    expect(await files.read(bad)).toEqual(before);
    expect(await files.read(good)).toEqual(sibling);
    expect(await files.read(".meta/forest.json")).toEqual(manifest);
    expect(await files.read(".meta/forest.bak")).toEqual(manifest);
    expect((await restored.readResource(first.resource.resourceId)).resource.revision).toBe(revision);
    const folder = join(root, ".meta/file-backups");
    const damaged = (await readdir(folder)).find(name => name.includes(".bak."))!;
    expect(await readFile(join(folder, damaged), "utf8")).toBe("{");
    expect((await (await ForestStore.open(root)).explorerSnapshot()).warnings).toEqual([]);
  });
});

test("a missing recovery copy identifies the exact damaged record and preserves both indexes", async () => {
  await fixture(2, async (root, _store, [id]) => {
    const path = ".meta/markdown/" + id + ".json";
    const manifest = await readFile(join(root, ".meta/forest.json"));
    await unlink(join(root, ".meta/file-backups/markdown-" + id + ".bak"));
    await writeFile(join(root, path), "{");
    await expect(ForestStore.open(root)).rejects.toThrow(path);
    expect(await readFile(join(root, path), "utf8")).toBe("{");
    expect(await readFile(join(root, ".meta/forest.json"))).toEqual(manifest);
    expect(await readFile(join(root, ".meta/forest.bak"))).toEqual(manifest);
  });
});

test("record recovery refuses a newer primary version and a backup belonging to another Node", async () => {
  await fixture(2, async (root, _store, [id, other]) => {
    const path = join(root, ".meta/markdown/" + id + ".json");
    const saved = join(root, ".meta/file-backups/markdown-" + id + ".bak");
    const original = await readFile(path, "utf8");
    const newer = JSON.stringify({ ...JSON.parse(original), version: 2 });
    await writeFile(path, newer);
    await expect(ForestStore.open(root)).rejects.toThrow("Unsupported Forest Node version");
    expect(await readFile(path, "utf8")).toBe(newer);
    expect(await readFile(saved, "utf8")).toBe(original);
    await writeFile(path, "{");
    await writeFile(saved, await readFile(join(root, ".meta/markdown/" + other + ".json")));
    await expect(ForestStore.open(root)).rejects.toThrow("does not match");
    expect(await readFile(path, "utf8")).toBe("{");
    await writeFile(path, original);
    expect((await (await ForestStore.open(root)).explorerSnapshot()).availableResourceIds.sort()).toEqual([id, other].sort());
    expect(await readFile(saved, "utf8")).toBe(original);
  });
});

test("bounded metadata reads drain on failure and preserve transient file errors", async () => {
  await fixture(20, async (root, store, ids) => {
    const read = ForestFiles.prototype.read;
    const write = ForestFiles.prototype.write;
    let active = 0, peak = 0, reads = 0, failed = false, manifestWrites = 0;
    ForestFiles.prototype.read = async function (name) {
      if (this.root !== root || !name.startsWith(".meta/markdown/")) return read.call(this, name);
      peak = Math.max(peak, ++active);
      reads++;
      try {
        if (failed) throw Object.assign(new Error("File limit reached"), { code: "EMFILE" });
        return await read.call(this, name);
      } finally { active--; }
    };
    ForestFiles.prototype.write = async function (name, ...args) {
      if (this.root === root && name.startsWith(".meta/forest.")) manifestWrites++;
      return write.call(this, name, ...args);
    };
    try {
      const { resource } = await store.readResource(ids[0]);
      reads = 0;
      await store.writeMarkdown(ids[0], resource.revision, "Latest revision");
      expect(reads).toBeLessThanOrEqual(2);
      expect(manifestWrites).toBe(0);
      expect((await store.readManifest()).resources).toHaveLength(20);
      expect(peak).toBeLessThanOrEqual(8);
      failed = true;
      await expect(ForestStore.open(root)).rejects.toMatchObject({ code: "EMFILE" });
      expect(active).toBe(0);
      expect(manifestWrites).toBe(0);
    } finally {
      ForestFiles.prototype.read = read;
      ForestFiles.prototype.write = write;
    }
  });
});
