import "fake-indexeddb/auto";
import { expect, test } from "bun:test";
import { zipSync } from "fflate";
import * as volume from "./volume";
import * as files from "./files";
import { packLibrary, unpackLibrary } from "./archives";
import { database } from "./database";

const root = "/libraries/persistence";
const file = root + "/one.md";

test("published file identity and interrupted hard links survive reopening the database", async () => {
  await volume.reload();
  await volume.install(root, new Map([["one.md", new Blob(["first"])], ["Folder", undefined]]));
  await files.link(file, root + "/Folder/second.md");
  await volume.reload();
  const source = await files.stat(file, { bigint: true });
  const target = await files.stat(root + "/Folder/second.md", { bigint: true });
  expect(source.ino).toEqual(target.ino);
  expect(source.nlink).toEqual(2n);
  await files.unlink(file);
  await files.rename(root + "/Folder", root + "/Moved");
  await volume.reload();
  const moved = await files.stat(root + "/Moved/second.md", { bigint: true });
  expect(moved.nlink).toEqual(1n);
  expect(moved.ino).toEqual(source.ino);
  expect(await files.readFile(root + "/Moved/second.md", "utf8")).toBe("first");
  expect(await (await database()).get("entries", file)).toBeUndefined();
});

test("a failed archive import leaves the previous library untouched", async () => {
  await volume.reload();
  const root = "/libraries/prior";
  await volume.install(root, new Map([["A.md", new Blob(["safe"])]]));
  await expect(volume.install(root, new Map([["A.md", new Blob(["changed"])]]))).rejects.toThrow("already exists");
  await expect(volume.install("/libraries/conflict", new Map([["A.md", new Blob()], ["A.md/B", new Blob()]])))
    .rejects.toThrow("Conflicting file and folder names");
  await volume.reload();
  expect(await files.readFile(root + "/A.md", "utf8")).toBe("safe");
  await expect(volume.install("/libraries/invalid", new Map([["../B", new Blob()]]))).rejects.toThrow("Invalid import path");
  await expect(files.link(root + "/A.md", root + "/A.md")).rejects.toThrow();
});

test("opening a Forest rolls back a failed open without losing a finishing job in another Forest", async () => {
  await volume.reload();
  const target = "/libraries/opening";
  const previous = "/libraries/opening-previous";
  await volume.install(target, new Map([["Old.md", new Blob(["original"])]]));
  await volume.install(previous, new Map());
  const db = await database();
  const original = volume.getEntry(target + "/Old.md");
  await expect(volume.initializeForest(target, async () => {
    await files.rename(target + "/Old.md", target + "/New.md");
    await files.writeFile(target + "/New.md", "staged");
    await files.writeFile(previous + "/Result.md", "finished");
    expect(await files.readFile(target + "/New.md", "utf8")).toBe("staged");
    expect(await db.get("entries", target + "/New.md")).toBeUndefined();
    expect(await db.get("entries", previous + "/Result.md")).toBeDefined();
    throw new Error("Open failed");
  })).rejects.toThrow("Open failed");
  expect(volume.getEntry(target + "/Old.md")).toBe(original);
  expect(() => volume.getEntry(target + "/New.md")).toThrow();
  await volume.reload();
  expect(await files.readFile(target + "/Old.md", "utf8")).toBe("original");
  expect(await files.readFile(previous + "/Result.md", "utf8")).toBe("finished");
  await volume.initializeForest(target, async () => {
    await files.rename(target + "/Old.md", target + "/New.md");
    await files.writeFile(target + "/New.md", "saved");
  });
  await volume.reload();
  expect(await files.readFile(target + "/New.md", "utf8")).toBe("saved");
  expect(() => volume.getEntry(target + "/Old.md")).toThrow();
});

test("small files and large binary data round-trip through the same library", async () => {
  await volume.reload();
  const root = "/libraries/mixed";
  const data = new Uint8Array(96 * 1024).fill(199);
  await volume.install(root, new Map([
    ["Document.pdf", new Blob([data])], ["Index.json", new Blob(["{}"])], ["Empty.md", new Blob()],
  ]));
  const db = await database();
  expect((await db.get("entries", root + "/Index.json"))?.bytes?.byteLength).toBe(2);
  expect((await db.get("entries", root + "/Document.pdf"))?.data?.size).toBe(data.length);
  await volume.reload();
  expect(await files.readFile(root + "/Index.json", "utf8")).toBe("{}");
  expect(await files.readFile(root + "/Empty.md", "utf8")).toBe("");
  expect(new Uint8Array(await volume.getEntry(root + "/Document.pdf").data!.arrayBuffer())).toEqual(data);
});

