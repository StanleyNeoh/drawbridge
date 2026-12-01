const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { projectFolder, readPdf } = require("../src/project.cjs");
const { ProjectStore } = require("../src/store.cjs");

const fixture = path.join(__dirname, "fixtures", "project", "papers", "Mixed pages.pdf");

test("project selection explains empty, multi-root, virtual, network and remote workspaces", () => {
  const folder = { uri: { scheme: "file", fsPath: "C:\\Papers" } };
  assert.equal(projectFolder([folder]), folder.uri);
  assert.throws(() => projectFolder([]), /one local folder/);
  assert.throws(() => projectFolder([folder, folder]), /one local folder/);
  assert.throws(() => projectFolder([{ uri: { scheme: "untitled" } }]), /local project/);
  assert.throws(() => projectFolder([{ uri: { scheme: "file", authority: "share" } }]), /network shares/);
  assert.throws(() => projectFolder([{ uri: { scheme: "file", fsPath: "\\\\server\\papers" } }]), /network shares/);
  assert.throws(() => projectFolder([folder], "wsl"), /local desktop/);
});

test("PDF identity is relative, content-specific and constrained to the selected project", async t => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), "drawbridge-paths-"));
  t.after(() => fs.rm(temp, { recursive: true, force: true }));
  const root = path.join(temp, "Project");
  const nested = path.join(root, "研究 notes");
  const other = path.join(temp, "Project copy");
  await fs.mkdir(nested, { recursive: true });
  await fs.mkdir(other);
  const file = path.join(nested, "A paper.PDF");
  await fs.copyFile(fixture, file);
  const document = await readPdf(root, file);
  assert.equal(document.relativePath, "研究 notes/A paper.PDF");
  await fs.cp(root, other, { recursive: true });
  const duplicate = path.join(other, document.relativePath);
  assert.equal((await readPdf(other, duplicate)).revision, document.revision);
  await assert.rejects(readPdf(root, duplicate), /inside the current project/);
  await fs.symlink(other, path.join(root, "linked"), "junction");
  await assert.rejects(readPdf(root, path.join(root, "linked", document.relativePath)), /inside the current project/);
  await fs.writeFile(file, "%PDF-replacement");
  assert.notEqual((await readPdf(root, file)).revision, document.revision);
  await fs.unlink(file);
  await assert.rejects(readPdf(root, file), { code: "ENOENT" });
});

test("corrupt or newer snapshots and redirected storage are preserved", async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "drawbridge-invalid-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const dir = path.join(root, ".drawbridge");
  const file = path.join(dir, "project.json");
  await fs.mkdir(dir);
  for (const invalid of ["{", '{"version":2}', '{"version":1,"conversations":[{}]}']) {
    await fs.writeFile(file, invalid);
    await assert.rejects(ProjectStore.open(root));
    assert.equal(await fs.readFile(file, "utf8"), invalid);
  }
  const moved = path.join(root, "existing-data");
  await fs.rename(dir, moved);
  await fs.symlink(moved, dir, "junction");
  await assert.rejects(ProjectStore.open(root), /regular project directory/);
  assert.equal(await fs.readFile(path.join(moved, "project.json"), "utf8"), '{"version":1,"conversations":[{}]}');
});

test("anchor offsets restore repeated quotes and reject ambiguous or missing fallback matches", async () => {
  const { matchingOffsets } = await import("../media/anchor.mjs");
  const text = "east: noon\nwest: noon";
  const first = { start: 6, end: 10, quote: "noon", prefix: "east: ", suffix: "\nwest" };
  assert.deepEqual(matchingOffsets(text, first), [6, 10]);
  assert.deepEqual(matchingOffsets("x" + text, first), [7, 11]);
  assert.deepEqual(matchingOffsets("west: noon\neast: noon\nwest", first), [17, 21]);
  assert.equal(matchingOffsets(text, { ...first, start: 0, end: 4, prefix: "", suffix: "" }), undefined);
  assert.equal(matchingOffsets("empty", first), undefined);
});
