const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const os = require("node:os");
const { ProjectStore } = require("../src/store.cjs");
const { Session } = require("../src/session.cjs");
const { answerRuns, visibleAnswer, validateBranches } = require("../src/branches.cjs");

test("canonical runs preserve the visible contents across Markdown formatting and inert links", () => {
  const runs = answerRuns("**The river** meets [the coast](https://example.org).\n\n`x = 2` and $y$.\n\n<script>inert</script>");
  assert.equal(visibleAnswer({ runs }), "The river meets the coast.\n\nx = 2 and $y$.\n\n<script>inert</script>");
  assert.ok(runs.some(run => run.style === "strong" && run.text === "The river"));
  assert.ok(runs.some(run => run.style === "link" && run.text === "the coast"));
  assert.ok(runs.some(run => run.style === "code" && run.text === "x = 2"));
});

test("branch snapshots pin completed answers, inherit through nested selections and survive reopening", async t => {
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), "drawbridge-branch-"));
  t.after(() => fs.rm(folder, { recursive: true, force: true }));
  const inputs = [];
  const session = new Session(await ProjectStore.open(folder), {
    async *generate(input, options) {
      inputs.push(input);
      if (input.question === "Other document") options.recordDetails({ provenance: { extendedContext: true } });
      yield "**Answer** to " + input.question;
    }
  });
  t.after(() => session.close());
  async function submit(id, question, provider, parent) {
    await session.submit(id, null, question, question, provider, parent);
    await Promise.all([...session.jobs.values()].map(job => job.done));
    const turn = session.chat(id).turns.at(-1);
    return { chatId: id, turnId: turn.id, answerId: turn.attempts.at(-1).answer.id, start: 0, end: 6, quote: "Answer" };
  }
  await submit("root", "Offline root", "simulator");
  await submit("root", "Other document", "deepseek");
  const anchor = await submit("root", "Chosen parent", "deepseek");
  await submit("root", "Later parent", "deepseek");
  await assert.rejects(session.submit("bad", null, "Bad", "bad", "simulator", { ...anchor, quote: "ndered" }), /Select text/);
  assert.equal(session.chat("bad"), undefined);
  const child = await submit("child", "Child question", "deepseek", anchor);
  assert.deepEqual(inputs.at(-1).history.map(message => message.content), ["Chosen parent", "**Answer** to Chosen parent"]);
  assert.equal(inputs.at(-1).selectedAnswer, "Answer");
  await submit("sibling", "Sibling question", "deepseek", anchor);
  await submit("child", "Later child", "deepseek");
  await submit("grandchild", "Nested", "simulator", child);
  assert.deepEqual(inputs.at(-1).history.filter(message => message.role === "user").map(message => message.content),
    ["Offline root", "Other document", "Chosen parent", "Child question"]);
  await submit("grandchild", "Normal follow-up", "deepseek");
  assert.deepEqual(inputs.at(-1).history.filter(message => message.role === "user").map(message => message.content),
    ["Chosen parent", "Child question"]);
  const grandchild = session.chat("grandchild");
  assert.equal(grandchild.rootId, "root");
  assert.deepEqual(grandchild.parent, child);
  assert.equal(grandchild.turns.length, 2);
  await session.close();
  const reopened = await ProjectStore.open(folder);
  t.after(() => reopened.close());
  assert.deepEqual(reopened.snapshot.conversations.find(c => c.id === "grandchild"), grandchild);
  const tampered = structuredClone(reopened.snapshot.conversations);
  const branch = tampered.find(c => c.id === "grandchild");
  const sibling = tampered.find(c => c.id === "sibling");
  branch.inherited.unshift({ chatId: sibling.id, turnId: sibling.turns[0].id, answerId: sibling.turns[0].attempts[0].answer.id });
  assert.throws(() => validateBranches(tampered), /history/);
});