test("exclusive creates and interrupted staged replacements cannot clobber a newer document", async () => {
  await volume.reload();
  const root = "/libraries/replacement";
  await volume.install(root, new Map());
  const target = root + "/Document.md";
  const handle = await files.open(target, "wx");
  await handle.writeFile("draft");
  await expect(files.open(target, "wx")).rejects.toThrow();
  await volume.create(root + "/new", new Blob(["newer"]));
  await files.rename(root + "/new", target);
  await expect(handle.sync()).rejects.toThrow("changed");
  await handle.close();
  await volume.reload();
  expect(await files.readFile(target, "utf8")).toBe("newer");
});

test("ZIPs round-trip empty directories, hidden records and exact bytes", async () => {
  const entries = new Map([["Empty", undefined], ["A file.md", new Blob(["# Page"])],
    [".meta/forest.json", new Blob(['{"version":2}'])]]);
  const restored = await unpackLibrary(await packLibrary(entries));
  expect([...restored.keys()]).toEqual([...entries.keys()]);
  for (const [path, blob] of entries) expect(await restored.get(path)?.text()).toEqual(await blob?.text());
});

test("folder ZIPs restore a single Forest root without discarding neighboring files", async () => {
  const files = new Map<string, Blob | undefined>([
    ["Research", undefined], ["Research/.meta/forest.json", new Blob(['{"version":2}'])],
    ["Research/Reading/Note.md", new Blob(["Notes"])], ["__MACOSX/._Research", new Blob()],
  ]);
  const restored = await unpackLibrary(await packLibrary(files));
  expect(await restored.get("Reading/Note.md")?.text()).toBe("Notes");
  expect(await restored.get(".meta/forest.json")?.text()).toBe('{"version":2}');
  files.set("Other/.meta/forest.json", new Blob(["{}"]));
  await expect(unpackLibrary(await packLibrary(files))).rejects.toThrow("one Forest");
  files.set("other/.meta/forest.json", new Blob(["{}"]));
  await expect(packLibrary(files)).rejects.toThrow("duplicate");
});

test("ZIPs refuse traversal, conflicting spellings, invalid CRC and truncated content", async () => {
  for (const names of [["../outside"], ["one.md", "ONE.MD"], ["/root.md"], ["c:\\test"]]) {
    const bytes = zipSync(Object.fromEntries(names.map(name => [name, new Uint8Array([1, 2, 3])])));
    await expect(unpackLibrary(new Blob([bytes]))).rejects.toThrow();
  }
  const data = zipSync({ "note.md": new Uint8Array([7,8,9]) }, { level: 0 });
  data[37] ^= 1;
  await expect(unpackLibrary(new Blob([data]))).rejects.toThrow();
  await expect(unpackLibrary(new Blob([data.slice(0, -6)]))).rejects.toThrow();
});

test("a Git checkout is all-or-nothing and refuses an outdated working snapshot", async () => {
  await volume.reload();
  const root = "/libraries/git-atomic";
  await volume.install(root, new Map([["Note.md", new Blob(["one"])], ["Untouched", new Blob(["original"])]]));
  const before = await volume.snapshot(root);
  const inode = volume.getEntry(root + "/Untouched").inode;
  const after = new Map(before);
  after.set(".git", undefined);
  after.set(".git/HEAD", new Blob(["ref: refs/heads/draft\n"]));
  after.delete("Note.md");
  after.set("New.md", new Blob(["two"]));
  await expect(volume.initializeForest(root, async () => {
    await volume.applySnapshot(root, before, after);
    expect((await volume.snapshot(root)).has(".git/HEAD")).toBe(true);
    throw new Error("Rejected incoming Forest");
  })).rejects.toThrow("Rejected incoming Forest");
  expect(await files.readFile(root + "/Note.md", "utf8")).toBe("one");
  expect((await volume.snapshot(root)).has(".git/HEAD")).toBe(false);
  await files.writeFile(root + "/Note.md", "concurrent change");
  await expect(volume.applySnapshot(root, before, after)).rejects.toThrow("Forest changed");
  await volume.reload(root);
  expect(await files.readFile(root + "/Note.md", "utf8")).toBe("concurrent change");
  expect((await volume.snapshot(root)).has(".git/HEAD")).toBe(false);
  const updated = await volume.snapshot(root);
  after.set("Untouched", updated.get("Untouched"));
  await volume.initializeForest(root, () => volume.applySnapshot(root, updated, after));
  await volume.reload(root);
  expect(await files.readFile(root + "/.git/HEAD", "utf8")).toBe("ref: refs/heads/draft\n");
  expect(await files.readFile(root + "/New.md", "utf8")).toBe("two");
  expect((await volume.snapshot(root)).has("Note.md")).toBe(false);
  expect(volume.getEntry(root + "/Untouched").inode).toBe(inode);
});
