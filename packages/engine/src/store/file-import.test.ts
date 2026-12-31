import { expect, test } from "bun:test";
import { mkdtemp, mkdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ForestStore } from "./forest-store";

test("copied Markdown Documents appear and open in the chosen Forest folder while originals remain intact", async () => {
  const root = await mkdtemp(join(tmpdir(), "forest-import-"));
  const sources = await mkdtemp(join(tmpdir(), "forest-sources-"));
  try {
    await mkdir(join(root, "Reading"));
    const source = join(sources, "Research.md");
    await writeFile(source, "# Research\nOriginal material.\n");
    const store = await ForestStore.open(root);
    expect(await store.importFile(source, "Reading")).toMatchObject({ status: "copied", path: "Reading/Research.md" });
    const workspace = await (await ForestStore.open(root)).explorerSnapshot();
    const document = workspace.forest.resources.find(file => file.relativePath === "Reading/Research.md")!;
    expect(workspace.availableResourceIds).toContain(document.resourceId);
    expect((await store.readResource(document.resourceId)).content).toBe("# Research\nOriginal material.\n");
    expect(await readFile(source, "utf8")).toBe("# Research\nOriginal material.\n");
  } finally { await rm(root, { recursive: true, force: true }); await rm(sources, { recursive: true, force: true }); }
});

test("collisions never silently overwrite and replacement preserves saved References and stale Anchors", async () => {
  const root = await mkdtemp(join(tmpdir(), "forest-replace-"));
  const source = await mkdtemp(join(tmpdir(), "forest-replace-source-"));
  try {
    const store = await ForestStore.open(root);
    const parent = await store.createMarkdown("source.md", "Original passage.");
    const anchor = { version: 1 as const, kind: "markdown-text" as const, source: { ...parent, kind: "markdown" as const }, revision: parent.revision,
      text: { from: 8, to: 8, quote: "", prefix: "", suffix: "" } };
    const child = await store.createMarkdownBranch({ parent: { kind: "markdown", id: parent.resourceId }, anchor, title: "Connected research", body: "A saved observation." });
    expect(child.status).toBe("saved");
    await writeFile(join(source, "source.md"), "Replacement passage.");
    const before = await store.explorerSnapshot();
    const collision = await store.importFile(join(source, "source.md"), "");
    expect(collision.status).toBe("collision");
    if (collision.status !== "collision") throw new Error("Expected a collision");
    expect((await store.readResource(parent.resourceId)).content).toContain("Original");
    expect(await store.importFile(join(source, "source.md"), "", { action: "cancel", version: collision.version })).toMatchObject({ status: "cancelled" });
    expect(await store.importFile(join(source, "source.md"), "", { action: "replace", version: collision.version })).toMatchObject({ status: "replaced" });
    const reopened = await ForestStore.open(root);
    const after = await reopened.explorerSnapshot();
    const savedChild = after.forest.resources.find(file => file.resourceId === (child.status === "saved" && child.id))!;
    const previousChild = before.forest.resources.find(file => file.resourceId === savedChild.resourceId)!;
    expect(savedChild.parent).toEqual(previousChild.parent);
    expect(savedChild.anchor).toEqual(previousChild.anchor);
    expect(savedChild.anchor?.revision).toBe(parent.revision);
    expect((await reopened.readResource(parent.resourceId)).content).toBe("Replacement passage.");
    expect(await readFile(join(source, "source.md"), "utf8")).toBe("Replacement passage.");
  } finally { await rm(root, { recursive: true, force: true }); await rm(source, { recursive: true, force: true }); }
});

test("invalid, occupied and linked targets fail safely, changed replacements require review, and names keep both", async () => {
  const root = await mkdtemp(join(tmpdir(), "forest-import-target-"));
  const sources = await mkdtemp(join(tmpdir(), "forest-target-sources-"));
  try {
    const store = await ForestStore.open(root);
    const source = join(sources, "Same.md");
    await writeFile(source, "Copied content.");
    await writeFile(join(root, "same.md"), "Existing content.");
    await writeFile(join(root, "Same (2).md"), "Another existing copy.");
    await symlink(sources, join(root, "linked"), "dir");
    expect(await store.importFile(source, "linked")).toMatchObject({ status: "failed", message: expect.stringContaining("Linked") });
    expect(await store.importFile(source, ".meta")).toMatchObject({ status: "failed" });
    expect(await store.importFile(source, "../outside")).toMatchObject({ status: "failed" });
    expect(await store.importFile(source, "missing")).toMatchObject({ status: "failed", message: expect.stringContaining("unavailable") });
    expect(await store.importFile(source, "same.md")).toMatchObject({ status: "failed", message: expect.stringContaining("folder") });
    const collision = await store.importFile(source, "");
    if (collision.status !== "collision") throw new Error("Expected collision");
    await writeFile(join(root, "same.md"), "Changed while reviewing.");
    expect(await store.importFile(source, "", { action: "replace", version: collision.version })).toMatchObject({ status: "failed", message: expect.stringContaining("changed") });
    expect(await readFile(join(root, "same.md"), "utf8")).toBe("Changed while reviewing.");
    expect(await store.importFile(source, "", { action: "keep-both", version: collision.version })).toMatchObject({ status: "copied", path: "Same (3).md" });
  } finally { await rm(root, { recursive: true, force: true }); await rm(sources, { recursive: true, force: true }); }
});

test("reserved and hidden Forest locations cannot produce an invisible successful import", async () => {
  const root = await mkdtemp(join(tmpdir(), "forest-import-reserved-"));
  const sources = await mkdtemp(join(tmpdir(), "forest-import-hidden-"));
  try {
    const store = await ForestStore.open(root);
    await mkdir(join(root, ".git"));
    await writeFile(join(sources, "source.md"), "Visible research.");
    await writeFile(join(sources, "_source.md"), "Hidden research.");
    expect(await store.importFile(join(sources, "source.md"), ".git")).toMatchObject({ status: "failed", message: expect.stringContaining("Reserved") });
    expect(await store.importFile(join(sources, "_source.md"), "")).toMatchObject({ status: "failed", message: expect.stringContaining("Rename") });
  } finally { await rm(root, { recursive: true, force: true }); await rm(sources, { recursive: true, force: true }); }
});

test("replacement targets the exact filename when a Forest has case-distinct siblings", async () => {
  const root = await mkdtemp(join(tmpdir(), "forest-import-case-"));
  const source = await mkdtemp(join(tmpdir(), "forest-source-case-"));
  try {
    await writeFile(join(root, "Source.md"), "upper");
    try { await writeFile(join(root, "source.md"), "lower", { flag: "wx" }); }
    catch (error) { if ((error as NodeJS.ErrnoException).code === "EEXIST") return; throw error; }
    const store = await ForestStore.open(root);
    for (const name of ["Source.md", "source.md"]) {
      const file = join(source, name);
      await writeFile(file, name);
      const collision = await store.importFile(file, "");
      if (collision.status !== "collision") throw new Error("Expected a collision");
      expect(collision.path).toBe(name);
      expect((await store.importFile(file, "", { action: "replace", version: collision.version })).status).toBe("replaced");
    }
    for (const name of ["Source.md", "source.md"]) expect(await readFile(join(root, name), "utf8")).toBe(name);
  } finally { await rm(root, { recursive: true, force: true }); await rm(source, { recursive: true, force: true }); }
});
