const test = require("node:test");
const assert = require("node:assert/strict");
const { renameChat, childrenOf, moveChat, saveFolder, removeFolder, buildSearchIndex, searchConversations, readTitle } = require("../src/conversations.cjs");
const { referenceText, referencesIn, resolveReference, stripReferences } = require("../src/references.cjs");
const { Session } = require("../src/session.cjs");

function chat(id, question, answer) {
  return { id, source: null, turns: [{ id: "first", question, attempts: [{
    id: "attempt", status: "Completed", answer: { id: "version", text: answer }
  }] }] };
}

test("filters retain the precise branch match inside its root, including unavailable resources", () => {
  const root = chat("root", "River?", "An estuary.");
  root.source = { relativePath: "papers/River.pdf", quote: "The river bends." };
  const child = chat("child", "Why this turn?", "River bank: West");
  child.rootId = root.id;
  child.parent = { chatId: root.id, quote: "estuary" };
  const other = chat("other", "River observations", "Elsewhere.");
  const index = buildSearchIndex({ conversations: [root, child, other] });
  const missing = new Set(["root"]);
  const [group] = searchConversations(index, { query: "BANK", resource: "papers/River.pdf", types: ["Message"], unavailableOnly: true }, missing);
  assert.equal(group.title, "River?");
  assert.equal(group.unavailable, true);
  assert.deepEqual(group.hits, [{ type: "Message", snippet: "River bank: West", chatId: "child", turnId: "first", target: "answer" }]);
  assert.equal(searchConversations(index, { query: "estuary", types: ["Source excerpt"] })[0].hits[0].chatId, "child");
  assert.equal(searchConversations(index, { query: "River", resource: "papers/Other.pdf" }).length, 0);
  assert.equal(searchConversations(index, { query: "", unavailableOnly: true }, new Set()).length, 0);
});

test("folder changes preserve tree IDs, labels and references on a copied project", () => {
  const root = chat("root", "Root?", "Another answer");
  const child = chat("child", "Branch?", "A second answer");
  child.parent = { chatId: root.id };
  child.rootId = "root";
  const snapshot = { conversations: [root, child] };
  saveFolder(snapshot, undefined, "Research");
  const [folder] = snapshot.chatFolders;
  moveChat(snapshot, root.id, folder.id);
  saveFolder(snapshot, folder.id, "River notes");
  renameChat(snapshot, child.id, "Meanders");
  const ref = referenceText(child, { turnId: "first", answerId: "version", start: 2, end: 8 });
  const copy = structuredClone(snapshot);
  const [folderEntry] = childrenOf(copy);
  assert.equal(folderEntry.name, "River notes");
  assert.deepEqual(childrenOf(copy, folderEntry), [root]);
  assert.deepEqual(childrenOf(copy, root), [child]);
  assert.deepEqual(referencesIn("One " + ref + ". Two " + ref), [ref]);
  assert.equal(resolveReference(copy.conversations, ref).anchor.quote, "second");
  assert.equal(stripReferences("Explain " + ref + "."), "Explain (local conversation reference).");
  assert.throws(() => resolveReference([], ref), /unavailable/);
  assert.throws(() => resolveReference(copy.conversations, ref.replace("2-8", "1-99")), /Select text/);
  assert.throws(() => moveChat(copy, "child", folder.id), /root/);
  assert.throws(() => saveFolder(copy, undefined, "RIVER NOTES"), /exists/);
  removeFolder(copy, folder.id);
  assert.equal(childrenOf(copy)[0].id, "root");
  assert.equal(copy.conversations[1].title, "Meanders");
  assert.equal(resolveReference(copy.conversations, ref).anchor.quote, "second");
});

test("hosted titles stream from the answer request and delayed suggestions respect user edits", async () => {
  let title;
  const chunks = [];
  for await (const chunk of readTitle(["Ti", "tle: River bends\n", "\n", "West", " bank."], value => { title = value; })) chunks.push(chunk);
  assert.equal(title, "River bends");
  assert.equal(chunks.join(""), "West bank.");
  const snapshot = { conversations: [] };
  const store = { snapshot, change: async fn => fn(snapshot), close: async () => {} };
  let release;
  const paused = new Promise(resolve => { release = resolve; });
  const session = new Session(store, { async *generate(input) {
    if (input.question === "Renamed?") await paused;
    yield "Title: Machine name\nThe answer.";
  } });
  await session.submit("first", null, "Question?", "t", "deepseek");
  await Promise.all([...session.jobs.values()].map(job => job.done));
  assert.equal(session.chat("first").title, "Machine name");
  assert.equal(session.chat("first").turns[0].attempts[0].answer.text, "The answer.");
  await session.submit("second", null, "Renamed?", "t2", "deepseek");
  renameChat(snapshot, "second", "Human name");
  release();
  await Promise.all([...session.jobs.values()].map(job => job.done));
  assert.equal(session.chat("second").title, "Human name");
});
