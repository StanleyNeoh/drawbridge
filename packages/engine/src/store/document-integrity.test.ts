import { expect, test } from "bun:test";
import { chmod, mkdtemp, readFile, readdir, realpath, rename, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { ForestFiles } from "./files";
import { ForestStore } from "./forest-store";
import { markdownReplacement } from "./document";

async function withDocument(bytes: Buffer, run: (store: ForestStore, path: string, id: string) => Promise<void>) {
  const root = await mkdtemp(join(tmpdir(), "drawbridge-encoding-"));
  try {
    const path = join(root, "Original.md");
    await writeFile(path, bytes);
    const store = await ForestStore.open(root);
    const { availableResourceIds } = await store.explorerSnapshot();
    await run(store, path, availableResourceIds[0]);
  } finally { await rm(root, { recursive: true, force: true }); }
}

test("Markdown refuses lossy autosaves and Anchor Tag insertion before publishing a journal", async () => {
  for (const [bytes, encoding] of [
    [Buffer.from("caf\u00e9\n", "latin1"), "windows-1252"],
    [Buffer.from("\ufeffcafé", "utf16le"), "utf-16le"],
    [Buffer.from("feff0061", "hex"), "utf-16be"],
    [Buffer.from("a\0b"), "binary"],
  ] as const) {
    await withDocument(bytes, async (store, path, id) => {
      const opened = await store.readResource(id);
      expect(opened).toMatchObject({ readOnly: encoding });
      if (encoding === "windows-1252") expect(opened.content).toBe("café\n");
      const { revision, resourceId, relativePath } = opened.resource;
      await expect(store.writeMarkdown(id, revision, opened.content + "edit")).rejects.toThrow(/UTF-8/);
      await expect(store.previewMarkdownAnchor({ version: 1, kind: "markdown-text", revision,
        source: { kind: "markdown", resourceId, relativePath },
        text: { from: 0, to: 0, quote: "", prefix: "", suffix: "" } })).rejects.toThrow(/UTF-8/);
      expect(await readFile(path)).toEqual(bytes);
    });
  }
});

test("Markdown preserves BOM, legitimate replacement characters, and unchanged mixed line endings", async () => {
  const bytes = Buffer.from("\ufeffA\r\nB\nC\rD\ufffd");
  await withDocument(bytes, async (store, path, id) => {
    const { resource } = await store.readResource(id);
    const revision = await store.writeMarkdown(id, resource.revision, "\ufeffA\nchanged 😄\nC\nD\ufffd");
    expect(await readFile(path, "utf8")).toBe("\ufeffA\r\nchanged 😄\nC\rD\ufffd");
    expect((await store.readResource(id)).resource.revision).toBe(revision);
  });
  expect(markdownReplacement(Buffer.from("A\rB\r"), "A\nB\nC\n")).toBe("A\rB\rC\r");
  expect(() => markdownReplacement(Buffer.from("a"), "bad\ud800")).toThrow();
});

test.skipIf(process.platform === "win32")("Markdown preserves ordinary access bits and refuses read-only originals", async () => {
  await withDocument(Buffer.from("Shared"), async (store, path, id) => {
    const { resource } = await store.readResource(id);
    await chmod(path, 0o664);
    const next = await store.writeMarkdown(id, resource.revision, "Updated");
    expect((await stat(path)).mode & 0o777).toBe(0o664);
    await chmod(path, 0o444);
    expect(await store.readResource(id)).toMatchObject({ readOnly: "permissions" });
    await expect(store.writeMarkdown(id, next, "Unwanted")).rejects.toThrow(/read-only/);
    expect(await readFile(path, "utf8")).toBe("Updated");
    expect((await stat(path)).mode & 0o777).toBe(0o444);
  });
});

test.skipIf(process.platform === "win32")("atomic replacement stops on a permission change or a new file with the same text", async () => {
  await withDocument(Buffer.from("Shared"), async (_store, path) => {
    const root = await realpath(dirname(path));
    const files = new ForestFiles(root);
    const replace = (beforeCommit: () => Promise<void>) =>
      files.write("Original.md", "Edit", { replaceDocument: true, beforeCommit });
    await chmod(path, 0o664);
    await expect(replace(() => chmod(path, 0o444))).rejects.toThrow("changed while saving");
    expect((await stat(path)).mode & 0o777).toBe(0o444);
    expect(await readFile(path, "utf8")).toBe("Shared");
    await chmod(path, 0o644);
    const other = join(root, "external");
    await writeFile(other, "Shared");
    await chmod(other, 0o644);
    const incoming = await stat(other);
    await expect(replace(() => rename(other, path))).rejects.toThrow("changed while saving");
    expect((await stat(path)).ino).toBe(incoming.ino);
    expect(await readFile(path, "utf8")).toBe("Shared");
    expect((await readdir(root)).some(file => file.startsWith(".drawbridge-"))).toBe(false);
  });
});
