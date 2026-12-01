const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { fork } = require("node:child_process");
const { once } = require("node:events");
const { ProjectStore } = require("../src/store.cjs");
const { Session, simulatedAnswer } = require("../src/session.cjs");

const source = { relativePath: "資料/River.pdf", revision: "a".repeat(64), pageIndex: 1, start: 5, end: 12,
  quote: "a quote", prefix: "Read ", suffix: " here." };

async function temp(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "drawbridge-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  return root;
}

test("opening v1 ignores incomplete temporary writes and keeps prior records through a subsequent commit", async t => {
  const root = await temp(t);
  const directory = path.join(root, ".drawbridge");
  const file = path.join(directory, "project.json");
  const fixture = await fs.readFile(path.join(__dirname, "fixtures", "project-v1.json"), "utf8");
  await fs.mkdir(directory);
  await fs.writeFile(file, fixture);
  await fs.writeFile(path.join(directory, "abandoned.tmp"), '{"version":');
  const session = new Session(await ProjectStore.open(root), { delayMs: () => 0 });
  t.after(() => session.close());
  assert.equal(await fs.readFile(file, "utf8"), fixture);
  const original = JSON.parse(fixture).conversations[0];
  await session.submit("other", original.source, "Does the link still work?", "q");
  await session.jobs.values().next().value.done;
  const saved = JSON.parse(await fs.readFile(file, "utf8"));
  assert.deepEqual(saved.conversations[0], original);
  assert.equal(saved.conversations[1].source.resourceId, original.source.resourceId);
});

test("each question is on disk before dispatch, streams locally, and reopens after copying", async t => {
  const root = await temp(t);
  const store = await ProjectStore.open(root);
  const dispatches = [];
  const updates = [];
  const session = new Session(store, {
    async *generate(input, options) {
      const disk = JSON.parse(await fs.readFile(store.file, "utf8"));
      const pending = disk.conversations[0].turns.at(-1);
      dispatches.push([pending.question, pending.attempts.at(-1).status]);
      yield* simulatedAnswer(input, options);
    },
    delayMs: () => 0, changed: (id, partial) => { if (partial) updates.push(id); }
  });
  t.after(() => session.close());
  await session.submit("root", source, "Why?", "q1");
  await session.jobs.values().next().value.done;
  await session.submit("root", source, "What follows?", "q2");
  await session.jobs.values().next().value.done;
  await session.submit("root", source, "What follows?", "q2");
  assert.deepEqual(dispatches, [["Why?", "Running"], ["What follows?", "Running"]]);
  assert.ok(updates.length >= 2);
  const saved = session.chat("root");
  assert.equal(saved.turns.length, 2);
  const firstAnswer = saved.turns[0].attempts[0].answer;
  assert.match(firstAnswer.text, /a quote/);
  assert.equal(firstAnswer.citesSource, true);
  assert.ok(saved.source.resourceId);
  await session.close();
  const copy = await temp(t);
  await fs.cp(root, copy, { recursive: true });
  const reopened = await ProjectStore.open(copy);
  t.after(() => reopened.close());
  assert.deepEqual(reopened.snapshot.conversations[0], saved);
  assert.ok(!JSON.stringify(reopened.snapshot).includes(root));
});

test("cancel and double retry preserve one current attempt and disregard late model text", async t => {
  const root = await temp(t);
  const store = await ProjectStore.open(root);
  const release = [];
  const errors = [];
  const notices = [];
  const session = new Session(store, {
    async *generate() { await new Promise(resolve => release.push(resolve)); yield "Finished"; },
    completed: id => notices.push(id), report: error => errors.push(error)
  });
  t.after(() => session.close());
  await session.submit("root", null, "Start here", "q");
  const original = session.chat("root").turns[0].attempts[0].id;
  const late = session.jobs.get(original).done;
  await session.cancel("root", "q", original);
  await Promise.all([session.retry("root", "q", original), session.retry("root", "q", original)]);
  const attempts = session.chat("root").turns[0].attempts;
  assert.equal(attempts.length, 2);
  assert.deepEqual(attempts.map(a => a.status), ["Cancelled", "Running"]);
  await session.cancel("root", "q", original);
  release[0]();
  await late;
  assert.equal(session.chat("root").turns[0].attempts[1].status, "Running");
  const current = session.jobs.get(attempts[1].id).done;
  release[1]();
  await current;
  assert.deepEqual(notices, ["root"]);
  assert.deepEqual(errors, []);
  const answer = session.chat("root").turns[0].attempts[1].answer;
  assert.equal(answer.citesSource, false);
  await session.retry("root", "q", attempts[1].id);
  assert.equal(session.chat("root").turns[0].attempts.length, 2);
});

test("a failed adapter leaves its question available to retry", async t => {
  const root = await temp(t);
  const session = new Session(await ProjectStore.open(root), {
    generate: (input, options) => simulatedAnswer(input, { ...options, delayMs: 0, fail: true })
  });
  t.after(() => session.close());
  await session.submit("root", null, "Why?", "q");
  await session.jobs.values().next().value.done;
  const turn = session.chat("root").turns[0];
  assert.equal(turn.question, "Why?");
  assert.equal(turn.attempts[0].status, "Failed");
  assert.match(turn.attempts[0].error, /Simulated/);
});

test("a second host cannot interrupt a live owner; process death enables recovery and in-place retry", async t => {
  const root = await temp(t);
  const child = fork(path.join(__dirname, "helpers", "pending.cjs"), [root], { silent: true });
  t.after(() => child.kill());
  const exit = once(child, "exit");
  const [accepted] = await Promise.race([once(child, "message"), exit.then(() => { throw new Error("Writer exited before accepting the question"); })]);
  const follower = await ProjectStore.open(root);
  t.after(() => follower.close());
  assert.equal(follower.writable, false);
  assert.equal(follower.snapshot.conversations[0].turns[0].attempts[0].status, "Running");
  await assert.rejects(follower.change(() => true), /read-only/);
  child.kill("SIGKILL");
  await exit;
  const session = new Session(await ProjectStore.open(root), { delayMs: () => 0 });
  t.after(() => session.close());
  assert.equal(session.store.writable, true);
  const before = session.chat("root");
  assert.equal(before.source.quote, "cross");
  assert.equal(before.turns[0].attempts[0].status, "Interrupted");
  await session.retry("root", "q", accepted);
  await session.jobs.values().next().value.done;
  const after = session.chat("root");
  assert.deepEqual(before.source, after.source);
  assert.equal(after.turns.length, 1);
  assert.deepEqual(after.turns[0].attempts.map(a => a.status), ["Interrupted", "Completed"]);
  assert.notEqual(after.turns[0].attempts[1].id, accepted);
});
