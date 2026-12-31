import { expect, test } from "bun:test";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { createRequire } from "node:module";
import { ForestStore } from "../../src/store/forest-store";
const require = createRequire(import.meta.url);

test("host pastes native copied-file items with per-file outcomes, explicit collisions and intact originals", async () => {
  const { registerFileImportHandlers } = require("../../src/host/ipc/file-import.ts");
  const root = await mkdtemp(join(tmpdir(), "forest-clipboard-"));
  const source = await mkdtemp(join(tmpdir(), "forest-originals-"));
  try {
    const store = await ForestStore.open(root);
    await mkdir(join(root, "Reading"));
    await writeFile(join(root, "Reading", "same.md"), "Saved research.");
    await writeFile(join(source, "same.md"), "New research.");
    await writeFile(join(source, "other.md"), "Other research.");
    const handlers = new Map<string, (...args: any[]) => any>();
    const prompts: any[] = [];
    const clipboard = { async read() { return [{ types: ["text/uri-list"], async getType(type: string) {
      expect(type).toBe("text/uri-list");
      return new Blob([["same.md", "missing.pdf", "other.md"].map(name => pathToFileURL(join(source, name)).href).join("\r\n")]);
    } }]; } };
    registerFileImportHandlers({ bound: (name: string, fn: any) => handlers.set(name, fn), clipboard,
      dialog: { async showMessageBox(...args: any[]) { prompts.push(args.at(-1)); return { response: 0 }; } }, getWindow: () => undefined });
    const results = await handlers.get("paste-files")!({ store }, "Reading");
    expect(results.map((result: any) => result.status)).toEqual(["copied", "failed", "copied"]);
    expect(results[0].path).toBe("Reading/same (2).md");
    expect(results[1].message).toContain("unavailable");
    expect(prompts[0].buttons).toEqual(["Keep both", "Replace", "Cancel"]);
    expect(prompts[0].detail).toContain("Anchors and References");
    expect(prompts[0].defaultId).toBe(0);
    expect(prompts[0].cancelId).toBe(2);
    expect(await readFile(join(root, "Reading", "same.md"), "utf8")).toBe("Saved research.");
    expect(await readFile(join(source, "same.md"), "utf8")).toBe("New research.");
    const workspace = await (await ForestStore.open(root)).explorerSnapshot();
    expect(workspace.forest.resources.map(file => String(file.relativePath))).toEqual(["Reading/other.md", "Reading/same (2).md", "Reading/same.md"]);
  } finally { await rm(root, { recursive: true, force: true }); await rm(source, { recursive: true, force: true }); }
});

test("host reports permission failures for individual files and keeps processing the batch", async () => {
  const { registerFileImportHandlers } = require("../../src/host/ipc/file-import.ts");
  const unreadable = join(tmpdir(), "unreadable.md");
  const readable = join(tmpdir(), "readable.md");
  let paste: any;
  registerFileImportHandlers({ bound: (name: string, handler: any) => { if (name === "paste-files") paste = handler; }, getWindow: () => undefined, dialog: {},
    clipboard: { async read() { return [{ types: ["text/uri-list"], getType: async () => new Blob([[pathToFileURL(unreadable).href, "https://example.com/file.pdf", pathToFileURL(readable).href].join("\n")]) }]; } } });
  const results = await paste({ store: { async importFile(source: string) {
    if (source === unreadable) throw Object.assign(new Error("Access denied"), { code: "EACCES" });
    return { name: "readable.md", status: "copied", path: "readable.md" };
  } } }, "");
  expect(results.map((result: any) => result.status)).toEqual(["failed", "failed", "copied"]);
  expect(results[0].message).toContain("Permission denied");
  expect(results[1].message).toContain("not a local file");
});

test("ordinary clipboard text never grants a file read, and a retired Forest cannot import after clipboard read", async () => {
  const { registerFileImportHandlers } = require("../../src/host/ipc/file-import.ts");
  let paste: any;
  let active = true;
  let read = false;
  registerFileImportHandlers({ bound: (name: string, handler: any) => { if (name === "paste-files") paste = handler; }, getWindow: () => undefined, dialog: {},
    assertCurrent() { if (!active) throw new Error("Forest is no longer active"); },
    clipboard: { async read() { return [{ types: ["text/plain"], getType: () => { throw new Error("Text must not be read as file paths"); } }]; } } });
  const current = { store: { importFile() { read = true; } } };
  expect(await paste(current, "")).toEqual([]);
  active = false;
  await expect(paste(current, "")).rejects.toThrow("Forest is no longer active");
  expect(read).toBe(false);
});

test("dropped files use the same collision handling and preserve the original", async () => {
  const { registerFileImportHandlers } = require("../../src/host/ipc/file-import.ts");
  const root = await mkdtemp(join(tmpdir(), "forest-drop-"));
  const source = await mkdtemp(join(tmpdir(), "forest-drop-original-"));
  try {
    const store = await ForestStore.open(root);
    await mkdir(join(root, "Reading"));
    await writeFile(join(root, "Reading", "source.md"), "Existing");
    await writeFile(join(source, "source.md"), "Dropped");
    const handlers = new Map<string, any>();
    registerFileImportHandlers({ bound: (name: string, fn: any) => handlers.set(name, fn), clipboard: {},
      dialog: { showMessageBox: async () => ({ response: 0 }) }, getWindow: () => undefined });
    const result = await handlers.get("drop-files")({ store }, "Reading", [join(source, "source.md")]);
    expect(result[0].path).toBe("Reading/source (2).md");
    expect(await readFile(join(source, "source.md"), "utf8")).toBe("Dropped");
    expect(await readFile(join(root, "Reading", "source.md"), "utf8")).toBe("Existing");
    expect(await readFile(join(root, "Reading", "source (2).md"), "utf8")).toBe("Dropped");
  } finally { await rm(root, { recursive: true, force: true }); await rm(source, { recursive: true, force: true }); }
});
