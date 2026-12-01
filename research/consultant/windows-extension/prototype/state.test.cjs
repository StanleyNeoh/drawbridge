const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { Store, beginAttempt, settleAttempt } = require("./state.cjs");

test("reopening restores the original anchor and retries only the interrupted attempt", async t => {
  const project = await fs.mkdtemp(path.join(os.tmpdir(), "drawbridge-test-"));
  t.after(() => fs.rm(project, { recursive: true, force: true }));
  const store = new Store(project);
  await store.load();
  const original = { id: "example", question: "Why?", anchor: { page: 1, quote: "A claim" } };
  const first = beginAttempt(original);
  await store.change(records => records.push(original));

  const reopened = new Store(project);
  await reopened.load();
  assert.deepEqual({ ...reopened.records[0] }, { ...original, status: "interrupted" });
  const second = await reopened.change(records => beginAttempt(records[0]));
  assert.notEqual(first, second);
  const stale = await reopened.change(records => settleAttempt(records[0], first, "complete", "old"));
  assert.equal(stale, false);
  const complete = await reopened.change(records => settleAttempt(records[0], second, "complete", "new"));
  assert.equal(complete, true);

  const finished = new Store(project);
  await finished.load();
  assert.deepEqual(finished.records[0].anchor, original.anchor);
  assert.equal(finished.records[0].answer, "new");
  assert.equal(finished.records[0].status, "complete");
});

test("serialized state updates preserve branches; a malformed snapshot is retained", async t => {
  const project = await fs.mkdtemp(path.join(os.tmpdir(), "drawbridge-test-"));
  t.after(() => fs.rm(project, { recursive: true, force: true }));
  const store = new Store(project);
  await store.load();
  await Promise.all([
    store.change(records => records.push({ id: "root" })),
    store.change(records => records.push({ id: "one", parentId: "root" })),
    store.change(records => records.push({ id: "two", parentId: "one" }))
  ]);
  const reopened = new Store(project);
  await reopened.load();
  assert.deepEqual(reopened.records.map(record => record.id), ["root", "one", "two"]);
  await fs.writeFile(reopened.file, "malformed");
  await assert.rejects(new Store(project).load(), SyntaxError);
  assert.equal(await fs.readFile(reopened.file, "utf8"), "malformed");
});

test("fallback restores a unique exact quote and declines an ambiguous match", async () => {
  const { matchingOffsets } = await import("./media/anchor.mjs");
  assert.deepEqual(matchingOffsets("same same", { start: 5, end: 9, quote: "same" }), [5, 9]);
  assert.deepEqual(matchingOffsets("a located quote", { start: 0, end: 5, quote: "quote" }), [10, 15]);
  assert.equal(matchingOffsets("repeat repeat", { start: 1, end: 7, quote: "repeat" }), undefined);
});
