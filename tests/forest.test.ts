import { expect, test } from "bun:test";
import { readFileSync, readdirSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { packLibrary, unpackLibrary, type Tree } from "../packages/engine/src/platform/archives";
import { storageVersion } from "../packages/engine/src/shared/forest-format";

const path = ".meta/forest.json";
const fixture = "packages/engine/data/fixtures/forests/portable-current";

test("the current portable Forest round-trips every source and metadata file", async () => {
  const files: Tree = new Map();
  for (const item of readdirSync(fixture, { recursive: true, withFileTypes: true })) {
    if (!item.isFile()) continue;
    const file = join(item.parentPath, item.name);
    files.set(relative(fixture, file).split(sep).join("/"), new Blob([new Uint8Array(readFileSync(file))]));
  }
  const copy = await unpackLibrary(await packLibrary(files));
  expect(JSON.parse(await copy.get(path)!.text()).version).toBe(storageVersion);
  expect(copy.size).toBe(files.size);
  for (const [key, blob] of files) {
    expect(await copy.get(key)?.arrayBuffer()).toEqual(await blob!.arrayBuffer());
  }
});

test("a supported backup cannot disguise an unsupported primary manifest", async () => {
  for (const value of [{ format: "drawbridge-v2-preview-1" }, { version: 0 }, { version: 1 }, { version: 3 }]) {
    const zip = await packLibrary(new Map([
      [path, new Blob([JSON.stringify(value)])],
      [".meta/forest.bak", new Blob([JSON.stringify({ version: storageVersion })])],
    ]));
    await expect(unpackLibrary(zip)).rejects.toThrow("Unsupported forest manifest version");
  }
});

test("a truncated manifest and its current backup reach Store recovery unchanged", async () => {
  const backup = new Blob([new Uint8Array(readFileSync(join(fixture, path)))]);
  const files = await unpackLibrary(await packLibrary(new Map([[path, new Blob(["{"])], [".meta/forest.bak", backup]])));
  expect(await files.get(path)?.text()).toBe("{");
  expect(await files.get(".meta/forest.bak")?.text()).toBe(await backup.text());
});

test("exports reject invalid or colliding paths", async () => {
  for (const name of ["../Notes.md", "/Notes.md", "Notes.MD", "nested/../Notes.md", "C:\\Notes.md"]) {
    await expect(packLibrary(new Map([["Notes.md", new Blob()], [name, new Blob()]]))).rejects.toThrow();
  }
});

test("plain source folders need no metadata, but unmarked records and invalid journals are rejected", async () => {
  const text = new Blob(["# Notes"]);
  const source = await unpackLibrary(await packLibrary(new Map([["Notes.md", text]])));
  expect(await source.get("Notes.md")?.text()).toBe("# Notes");
  for (const record of [".chats/message.json", ".meta/notes/entry.json", ".meta/markdown/entry.json", path]) {
    const zip = await packLibrary(new Map([[record, new Blob(["{"])]]));
    await expect(unpackLibrary(zip)).rejects.toThrow("Forest manifest is missing");
  }
  const journal = ".meta/write-forest.pending.json";
  const zip = await packLibrary(new Map([[journal, new Blob([JSON.stringify({ version: 1, forest: {} })])]]));
  await expect(unpackLibrary(zip)).rejects.toThrow("Invalid pending Forest manifest");
  const directory = await packLibrary(new Map([[path, undefined]]));
  await expect(unpackLibrary(directory)).rejects.toThrow("Expected a Forest manifest file");
});
