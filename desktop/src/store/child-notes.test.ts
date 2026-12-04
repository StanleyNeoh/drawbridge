import { expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseUuid, type NoteRecordV1, type ResourceRecord } from "../shared/forest-contracts";
import { ForestFiles } from "./files";
import { ForestStore } from "./forest-store";

function noteFrom(resource: ResourceRecord): NoteRecordV1 {
  if (resource.kind !== "markdown") throw new Error("Expected Markdown source");
  return {
    version: 1, id: parseUuid(randomUUID()), title: "Observation", body: "Saved note.",
    anchor: {
      version: 1, kind: "markdown-text", source: { ...resource, kind: resource.kind }, revision: resource.revision,
      text: { from: 0, to: 4, quote: "Text", prefix: "", suffix: "." },
    },
  };
}

test("Markdown children own their anchor and retain their identity across a parent move and removal", async () => {
  const root = await mkdtemp(join(tmpdir(), "drawbridge-child-note-"));
  try {
    await writeFile(join(root, "paper.md"), "Text.");
    await mkdir(join(root, "archive"));
    await mkdir(join(root, "archive/_paper.md_childrens"));
    await writeFile(join(root, "archive/_paper.md_childrens/Existing.md"), "User document.");
    const store = await ForestStore.open(root);
    const source = (await store.explorerSnapshot()).forest.resources.find(resource => resource.relativePath === "paper.md")!;
    const note = noteFrom(source);
    await expect(store.saveNote({ ...note, body: " \t " })).rejects.toThrow("Enter a note body");
    await store.saveNote(note);
    const saved = await store.readNote(note.id);
    expect(String(saved.relativePath)).toBe("_paper.md_childrens/Observation.md");
    expect(await readFile(join(root, saved.relativePath!), "utf8")).toBe(note.body);
    const metadata = JSON.parse(await readFile(join(root, ".meta/markdown", note.id + ".json"), "utf8"));
    expect(metadata).toMatchObject({ resourceId: note.id, parent: { kind: "markdown", id: source.resourceId },
      anchor: note.anchor, relativePath: saved.relativePath });
    expect(metadata.body).toBeUndefined();
    expect((await store.explorerSnapshot()).links[source.resourceId]).toMatchObject([
      { id: note.id, filename: "Observation.md", metaPath: `.meta/markdown/${note.id}.json` },
    ]);

    await store.moveEntry("paper.md", "archive", "file");
    const moved = await store.readNote(note.id);
    expect(String(moved.relativePath)).toBe(`archive/_paper.md-${source.resourceId.slice(0, 8)}_childrens/Observation.md`);
    expect(moved.anchor).toMatchObject({ source: { resourceId: source.resourceId, relativePath: "archive/paper.md" } });
    expect(await readFile(join(root, "archive/_paper.md_childrens/Existing.md"), "utf8")).toBe("User document.");
    await store.updateNote(note.id, "Updated", "Edited body.");
    expect((await store.readNote(note.id)).body).toBe("Edited body.");
    const target = { kind: "note" as const, id: note.id };
    const plan = await store.planDeletion(target);
    await store.confirmDeletion(target, plan);
    const reopened = await ForestStore.open(root);
    await expect(reopened.readNote(note.id)).rejects.toThrow("deleted note");
    expect((await reopened.readManifest()).resources.find(resource => resource.resourceId === note.id)?.deleted).toBe(true);
    expect((await reopened.explorerSnapshot()).notes).toHaveLength(0);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("legacy notes keep their IDs and original bytes and replay publication after a metadata fault", async () => {
  const root = await mkdtemp(join(tmpdir(), "drawbridge-child-note-legacy-"));
  try {
    await writeFile(join(root, "paper.md"), "Text.");
    const store = await ForestStore.open(root);
    const source = (await store.explorerSnapshot()).forest.resources[0];
    const note = noteFrom(source);
    const legacyPath = join(root, ".meta/notes", note.id + ".json");
    const legacy = JSON.stringify(note);
    await writeFile(legacyPath, legacy);
    const badPath = join(root, ".meta/notes", randomUUID() + ".json");
    await writeFile(badPath, "{");
    const write = ForestFiles.prototype.write;
    ForestFiles.prototype.write = function (name, ...args) {
      if (this.root === root && name === `.meta/markdown/${note.id}.json`) throw new Error("Interrupted note metadata write");
      return write.call(this, name, ...args);
    };
    try {
      await expect(ForestStore.open(root)).rejects.toThrow("Interrupted note metadata write");
    } finally {
      ForestFiles.prototype.write = write;
    }
    expect(await readFile(legacyPath, "utf8")).toBe(legacy);
    const recovered = await ForestStore.open(root);
    expect(await recovered.readNote(note.id)).toMatchObject(note);
    expect(await readFile(join(root, ".meta/notes-v1-backup", note.id + ".json"), "utf8")).toBe(legacy);
    expect(await readFile(badPath, "utf8")).toBe("{");
    const workspace = await recovered.explorerSnapshot();
    expect(workspace.notes).toHaveLength(1);
    expect(workspace.warnings).toEqual([expect.stringContaining(".meta/notes/")]);
    expect(workspace.forest.resources.filter(resource => resource.resourceId === note.id)).toHaveLength(1);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("node-level notes can attach to a user image and follow its folder move", async () => {
  const root = await mkdtemp(join(tmpdir(), "drawbridge-node-note-"));
  try {
    await writeFile(join(root, "chart.png"), Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+XOWQAAAAASUVORK5CYII=", "base64"));
    await mkdir(join(root, "figures"));
    const store = await ForestStore.open(root);
    const image = (await store.explorerSnapshot()).images[0];
    const note: NoteRecordV1 = {
      version: 1, id: parseUuid(randomUUID()), parent: { kind: "image", id: image.id }, body: "A node-level note.",
    };
    await expect(store.saveNote({ ...note, parent: { kind: "pdf", id: image.id } })).rejects.toThrow("parent file is unavailable");
    await store.saveNote(note);
    expect(await store.readNote(note.id)).toMatchObject(note);
    expect((await store.explorerSnapshot()).links[image.id][0].anchor).toBeUndefined();
    await store.moveEntry("chart.png", "figures", "file");
    expect(String((await store.readNote(note.id)).relativePath)).toBe("figures/_chart.png_childrens/Note.md");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
