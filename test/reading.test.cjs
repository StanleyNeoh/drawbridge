const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const os = require("node:os");
const { ProjectStore } = require("../src/store.cjs");
const { readPdf, resolvePdfSource, projectPdfPaths } = require("../src/project.cjs");
const { setBookmark, saveNote, deleteNote, rebindSources } = require("../src/reading.cjs");

async function setup(t) {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), "Drawbridge library "));
  t.after(() => fs.rm(temp, { recursive: true, force: true }));
  const root = path.join(temp, "Project");
  await fs.mkdir(root);
  const file = path.join(root, "Source.pdf");
  await fs.copyFile(path.join(__dirname, "fixtures/project/papers/Mixed pages.pdf"), file);
  const document = await readPdf(root, file);
  return { temp, root, file, document };
}

test("PDF moves require one in-project match and a replacement at the original path stays unavailable", async t => {
  const { temp, root, file, document } = await setup(t);
  const folder = path.join(root, "資料 notes");
  await fs.mkdir(folder);
  const moved = path.join(folder, "Moved.PDF");
  await fs.rename(file, moved);
  assert.equal((await resolvePdfSource(root, document)).relativePath, "資料 notes/Moved.PDF");
  await fs.copyFile(moved, file);
  assert.equal((await resolvePdfSource(root, document)).relativePath, "Source.pdf");
  await fs.writeFile(file, "%PDF-replacement");
  await assert.rejects(resolvePdfSource(root, document), /different PDF/);
  await fs.unlink(file);
  const copy = path.join(root, "Duplicate.pdf");
  await fs.copyFile(moved, copy);
  await assert.rejects(resolvePdfSource(root, document), /Multiple PDFs/);
  await fs.unlink(copy);
  await fs.rename(moved, path.join(temp, "Outside.pdf"));
  await fs.symlink(temp, path.join(root, "linked"), "junction");
  await assert.rejects(resolvePdfSource(root, document), /missing/);
  assert.deepEqual(await Array.fromAsync(projectPdfPaths(root)), []);
  assert.deepEqual(await Array.fromAsync(projectPdfPaths(root, { includeDirectories: true })), ["資料 notes/"]);
});

test("bookmarks and notes survive a copied project and a rename, and note edits do not change the anchored chat", async t => {
  const { temp, root, file, document } = await setup(t);
  const selection = { pageIndex: 0, start: 1, end: 4, quote: "abc", prefix: "a", suffix: "b" };
  const initial = await ProjectStore.open(root);
  try {
    await initial.change(snapshot => {
      snapshot.conversations.push({ id: "original", source: { ...selection, relativePath: document.relativePath,
        revision: document.revision, resourceId: "resource" }, turns: [{ id: "q", question: "First?",
        attempts: [{ id: "attempt", status: "Failed" }] }] });
      return true;
    });
    await Promise.all([setBookmark(initial, document, 1, true), setBookmark(initial, document, 1, true)]);
    await saveNote(initial, document, { selection, text: "Note" });
  } finally { await initial.close(); }
  const copy = path.join(temp, "Project copy");
  await fs.cp(root, copy, { recursive: true });
  const store = await ProjectStore.open(copy);
  try {
    const renamed = path.join(copy, "Renamed.pdf");
    await fs.rename(path.join(copy, path.basename(file)), renamed);
    const current = await resolvePdfSource(copy, document);
    await rebindSources(store, document, current);
    const { reading, conversations } = store.snapshot;
    assert.equal(reading.length, 2);
    assert.ok(reading.every(item => item.source.relativePath === "Renamed.pdf"));
    assert.equal(conversations[0].source.relativePath, "Renamed.pdf");
    const note = reading.find(item => item.kind === "note");
    await saveNote(store, current, { id: note.id, text: "Edited" });
    assert.equal(store.snapshot.reading.find(item => item.id === note.id).text, "Edited");
    await deleteNote(store, current, note.id);
    assert.deepEqual(store.snapshot.conversations, conversations);
    assert.equal(store.snapshot.reading[0].source.pageIndex, 1);
    await setBookmark(store, current, 1, false);
    assert.deepEqual(store.snapshot.reading, []);
  } finally { await store.close(); }
});

test("a case-only PDF rename resolves to its current spelling", async t => {
  const { root, file, document } = await setup(t);
  await fs.rename(file, path.join(root, "source.pdf"));
  assert.equal((await resolvePdfSource(root, document)).relativePath, "source.pdf");
});
