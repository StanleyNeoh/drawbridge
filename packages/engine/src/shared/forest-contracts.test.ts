import { ForestFiles } from "../store/files";
import { readStorageManifest } from "../store/resource-metadata";
import workspaceLocations from "../../configs/workspace-locations.json" with { type: "json" };
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { access, cp, mkdtemp, readFile, readdir, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { test } from "bun:test";
import {
  chatLink,
  parseChatLink,
  parseDocumentRevision,
  parseForestRelativePath,
  parseResourceRef,
  parseUuid,
  type ChatRecordV1,
  type PdfRegionAnchorV1,
  type QuotedRange,
  type UUID,
} from "./forest-contracts";
import type { ProviderMessage } from "./provider-contracts";
import { branchAnswerFixture, markdownEditsFixture, providerTimeoutFixture } from "./provider-fixtures";

const fixture = fileURLToPath(new URL("../../" + workspaceLocations.fixtures.portable + "/", import.meta.url));

function revisionOf(text: string) {
  const digest = createHash("sha256").update(text.replace(/\r\n?/g, "\n")).digest("hex");
  return parseDocumentRevision(`sha256:${digest}`);
}

function assertQuote(text: string, range: QuotedRange) {
  assert.ok(range.from >= 0 && range.from < range.to && range.to <= text.length);
  assert.equal(text.slice(range.from, range.to), range.quote);
  assert.ok(text.slice(0, range.from).endsWith(range.prefix));
  assert.ok(text.slice(range.to).startsWith(range.suffix));
}

async function readRecord<Record>(path: string): Promise<Record> {
  return JSON.parse(await readFile(path, "utf8"));
}

async function readRecords<Record extends { version: 1; id: UUID }>(folder: string) {
  const filenames = (await readdir(folder)).sort();
  return Promise.all(filenames.map(async filename => {
    const record = await readRecord<Record>(join(folder, filename));
    assert.equal(record.version, 1);
    assert.equal(filename, `${parseUuid(record.id)}.json`);
    return record;
  }));
}

async function openFixture(folder: string) {
  const manifest = await readStorageManifest(new ForestFiles(folder), await readRecord(join(folder, ".meta", "forest.json")));
  const chats = await readRecords<ChatRecordV1>(join(folder, ".meta", "conversation"));
  const notes = manifest.resources.filter(resource => resource.kind === "markdown" && resource.parent);
  const documents = new Map<UUID, string>();
  assert.equal(manifest.version, 2);
  parseUuid(manifest.id);
  for (const resource of manifest.resources) {
    const ref = parseResourceRef(resource);
    parseDocumentRevision(resource.revision);
    const path = join(folder, ref.relativePath);
    if (ref.kind === "pdf") {
      await assert.rejects(access(path), { code: "ENOENT" });
      continue;
    }
    const text = (await readFile(path, "utf8")).replace(/\r\n?/g, "\n");
    assert.equal(revisionOf(text), resource.revision);
    documents.set(ref.resourceId, text);
  }
  return { manifest, chats, notes, documents };
}

function inheritedMessages(chat: ChatRecordV1, throughMessage: UUID) {
  const history: ProviderMessage[] = [];
  for (const turn of chat.turns) {
    history.push({ role: "user", text: turn.question.text });
    if (turn.attempt.status === "completed") {
      const { answer } = turn.attempt;
      history.push({ role: "assistant", text: answer.text });
      if (answer.id === throughMessage) return history;
    }
  }
  throw new Error("The fixture's branch answer should exist");
}

test("forest records, links, and anchor passages survive a copy to a different path", async () => {
  const temporaryParent = await realpath(tmpdir());
  const temporaryFolder = await mkdtemp(join(temporaryParent, "drawbridge-contracts-"));
  const cleanupTarget = await realpath(temporaryFolder);
  assert.equal(dirname(cleanupTarget), temporaryParent);
  assert.ok(basename(cleanupTarget).startsWith("drawbridge-contracts-"));
  try {
    const copyFolder = join(temporaryFolder, "Forest copy Δ");
    await cp(fixture, copyFolder, { recursive: true });
    const original = await openFixture(fixture);
    const { manifest, chats, notes, documents } = await openFixture(copyFolder);
    assert.deepEqual({ manifest, chats, notes, documents }, original);
    assert.equal(chats.length, 5);

    const [tree, standaloneTree] = manifest.trees;
    assert.equal(manifest.settings.webSearch, "ask");
    assert.equal(tree.overrides.webSearch ?? manifest.settings.webSearch, "automatic");
    assert.deepEqual(manifest.settings.exclusions.directories.map(parseForestRelativePath), ["drafts"]);
    assert.equal(tree.carriedApproval?.treeId, tree.id);
    assert.deepEqual(tree.carriedApproval?.resourceIds, [manifest.resources[2].resourceId]);
    const standaloneRoot = standaloneTree.root;
    assert.ok(standaloneRoot.kind === "chat");
    const standalone = chats.find(chat => chat.id === standaloneRoot.chatId);
    assert.ok(standalone && standalone.reference === undefined);
    assert.equal(standalone.turns[0].attempt.status, "interrupted");

    const cheatsheet = documents.get(manifest.resources[1].resourceId);
    const href = cheatsheet?.match(/\((drawbridge:chat\/[^)]+)\)/)?.[1];
    assert.ok(href);
    const linkedChatId = parseChatLink(href);
    assert.equal(chatLink(linkedChatId), href);
    const nested = chats.find(chat => chat.id === linkedChatId);
    assert.ok(nested?.reference?.anchor?.kind === "chat-text" && nested.bookmarked);
    const branchAnchor = nested.reference.anchor;
    const branch = chats.find(chat => chat.id === branchAnchor.chatId);
    assert.ok(branch?.reference?.anchor?.kind === "chat-text");
    const rootAnchor = branch.reference.anchor;
    const primary = chats.find(chat => chat.id === rootAnchor.chatId);
    assert.ok(primary?.reference?.parent.kind === "markdown");
    const sameRootChats = chats.filter(chat => chat.treeId === tree.id && chat.reference?.parent.kind === "markdown");
    assert.equal(sameRootChats.length, 2);
    for (const chat of sameRootChats) {
      assert.ok(chat.reference?.parent.kind === "markdown" && chat.reference.anchor?.kind === "markdown-text");
      const { revision, source, text } = chat.reference.anchor;
      const document = documents.get(source.resourceId);
      assert.deepEqual(source, tree.root);
      assert.ok(document);
      assert.equal(revisionOf(document), revision);
      assertQuote(document, text);
    }

    for (const { chat, anchor } of [{ chat: branch, anchor: branchAnchor }, { chat: primary, anchor: rootAnchor }]) {
      const answer = chat.turns[0].attempt;
      assert.ok(answer.status === "completed");
      assert.equal(answer.answer.id, anchor.messageId);
      assert.equal(revisionOf(answer.answer.text), anchor.revision);
      assertQuote(answer.answer.text, anchor.text);
    }
    assert.deepEqual([
      ...inheritedMessages(primary, rootAnchor.messageId),
      ...inheritedMessages(branch, branchAnchor.messageId),
      { role: "user", text: nested.turns[0].question.text },
    ], branchAnswerFixture.request.messages);
    assert.deepEqual(notes[0].anchor, primary.reference.anchor);
    const missingSource = notes[1].anchor;
    assert.ok(missingSource?.kind === "pdf-text");
    assert.equal(missingSource.text.quote, "compounded growth");
    assert.equal(missingSource.revision, manifest.resources[2].revision);
  } finally {
    await rm(cleanupTarget, { recursive: true, force: true });
  }
});

