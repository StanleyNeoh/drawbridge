import { createHash } from "node:crypto";
import { parseForestRelativePath, parseUuid, type DeletionTarget, type ChatRecordV1, type NoteRecordV1, type PassageAnchorV1 } from "../shared/forest-contracts";
import { ForestFiles, missing } from "./files";
import { chatDirectory } from "./layout";
import { noteMetadataPath, noteParent, readChildNoteMetadata } from "./child-notes";

export interface DeletionPlan { notes: string[]; chats: string[]; anchors: string[]; revision: string }
export interface EntryDeletionPreview { version: string; research?: DeletionPlan }
export const removalJournal = ".meta/remove-highlight.pending.json";
const digest = (bytes: string | Buffer) => createHash("sha256").update(bytes).digest("hex");

// Source paths and capture IDs can change while the referenced passage remains the same.
export function locationKey(anchor: PassageAnchorV1) {
  if (anchor.kind === "markdown-text" && anchor.redirectPath) return JSON.stringify([anchor.kind, anchor.source.resourceId, anchor.redirectPath]);
  const source = "source" in anchor ? anchor.source.resourceId : [anchor.chatId, anchor.messageId];
  const range = "text" in anchor ? [anchor.text.from, anchor.text.to, anchor.text.quote] : undefined;
  const page = "pageIndex" in anchor ? anchor.pageIndex : undefined;
  const box = "region" in anchor ? [anchor.region.x, anchor.region.y, anchor.region.width, anchor.region.height] : undefined;
  return JSON.stringify([anchor.kind, source, anchor.revision, page, range, box, anchor.kind === "pdf-text" ? anchor.extractionVersion : undefined]);
}

export function deletionPlan(target: DeletionTarget | { kind: "pdf-file"; id: string }, chats: ChatRecordV1[], notes: NoteRecordV1[], anchors: {id: string; anchor: PassageAnchorV1}[]) {
  const key = "id" in target ? JSON.stringify([target.kind, target.id]) : locationKey(target);
  const deleted = new Set<string>();
  const children = new Map<string, string[]>();
  for (const chat of chats) {
    const { reference } = chat;
    const anchor = reference?.anchor;
    if ((target.kind === "conversation" && target.id === chat.id) || (anchor && locationKey(anchor) === key) ||
      (target.kind === "pdf-file" && anchor && reference?.parent.kind === "pdf" && reference.parent.id === target.id)) deleted.add(chat.id);
    if (reference?.parent.kind === "chat") {
      const id = reference.parent.id;
      if (!children.has(id)) children.set(id, []);
      children.get(id)!.push(chat.id);
    }
  }
  for (const id of deleted) for (const child of children.get(id) ?? []) deleted.add(child);
  const affected = (item: {anchor: PassageAnchorV1}) => locationKey(item.anchor) === key
    || ("chatId" in item.anchor && deleted.has(item.anchor.chatId));
  const linkedChats = chats.filter(chat => deleted.has(chat.id));
  if (linkedChats.some(chat => chat.turns.some(turn => turn.attempt.status === "running" || turn.attempt.status === "queued"))) {
    throw new Error("Cancel the running conversation before deleting it.");
  }
  const linkedNotes = notes.filter(note => {
    const parent = noteParent(note);
    return (note.anchor && affected({ anchor: note.anchor })) || (parent.kind === "chat" && deleted.has(parent.id)) ||
      (target.kind === "note" && note.id === target.id);
  });
  const linkedAnchors = anchors.filter(mark => affected(mark) || (target.kind === "highlight" && mark.id === target.id));
  return { chats: linkedChats.map(chat => chat.id).sort(), notes: linkedNotes.map(note => note.id).sort(),
    anchors: linkedAnchors.map(anchor => anchor.id).sort(), revision: digest(JSON.stringify([key, linkedChats, linkedNotes, linkedAnchors])) };
}

