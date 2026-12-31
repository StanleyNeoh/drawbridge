import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "bun:test";
import { strToU8, unzipSync, zipSync } from "fflate";
import {
  addDocument, ask, createForest, exampleForest, ForestSession, localMock, makeDocument,
  MAX_BYTES, pack, unpack, type ForestStorage,
} from "@drawbridge/core";

const sample = () => exampleForest(new Uint8Array(readFileSync("packages/workbench/assets/Forest-networks.pdf")));
const make = (title: string) => createForest(title, makeDocument("Field notes.md", strToU8("# Observations")));

test("an exported Forest keeps the files, their IDs and an anchored follow-up together", () => {
  const forest = sample();
  const [parent] = forest.files;
  const [chat] = forest.conversations;
  const result = ask(forest, { parentId: parent.id, conversationId: chat.id }, "Why?", localMock);
  const bytes = pack(result.forest);
  const entries = unzipSync(bytes);
  assert.deepEqual(Object.keys(entries).sort(), [".meta/forest.json", "Field notes.md", "Forest networks.pdf"]);
  assert.deepEqual(entries[parent.name], parent.bytes);
  const reopened = unpack(bytes);
  assert.deepEqual(reopened, result.forest);
  assert.equal(reopened.conversations[0].turns[1].question, "Why?");
  assert.deepEqual(reopened.conversations[0].anchor, chat.anchor);
  assert.equal(chat.turns.length, 1);
});

test("file names cannot escape their Forest, collide after a copy, or shadow metadata", () => {
  for (const name of ["../file.md", "read\\file.md", ".meta.md", "CON.md", "n.txt", "q:question.md"]) {
    assert.throws(() => makeDocument(name, new Uint8Array()));
  }
  assert.throws(() => addDocument(make("Notes"), makeDocument("FIELD NOTES.md", new Uint8Array())), /already/);
  assert.throws(() => makeDocument("doc.md", Uint8Array.of(255)), /UTF-8/);
  assert.throws(() => makeDocument("test.pdf", strToU8("example")), /PDF/);
  assert.throws(() => makeDocument("notes.md", new Uint8Array(MAX_BYTES + 1)), /limit/);
});

test("imports reject missing, extra and unsafe sources and incompatible Forests", () => {
  const files = unzipSync(pack(make("Notes")));
  const store = { level: 0 } as const;
  assert.throws(() => unpack(zipSync({ ".meta/forest.json": files[".meta/forest.json"] }, store)));
  assert.throws(() => unpack(zipSync({ ...files, "../other.md": strToU8("outside") }, store)));
  assert.throws(() => unpack(zipSync({ ...files, "other.md": strToU8("") }, store)));
  assert.throws(() => unpack(zipSync({ ".meta/forest.json": strToU8('{"version":2}') }, store)));
  const forest = sample();
  forest.conversations[0].parentId = crypto.randomUUID();
  assert.throws(() => pack(forest));
});

test("a changed source byte is detected even when the Markdown and manifest still parse", () => {
  const forest = addDocument(make("Observations"), makeDocument("Forêt 🍃.md", strToU8("Seedling")));
  const bytes = Buffer.from(pack(forest));
  assert.deepEqual(unpack(bytes), forest);
  const offset = bytes.indexOf("Seedling");
  assert.ok(offset !== -1);
  bytes[offset] = "F".charCodeAt(0);
  assert.throws(() => unpack(bytes), /damaged/);
});

test("a follow-up cannot cross into a different document", () => {
  const forest = sample();
  assert.throws(() => ask(forest, {
    parentId: forest.files[1].id, conversationId: forest.conversations[0].id,
  }, "Question", localMock), /no longer belongs/);
  const result = ask(forest, { parentId: forest.files[1].id }, "Season?", localMock);
  assert.equal(result.forest.conversations.length, 2);
  assert.equal(result.conversation.parentId, forest.files[1].id);
  assert.equal(result.conversation.turns[0].provider, "mock");
});

test("in-flight writes finish in order, the latest failed draft can be exported and retried", async () => {
  const writes: string[] = [];
  const first = Promise.withResolvers<void>();
  let exported = "";
  const store: ForestStorage = {
    async load() { return null; },
    async save(bytes) {
      writes.push(unpack(bytes).title);
      if (writes.length === 1) await first.promise;
      if (writes.length === 2) throw new Error("No space left");
    },
    async exportFile(bytes) { exported = unpack(bytes).title; },
  };
  const session = new ForestSession(make("A"), store);
  const running = session.save(make("B"));
  void session.save(make("C"));
  void session.save(make("D"));
  assert.equal(session.snapshot().status, "saving");
  assert.deepEqual(writes, ["B"]);
  first.resolve();
  await running;
  assert.deepEqual(writes, ["B", "D"]);
  assert.equal(session.snapshot().error, "No space left");
  await session.exportFile();
  assert.equal(exported, "D");
  await session.save();
  assert.deepEqual(writes, ["B", "D", "D"]);
  assert.equal(session.snapshot().status, "saved");
});
