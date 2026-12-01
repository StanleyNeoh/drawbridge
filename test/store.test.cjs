const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const os = require("node:os");
const { fork } = require("node:child_process");
const { once } = require("node:events");
const { ProjectStore } = require("../src/store.cjs");

const seedFile = path.join(__dirname, "fixtures", "project-v1.json");
async function seededProject(t) {
  const base = await fs.mkdtemp(path.join(os.tmpdir(), "drawbridge-store-"));
  t.after(() => fs.rm(base, { recursive: true, force: true }));
  const root = path.join(base, "Research 資料");
  const directory = path.join(root, ".drawbridge");
  const file = path.join(directory, "project.json");
  await fs.mkdir(directory, { recursive: true });
  const seed = await fs.readFile(seedFile, "utf8");
  await fs.writeFile(file, seed);
  return { base, root, directory, file, seed };
}

async function host(root, mode) {
  const child = fork(path.join(__dirname, "helpers", "store-process.cjs"), [root, mode], { silent: true });
  const exit = once(child, "exit");
  const message = () => Promise.race([
    once(child, "message").then(([value]) => { if (value.error) throw new Error(value.error); return value; }),
    exit.then(([code]) => { throw new Error("Store fixture host exited before responding (" + code + ")."); })
  ]);
  assert.deepEqual(await message(), { ready: true });
  return { child, exit, message };
}

test("losing an OS writer during either staging phase preserves the authoritative v1 record", async t => {
  const { base, root, directory, file, seed } = await seededProject(t);
  for (const phase of ["partial", "flushed"]) {
    const writer = await host(root, phase);
    const staged = writer.message();
    writer.child.send("start");
    try {
      assert.deepEqual(await staged, { staged: true });
      assert.equal(await fs.readFile(file, "utf8"), seed);
      const secondary = await ProjectStore.open(root);
      try {
        assert.equal(secondary.writable, false);
        await assert.rejects(secondary.change(() => true), /read-only/);
      } finally { await secondary.close(); }
    } finally {
      writer.child.kill("SIGKILL");
      await writer.exit;
    }
    assert.ok((await fs.readdir(directory)).some(name => name.endsWith(".tmp")));
    const copy = path.join(base, "Portable " + phase);
    await fs.cp(root, copy, { recursive: true });
    const recovered = await ProjectStore.open(copy);
    try {
      assert.equal(recovered.writable, true);
      assert.deepEqual(recovered.snapshot, JSON.parse(seed));
      await recovered.change(snapshot => { snapshot.conversations[0].title = "Recovered"; return true; });
      assert.equal(JSON.parse(await fs.readFile(recovered.file)).conversations[0].title, "Recovered");
    } finally { await recovered.close(); }
  }
});

test("simultaneous OS processes elect a single writer, and closing it permits the next acquisition", async t => {
  const { root } = await seededProject(t);
  const hosts = await Promise.all([host(root, "race"), host(root, "race")]);
  try {
    const results = hosts.map(worker => worker.message());
    hosts.forEach(worker => worker.child.send("start"));
    assert.deepEqual((await Promise.all(results)).map(result => result.writable).sort(), [false, true]);
  } finally {
    for (const worker of hosts) worker.child.send("close");
    await Promise.all(hosts.map(worker => worker.exit));
  }
  const reopened = await ProjectStore.open(root);
  try { assert.equal(reopened.writable, true); }
  finally { await reopened.close(); }
});

test("malformed additive records and ambiguous identities are rejected without replacing the project file", async t => {
  const { root, file, seed } = await seededProject(t);
  for (const corrupt of [
    snapshot => snapshot.conversations.push(structuredClone(snapshot.conversations[0])),
    (_, chat) => chat.turns.push(structuredClone(chat.turns[0])),
    (_, chat, attempt) => chat.turns[0].attempts.push(structuredClone(attempt)),
    (snapshot, chat) => { snapshot.chatFolders = [{ id: "f", name: "Notes" }, { id: "g", name: "NOTES" }]; chat.folderId = "f"; },
    snapshot => { snapshot.chatFolders = null; },
    (_, chat) => { chat.source.resourceId = ""; },
    (_, chat) => { chat.folderId = "missing-folder"; },
    snapshot => { snapshot.searchSettings = { excluded: ["../private/"] }; },
    (_, chat) => { chat.searchSettings = { carried: "yes" }; },
    (_, chat) => { chat.turns[0].otherPdfChoice = "always"; },
    (_, chat, attempt) => { attempt.evidence = [{ kind: "web", id: "W1", url: "file:///local" }]; },
    (_, chat, attempt) => { attempt.provenance = { reports: [{ relativePath: "../external.pdf" }] }; },
    (_, chat, attempt) => { attempt.provenance = { unknown: true }; },
    (_, chat, attempt) => { attempt.provenance = { reports: [{ relativePath: "x.pdf", unavailable: "yes" }] }; },
    (_, chat, attempt) => { attempt.provenance = { citations: ["E2"] }; },
    (_, chat, attempt) => { attempt.unread = []; },
    (_, chat, attempt) => { attempt.startedAt = "yesterday"; },
    (_, chat, attempt) => { attempt.usage = {}; },
    (_, chat, attempt) => { attempt.usage = { inputTokens: -1, outputTokens: 0 }; }
  ]) {
    const snapshot = JSON.parse(seed);
    const chat = snapshot.conversations[0];
    corrupt(snapshot, chat, chat.turns[0].attempts[0]);
    const invalid = JSON.stringify(snapshot);
    await fs.writeFile(file, invalid);
    await assert.rejects(ProjectStore.open(root));
    assert.equal(await fs.readFile(file, "utf8"), invalid);
  }
  await fs.writeFile(file, seed);
  const store = await ProjectStore.open(root);
  try {
    await assert.rejects(store.change(snapshot => { snapshot.searchSettings = { web: "unsupported" }; return true; }), /settings/);
    assert.equal(await fs.readFile(file, "utf8"), seed);
    assert.deepEqual(store.snapshot, JSON.parse(seed));
    await store.change(snapshot => {
      snapshot.conversations[0].turns[0].attempts[0].provenance = { reports: [
        { limitedResources: true }, { relativePath: "gone.pdf", unavailable: true },
        { version: 1, relativePath: "no-outline.pdf", revision: "b".repeat(64), other: true,
          examined: [0], skipped: [], gaps: [], limited: false, sectionFallback: true }
      ] };
      return true;
    });
  } finally { await store.close(); }
});