const directories = { chats: chatDirectory, notes: ".meta/notes", anchors: ".meta/anchors" };
type Removal = { kind: keyof typeof directories; id: string; digest: string; noteFile?: { path: string; digest: string } };
const fileOf = (entry: Removal) => `${directories[entry.kind]}/${parseUuid(entry.id)}.json`;

type RemoveRoots = (deletedChatIds: Set<string>) => Promise<void>;
export async function removalEntries(files: ForestFiles, plan: DeletionPlan) {
  const entries: Removal[] = [];
  for (const kind of ["chats", "notes", "anchors"] as const) for (const id of plan[kind]) {
    if (kind === "notes") {
      const metadata = await readChildNoteMetadata(files, id);
      if (metadata && !metadata.deleted) {
        const bytes = await files.read(metadata.path);
        entries.push({ kind, id, digest: digest(metadata.data), noteFile: { path: metadata.path, digest: digest(bytes) } });
        continue;
      }
    }
    const entry: Removal = { kind, id, digest: "" };
    entry.digest = digest(await files.read(fileOf(entry)));
    entries.push(entry);
  }
  return entries;
}

export async function beginRemoval(files: ForestFiles, plan: DeletionPlan, removeRoots: RemoveRoots) {
  const entries = await removalEntries(files, plan);
  if (!entries.length) throw new Error("This highlight has already been removed");
  await files.write(removalJournal, JSON.stringify({ version: 1, entries }));
  await recoverRemoval(files, removeRoots);
}

export async function recoverRemoval(files: ForestFiles, removeRoots: RemoveRoots) {
  let bytes: Buffer;
  try { bytes = await files.read(removalJournal); } catch (error) { if (missing(error)) return; throw error; }
  const operation = JSON.parse(bytes.toString("utf8"));
  if (operation?.version !== 1) throw new Error("Invalid pending highlight removal");
  await removeRecords(files, operation.entries, removeRoots);
  await files.remove(removalJournal);
}

export async function removeRecords(files: ForestFiles, entries: unknown, removeRoots: RemoveRoots) {
  if (!Array.isArray(entries)) throw new Error("Invalid pending record removal");
  const deletedChats = new Set<string>();
  for (const entry of entries) {
    if (!entry || !Object.hasOwn(directories, entry.kind) || !/^[a-f0-9]{64}$/.test(entry.digest)) throw new Error("Invalid pending record removal");
    if (entry.kind === "notes" && entry.noteFile !== undefined) {
      await removeChildNote(files, entry);
      continue;
    }
    const name = fileOf(entry);
    if (entry.kind === "chats") deletedChats.add(entry.id);
    try {
      if (digest(await files.read(name)) !== entry.digest) throw new Error("A record changed during removal");
      await files.remove(name);
    } catch (error) { if (!missing(error)) throw error; }
  }
  if (deletedChats.size) await removeRoots(deletedChats);
}

async function removeChildNote(files: ForestFiles, entry: Removal) {
  const file = entry.noteFile!;
  const path = parseForestRelativePath(file.path);
  if (!/^[a-f0-9]{64}$/.test(file.digest)) throw new Error("Invalid pending note removal");
  const metadata = await readChildNoteMetadata(files, entry.id);
  if (metadata?.deleted) return;
  if (!metadata || metadata.path !== path || digest(metadata.data) !== entry.digest) {
    throw new Error("A note record changed during removal");
  }
  try {
    if (digest(await files.read(path)) !== file.digest) throw new Error("A note file changed during removal");
    await files.remove(path);
  } catch (error) { if (!missing(error)) throw error; }
  // The forest manifest still references this resource ID. Retain its tombstone
  // so recovery can distinguish a completed removal from a missing record.
  await files.write(noteMetadataPath(entry.id), JSON.stringify({
    ...JSON.parse(metadata.data.toString("utf8")), deleted: true,
  }, null, 2) + "\n");
}