test("resource references require portable Windows paths and matching kinds", () => {
  const resourceId = "10000000-0000-4000-8000-000000000001";
  for (const relativePath of [
    "", "/notes.md", "C:/notes.md", "C:notes.md", "//server/share/notes.md", "\\\\?\\C:\\notes.md",
    "inside\\notes.md", "inside/../notes.md", "./notes.md", "inside//notes.md", "inside/notes.md:stream",
    ".META/notes.md", ".chats/notes.md", "inside. /notes.md", "inside/notes.md.", "NUL .md", "COM¹/notes.md",
    "inside/no\u0000tes.md", "notes.pdf",
  ]) {
    assert.throws(() => parseResourceRef({ kind: "markdown", resourceId, relativePath }),
      `Expected rejection for ${JSON.stringify(relativePath)}`);
  }
  assert.throws(() => parseResourceRef({ kind: "markdown", resourceId: "../../notes", relativePath: "notes.md" }));
  assert.equal(parseResourceRef({ kind: "markdown", resourceId, relativePath: "Study notes/Δ.MD" }).resourceId, resourceId);
  assert.equal(parseResourceRef({ kind: "markdown", resourceId, relativePath: "Study notes/notes.markdown" }).kind, "markdown");
  assert.throws(() => parseChatLink(`drawbridge:chat/${resourceId}/extra`));
});

test("a scanned page anchor carries a normalized page region and screenshot ID", () => {
  const source = parseResourceRef({
    kind: "pdf", resourceId: "10000000-0000-4000-8000-000000000003", relativePath: "readings/withdrawn-draft.pdf",
  });
  assert.ok(source.kind === "pdf");
  const anchor: PdfRegionAnchorV1 = {
    version: 1,
    kind: "pdf-region",
    source: { ...source, kind: "pdf" },
    revision: revisionOf("Synthetic scan"),
    pageIndex: 2,
    region: { x: 0.25, y: 0.125, width: 0.5, height: 0.25 },
    screenshotId: parseUuid("80000000-0000-4000-8000-000000000001"),
  };
  const reopened = JSON.parse(JSON.stringify(anchor));
  assert.deepEqual(reopened, anchor);
  const { region } = anchor;
  assert.deepEqual({
    left: region.x * 1200, top: region.y * 1600, width: region.width * 1200, height: region.height * 1600,
  }, { left: 300, top: 200, width: 600, height: 400 });
});

test("provider fixtures preserve citation targets, revision-based edits, failure, and cancellation", async () => {
  const { request, reply } = branchAnswerFixture;
  assert.ok(reply.status === "completed");
  const citation = reply.answer.citations[0];
  assert.equal(reply.answer.text.slice(citation.claim.from, citation.claim.to), "multiply it by zero");
  assert.deepEqual(citation.evidenceIds, request.evidence.map(item => item.id));

  const { request: editRequest, reply: proposals } = markdownEditsFixture;
  assert.ok(proposals.status === "completed");
  assert.equal(proposals.answer.baseRevision, revisionOf(editRequest.document.text));
  const [first, second] = proposals.answer.edits;
  assert.ok(first.to < second.from);
  for (const edit of proposals.answer.edits) {
    assert.equal(editRequest.document.text.slice(edit.from, edit.to), edit.before);
  }
  assert.deepEqual(providerTimeoutFixture.reply, { status: "failed", code: "timeout" });

  const controller = new AbortController();
  const pendingFixture = delay(markdownEditsFixture.delayMs, proposals, { signal: controller.signal });
  controller.abort();
  await assert.rejects(pendingFixture, { name: "AbortError" });
});
