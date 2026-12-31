import { expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { chmod, cp, mkdir, mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { parseUuid, type NoteRecordV1, type ResourceRecord } from "../shared/forest-contracts";
import { ForestFiles } from "./files";
import { ForestStore } from "./forest-store";

function noteFrom(resource: ResourceRecord): NoteRecordV1 {
  if (resource.kind !== "markdown") throw new Error("Expected Markdown source");
  return {
    version: 1, id: parseUuid(randomUUID()), title: "Observation", body: "Saved note.",
    anchor: {
      version: 1, kind: "markdown-text", source: { ...resource, kind: resource.kind }, revision: resource.revision,
      text: { from: 4, to: 4, quote: "", prefix: "", suffix: "" },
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

test("Markdown Branches insert independent Anchor tags at the cursor and reject selections", async () => {
  const root = await mkdtemp(join(tmpdir(), "drawbridge-overlapping-note-"));
  try {
    const store = await ForestStore.open(root);
    const source = await store.createMarkdown("Parent.md", "First and second.");
    const parent = { kind: "markdown", id: source.resourceId } as const;
    async function create(title: string, select: (text: string) => [number, number]) {
      const { content, resource } = await store.readResource(source.resourceId);
      if (typeof content !== "string") throw new Error("Expected Markdown text");
      const [from, to] = select(content);
      const anchor = noteFrom(resource).anchor;
      if (anchor?.kind !== "markdown-text") throw new Error("Expected a Markdown Anchor");
      return store.createMarkdownBranch({ parent, title, body: "Branch body.", anchor: {
        ...anchor, text: { from, to, quote: content.slice(from, to), prefix: "", suffix: "" },
      } });
    }
    const first = await create("First branch", () => [5, 5]);
    const second = await create("Second branch", text => [text.indexOf("second") + 6, text.indexOf("second") + 6]);
    expect(first.status).toBe("saved");
    expect(second.status).toBe("saved");
    const before = await store.readResource(source.resourceId);
    expect(before.content).toContain("First[\u2693](_Parent.md_childrens/First%20branch.md)");
    expect(before.content).not.toContain(".meta/redirects/");
    expect((await create("Cursor", () => [2, 2])).status).toBe("saved");
    expect((await create("Selection", text => [0, text.length])).status).toBe("anchor-unavailable");
    const after = String((await store.readResource(source.resourceId)).content);
    expect(after.startsWith("Fi[\u2693](")).toBe(true);
    expect(after.split("<!--drawbridge:")).toHaveLength(4);
    expect((await store.explorerSnapshot()).notes).toHaveLength(3);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test.each(["Branch metadata", "Parent metadata", "Forest manifest", "journal retirement"])(
  "Markdown Branch replay preserves edits made after interruption at %s", async checkpoint => {
    const root = await mkdtemp(join(tmpdir(), "drawbridge-branch-replay-"));
    const write = ForestFiles.prototype.write;
    const remove = ForestFiles.prototype.remove;
    const journal = ".meta/child-note.pending.json";
    try {
      const store = await ForestStore.open(root);
      const source = await store.createMarkdown("Parent.md", "Text.");
      const { title = "", body, anchor } = noteFrom(source);
      const parent = { kind: "markdown", id: source.resourceId } as const;
      let metadata: string | undefined;
      ForestFiles.prototype.write = async function(name, data, ...options) {
        if (this.root === root) {
          if (name === journal) metadata = `.meta/markdown/${JSON.parse(String(data)).note.id}.json`;
          if (metadata && (checkpoint === "Branch metadata" && name === metadata ||
            checkpoint === "Parent metadata" && name === `.meta/markdown/${parent.id}.json` && JSON.parse(String(data)).childFolder ||
            checkpoint === "Forest manifest" && name === ".meta/write-forest.pending.json")) throw new Error("Interrupted publication");
        }
        return write.call(this, name, data, ...options);
      };
      ForestFiles.prototype.remove = async function(name, ...args) {
        if (this.root === root && checkpoint === "journal retirement" && name === journal) throw new Error("Interrupted publication");
        return remove.call(this, name, ...args);
      };
      await expect(store.createMarkdownBranch({ parent, anchor, title, body })).rejects.toThrow("Interrupted publication");
      ForestFiles.prototype.write = write;
      ForestFiles.prototype.remove = remove;
      const plan = JSON.parse(await readFile(join(root, journal), "utf8"));
      expect(await readFile(join(root, plan.path), "utf8")).toBe(body);
      await writeFile(join(root, plan.path), "Edited outside Drawbridge.");

      // Interrupt again, after publishing the recovery file and recording its location.
      ForestFiles.prototype.remove = async function(name, ...args) {
        if (this.root === root && name === journal) throw new Error("Interrupted resolution");
        return remove.call(this, name, ...args);
      };
      await expect(ForestStore.open(root)).rejects.toThrow("Interrupted resolution");
      ForestFiles.prototype.remove = remove;
      const reopened = await ForestStore.open(root);
      await reopened.createMarkdown("Unrelated.md", "Independent work.");
      const verified = await ForestStore.open(root);
      const workspace = await verified.explorerSnapshot();
      const branch = await verified.readNote(plan.note.id);
      expect(branch.body).toBe(body);
      expect(branch.relativePath).toContain(".recovered-");
      expect(await readFile(join(root, plan.path), "utf8")).toBe("Edited outside Drawbridge.");
      expect(workspace.links[parent.id].map(node => node.id)).toEqual([plan.note.id]);
      expect(plan.markdown.anchor.redirectPath).toBeUndefined();
      expect((await verified.readResource(parent.id)).content).toContain("](" + branch.relativePath + ")");
      expect(workspace.warnings).toContainEqual(expect.stringContaining(branch.relativePath!));
      expect(workspace.forest.resources.filter(file => file.relativePath.includes(".recovered-"))).toHaveLength(1);
      await expect(readFile(join(root, journal))).rejects.toHaveProperty("code", "ENOENT");
    } finally {
      ForestFiles.prototype.write = write;
      ForestFiles.prototype.remove = remove;
      await rm(root, { recursive: true, force: true });
    }
  }, 20_000);

test("a conflicting Markdown Branch update keeps its Reference and saves the intended edit separately", async () => {
  const root = await mkdtemp(join(tmpdir(), "drawbridge-branch-update-"));
  const write = ForestFiles.prototype.write;
  try {
    const store = await ForestStore.open(root);
    const source = await store.createMarkdown("Parent.md", "Text.");
    const parent = { kind: "markdown", id: source.resourceId } as const;
    const branch = await store.createMarkdownBranch({ parent, title: "Child", body: "Original." });
    if (branch.status !== "saved") throw new Error("Expected a saved Branch");
    const note = await store.readNote(branch.id);
    let changed = false;
    ForestFiles.prototype.write = async function(name, ...args) {
      await write.call(this, name, ...args);
      if (this.root === root && name === ".meta/child-note.pending.json" && !changed) {
        changed = true;
        await writeFile(join(root, note.relativePath!), "External edit.");
      }
    };
    await expect(store.updateNote(note.id, "New title", "Drawbridge edit.")).rejects.toThrow(/saved in .*\.recovered-/);
    ForestFiles.prototype.write = write;
    const reopened = await ForestStore.open(root);
    await reopened.createMarkdown("Other.md", "Independent work.");
    const verified = await ForestStore.open(root);
    expect(await verified.readNote(note.id)).toMatchObject({ relativePath: note.relativePath, title: "Child", body: "External edit.", parent });
    const drafts = (await verified.explorerSnapshot()).forest.resources.filter(file => file.relativePath.includes(".recovered-"));
    expect(drafts).toHaveLength(1);
    expect((await verified.readResource(drafts[0].resourceId)).content).toBe("Drawbridge edit.");
  } finally {
    ForestFiles.prototype.write = write;
    await rm(root, { recursive: true, force: true });
  }
});

test("Branch replay preserves an Image Anchor capture and never claims an independently placed identical document", async () => {
  const root = await mkdtemp(join(tmpdir(), "drawbridge-region-branch-placement-"));
  const publish = ForestFiles.prototype.publishStagedFile;
  try {
    const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+XOWQAAAAASUVORK5CYII=", "base64");
    await writeFile(join(root, "Image.png"), png);
    const store = await ForestStore.open(root);
    const image = (await store.explorerSnapshot()).images[0];
    if (image.storage !== "user") throw new Error("Expected a user Image");
    const anchor = { version: 1, kind: "image-region", screenshotId: parseUuid(randomUUID()), revision: image.revision,
      source: { kind: "image", resourceId: image.id, relativePath: image.relativePath },
      region: { x: 0, y: 0, width: 1, height: 1 } } as const;
    ForestFiles.prototype.publishStagedFile = async function(from, ...args) {
      if (this.root === root && from.startsWith(".meta/child-markdown-")) throw new Error("Interrupted placement");
      return publish.call(this, from, ...args);
    };
    const parent = { kind: "image" as const, id: image.id };
    await expect(store.createMarkdownBranch({ parent, anchor, capture: png, title: "Region", body: "Same bytes." }))
      .rejects.toThrow("Interrupted placement");
    ForestFiles.prototype.publishStagedFile = publish;
    const plan = JSON.parse(await readFile(join(root, ".meta/child-note.pending.json"), "utf8"));
    await writeFile(join(root, plan.path), "Same bytes.");
    const reopened = await ForestStore.open(root);
    const saved = await reopened.readNote(plan.note.id);
    expect(saved).toMatchObject({ body: "Same bytes.", anchor });
    expect(saved.relativePath).not.toBe(plan.path);
    expect(await readFile(join(root, plan.path), "utf8")).toBe("Same bytes.");
    expect(await reopened.readScreenshot(anchor.screenshotId)).toEqual(png);
    expect((await reopened.explorerSnapshot()).links[parent.id].map(child => child.id)).toEqual([plan.note.id]);
  } finally {
    ForestFiles.prototype.publishStagedFile = publish;
    await rm(root, { recursive: true, force: true });
  }
});

test("deleting an anchored Markdown Document restores its Parent's text", async () => {
  const root = await mkdtemp(join(tmpdir(), "drawbridge-delete-anchored-note-"));
  try {
    await writeFile(join(root, "paper.md"), "Text.");
    const store = await ForestStore.open(root);
    const source = (await store.explorerSnapshot()).forest.resources[0];
    const { title = "", body, anchor } = noteFrom(source);
    const result = await store.createMarkdownBranch({ parent: { kind: "markdown", id: source.resourceId }, anchor, title, body });
    if (result.status !== "saved") throw new Error("Expected a saved branch");
    expect(await readFile(join(root, "paper.md"), "utf8")).toContain("[\u2693](_paper.md_childrens/Observation.md)");
    const target = { kind: "note", id: result.id } as const;
    await store.confirmDeletion(target, await store.planDeletion(target));
    expect(await readFile(join(root, "paper.md"), "utf8")).toBe("Text.");
  } finally { await rm(root, { recursive: true, force: true }); }
});

test.each(["legacy", "permissions"])("link maintenance preserves a protected Parent and permits reopening (%s)", async protection => {
  const root = await mkdtemp(join(tmpdir(), "drawbridge-protected-parent-"));
  try {
    const store = await ForestStore.open(root);
    const source = await store.createMarkdown("paper.md", "Text.");
    const { title = "", body, anchor } = noteFrom(source);
    const result = await store.createMarkdownBranch({ parent: { kind: "markdown", id: source.resourceId }, anchor, title, body });
    if (result.status !== "saved") throw new Error("Expected a saved branch");
    const path = join(root, "paper.md");
    if (protection === "legacy") await writeFile(path, Buffer.concat([Buffer.from("café ", "latin1"), await readFile(path)]));
    else await chmod(path, 0o444);
    const before = await readFile(path);
    const target = { kind: "note", id: result.id } as const;
    await store.confirmDeletion(target, await store.planDeletion(target));
    expect((await store.explorerSnapshot()).warnings.join(" ")).toContain("Skipped Anchor Tag maintenance in paper.md");
    const reopened = await ForestStore.open(root);
    expect((await reopened.explorerSnapshot()).notes).toHaveLength(0);
    expect(await readFile(path)).toEqual(before);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("a new Markdown branch requires a current Anchor and can explicitly save under the same Parent", async () => {
  const root = await mkdtemp(join(tmpdir(), "drawbridge-markdown-branch-"));
  try {
    const path = join(root, "paper.md");
    await writeFile(path, "Text.");
    const store = await ForestStore.open(root);
    const source = (await store.explorerSnapshot()).forest.resources[0];
    const { title = "", body, anchor } = noteFrom(source);
    const parent = { kind: "markdown", id: source.resourceId } as const;
    await store.writeMarkdown(parent.id, source.revision, "A replacement passage.");
    expect(await store.createMarkdownBranch({ parent, anchor, title, body })).toEqual({ status: "anchor-unavailable" });
    expect((await store.explorerSnapshot()).notes).toHaveLength(0);
    expect(await readFile(path, "utf8")).toBe("A replacement passage.");

    const result = await store.createMarkdownBranch({ parent, title, body });
    if (result.status !== "saved") throw new Error("Expected an Unanchored Branch Node");
    expect(await store.readNote(result.id)).toMatchObject({ title, body, parent });
    expect((await store.readNote(result.id)).anchor).toBeUndefined();
    const empty = await store.createMarkdownBranch({ parent, title: "Title only", body: "" });
    if (empty.status !== "saved") throw new Error("Expected a Markdown Document");
    const saved = await store.readNote(empty.id);
    expect(saved).toMatchObject({ title: "Title only", body: "", parent });
    expect(await readFile(join(root, saved.relativePath!), "utf8")).toBe("");
    await expect(store.createMarkdownBranch({ parent, title: "  ", body: "" })).rejects.toThrow("Enter a document title");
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

test.each([[false], [true]])("a pending descendant Markdown Document defers Conversation deletion (nested: %s)", async nested => {
  const parent = await mkdtemp(join(tmpdir(), "drawbridge-pending-child-deletion-"));
  try {
    const root = join(parent, "Forest");
    await mkdir(join(root, "archive"), { recursive: true });
    const store = await ForestStore.open(root);
    const createConversation = (label: string) => {
      const id = parseUuid(randomUUID());
      const treeId = parseUuid(randomUUID());
      return store.createChat({ version: 1, id, treeId, label, turns: [] },
        { version: 1, id: treeId, title: label, root: { kind: "chat", chatId: id }, overrides: {} });
    };
    const conversation = await createConversation("Research");
    const independent = await createConversation("Independent research");
    const note = { version: 1 as const, id: parseUuid(randomUUID()), body: "Saved observation.",
      parent: { kind: "chat" as const, id: conversation.id } };
    await store.saveNote(note);
    const movedNote = nested ? { ...note, id: parseUuid(randomUUID()), parent: { kind: "markdown" as const, id: note.id } } : note;
    if (nested) await store.saveNote(movedNote);
    const savedPath = (await store.readNote(movedNote.id)).relativePath!;
    const folder = dirname(savedPath);
    const target = { kind: "conversation" as const, id: conversation.id };
    const earlier = await store.planDeletion(target);
    const affectedIds = [...new Set([note.id, movedNote.id])].sort();
    expect(earlier.notes).toEqual(affectedIds);

    const move = ForestFiles.prototype.move;
    ForestFiles.prototype.move = async function (from, ...args) {
      if (this.root === root && from === folder) throw new Error("Interrupted child folder move");
      return move.call(this, from, ...args);
    };
    try {
      await expect(store.moveEntry(folder, "archive", "folder")).rejects.toThrow("Interrupted child folder move");
    } finally {
      ForestFiles.prototype.move = move;
    }

    const copy = join(parent, "Copied Forest");
    await cp(root, copy, { recursive: true });
    const destination = join(copy, "archive", basename(folder));
    await cp(join(copy, folder), destination, { recursive: true });
    const pending = await ForestStore.open(copy);
    expect((await pending.explorerSnapshot()).notes.map(item => item.id)).toEqual(nested ? [note.id] : []);
    await expect(pending.readNote(movedNote.id)).rejects.toThrow("move is still pending");
    await expect(pending.planDeletion(target)).rejects.toThrow("move is still pending");
    await expect(pending.confirmDeletion(target, earlier)).rejects.toThrow("move is still pending");
    expect((await pending.readChat(conversation.id)).id).toBe(conversation.id);

    const independentTarget = { kind: "conversation" as const, id: independent.id };
    await pending.confirmDeletion(independentTarget, await pending.planDeletion(independentTarget));
    expect((await pending.explorerSnapshot()).chats.map(chat => chat.id)).toEqual([conversation.id]);

    await rename(destination, join(parent, "Conflicting folder"));
    const recovered = await ForestStore.open(copy);
    expect(await recovered.readNote(movedNote.id)).toMatchObject({ ...movedNote, relativePath: `archive/${basename(folder)}/${basename(savedPath)}` });
    const plan = await recovered.planDeletion(target);
    expect(plan.notes).toEqual(affectedIds);
    const movedPath = join(copy, (await recovered.readNote(movedNote.id)).relativePath!);
    await writeFile(movedPath, "Observation edited after preview.");
    await expect(recovered.confirmDeletion(target, plan)).rejects.toThrow("The affected research changed");
    await recovered.confirmDeletion(target, await recovered.planDeletion(target));
    expect((await (await ForestStore.open(copy)).explorerSnapshot()).chats).toEqual([]);
    await expect(recovered.readNote(note.id)).rejects.toThrow("deleted note");
    await expect(recovered.readNote(movedNote.id)).rejects.toThrow("deleted note");
    await expect(readFile(movedPath)).rejects.toHaveProperty("code", "ENOENT");
  } finally {
    await rm(parent, { recursive: true, force: true });
  }
});

test("opening legacy Markdown notes preserves existing keys and historical excerpts without guessing a tag", async () => {
  const root = await mkdtemp(join(tmpdir(), "drawbridge-legacy-location-"));
  try {
    const linkId = "file:" + randomUUID();
    const text = "Text. Text. [⚓](_paper.md_childrens/Tagged.md)<!--drawbridge:" + linkId + "-->";
    await writeFile(join(root, "paper.md"), text);
    const store = await ForestStore.open(root);
    const source = (await store.explorerSnapshot()).forest.resources[0];
    const tagged = noteFrom(source), quoted = noteFrom(source);
    if (tagged.anchor?.kind !== "markdown-text" || quoted.anchor?.kind !== "markdown-text") throw new Error("Expected Markdown");
    tagged.title = "Tagged";
    Object.assign(tagged.anchor, { linkId });
    quoted.anchor.text = { from: 0, to: 4, quote: "Text", prefix: "", suffix: "." };
    for (const note of [tagged, quoted]) {
      await writeFile(join(root, ".meta/notes", note.id + ".json"), JSON.stringify(note));
    }
    for (let pass = 0; pass < 2; pass++) {
      const reopened = await ForestStore.open(root);
      for (const note of [tagged, quoted]) {
        expect(await reopened.readNote(note.id)).toMatchObject(note);
        expect(await readFile(join(root, ".meta/notes-v1-backup", note.id + ".json"), "utf8")).toBe(JSON.stringify(note));
      }
      expect(await readFile(join(root, "paper.md"), "utf8")).toBe(text);
    }
  } finally { await rm(root, { recursive: true, force: true }); }
});
