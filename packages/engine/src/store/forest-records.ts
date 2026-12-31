import { AttemptCheckpoints } from "./attempt-checkpoints";
import { randomUUID } from "node:crypto";
import { parseUuid, type ChatRecordV1, type ForestManifestV1, type ForestRootEntry, type TreeRecordV1 } from "../shared/forest-contracts";
import { removeConversationDiagnostics } from "../shared/model-calls";
import { markdownRedirectDirectory } from "../shared/markdown-anchors";
import { backupPathFor, ForestFiles, missing } from "./files";
import { chatDirectory, chatIndexFilename, prepareChatDirectory } from "./layout";
import { hasImageStorage } from "./managed-images";
import * as records from "./records";
import { backupDirectory, resourceDirectory, indexedResource, readStorageManifest, ResourceReadError, storageVersion, writeStorageManifest } from "./resource-metadata";
import { json, readJournal, readJson, stageJournal } from "./forest-writes";

const manifestPath = ".meta/forest.json";
const backupPath = ".meta/forest.bak";
const manifestJournal = ".meta/write-forest.pending.json";
const noteDirectory = ".meta/notes";
const anchorDirectory = ".meta/anchors";
const recordPath = (directory: string, id: string) => `${directory}/${parseUuid(id)}.json`;
type ManifestWrite = { version: 1; forest: ForestManifestV1; promote: boolean };

function requireSupportedManifest(input: unknown) {
  if (input && typeof input === "object" && "version" in input &&
      input.version !== 0 && input.version !== 1 && input.version !== storageVersion) {
    throw new Error("Unsupported forest manifest version. Open this forest with its matching application version.");
  }
}

export function standaloneAnchor(value: unknown) {
  if (!value || typeof value !== "object" || !("version" in value) || value.version !== 1
    || !("id" in value) || !("anchor" in value)) throw new Error("Invalid saved anchor");
  return { version: 1, id: parseUuid(value.id), anchor: records.anchor(value.anchor) };
}

export class ForestRecords {
  private upgradingStorage = false;
  private readonly warnings = new Set<string>();
  get recoveryWarning() { return [...this.warnings].join(" "); }
  warn(message: string) { this.warnings.add(message); }

  readonly checkpoints: AttemptCheckpoints;

  constructor(private readonly files: ForestFiles) { this.checkpoints = new AttemptCheckpoints(files, id => this.readTranscript(id)); }

  async prepare() {
    // Inspect the saved format before preparing directories or replaying a journal.
    for (const name of [manifestPath, backupPath]) {
      let value: unknown;
      try { value = await readJson(this.files, name); }
      catch (error) { if (missing(error) || error instanceof SyntaxError) continue; throw error; }
      requireSupportedManifest(value);
      break;
    }
    const recovered = (message: string) => this.warn(message);
    for (const dir of [".meta", noteDirectory, anchorDirectory, markdownRedirectDirectory, backupDirectory]) await this.files.directory(dir);
    // A ZIP or version control checkout may omit empty resource directories.
    for (const kind of ["markdown", "pdf"] as const) await this.files.directory(resourceDirectory(kind));
    await prepareChatDirectory(this.files);
    await this.recoverManifest();
    let bytes: Buffer;
    try { bytes = await this.files.read(manifestPath); }
    catch (error) {
      if (!missing(error)) throw error;
      try { bytes = await this.files.read(backupPath); }
      catch (backupError) {
        if (!missing(backupError)) throw backupError;
        await this.createManifest();
        return;
      }
      await readStorageManifest(this.files, JSON.parse(bytes.toString("utf8")), recovered);
      await this.files.write(manifestPath, bytes);
      recovered("Restored the missing forest manifest from its backup.");
    }

    let input: unknown;
    try { input = JSON.parse(bytes.toString("utf8")); }
    catch { /* A truncated manifest can be recovered from its backup. */ }
    requireSupportedManifest(input);
    let decoded;
    try { decoded = await readStorageManifest(this.files, input, recovered); }
    catch (error) {
      if (error instanceof ResourceReadError) throw error;
      const damaged = bytes;
      try {
        bytes = await this.files.read(backupPath);
        input = JSON.parse(bytes.toString("utf8"));
        requireSupportedManifest(input);
        decoded = await readStorageManifest(this.files, input, recovered);
      } catch (backupError) {
        if (backupError instanceof ResourceReadError || ((backupError as NodeJS.ErrnoException)?.code && !missing(backupError))) throw backupError;
        throw new Error("Unable to read .meta/forest.json or its backup. Restore a valid manifest to reopen this forest.");
      }
      const saved = `.meta/forest.damaged-${randomUUID()}.bak`;
      await this.files.write(saved, damaged);
      this.upgradingStorage = decoded.needsStorageUpgrade;
      await this.saveManifest(decoded.record);
      recovered(`Restored the forest manifest from its backup. Original data saved at ${saved}.`);
    }

    this.upgradingStorage = decoded.needsStorageUpgrade;
    if (this.upgradingStorage) {
      const legacyBackup = decoded.migrated ? ".meta/forest.v0.bak" : ".meta/forest.v1.bak";
      try { await this.files.stat(legacyBackup); }
      catch (error) {
        if (!missing(error)) throw error;
        await this.files.write(legacyBackup, bytes, { createOnly: true });
      }
      // Replay deletion before upgrading: stale inline records must not overwrite
      // node tombstones written by an interrupted cascade.
      const pendingDeletion = await this.files.statIfPresent(".meta/delete-selection.pending.json");
      if (!pendingDeletion) await this.saveManifest(decoded.record);
    } else await this.files.write(backupPath, json(input));
  }

  private async createManifest() {
    const directories = [chatDirectory, noteDirectory, anchorDirectory, ".meta"];
    const entries = await Promise.all(directories.map(dir => this.files.entries(dir)));
    if (entries.slice(0, 3).some(list => list.some(entry => /\.json$/i.test(entry.name))) ||
        entries[3].some(entry => /\.(json|bak)$/i.test(entry.name)) || await hasImageStorage(this.files)) {
      throw new Error("Forest manifest is missing. Restore .meta/forest.json from a backup to reopen it.");
    }
    await this.saveManifest({ version: 1, id: parseUuid(randomUUID()), settings: records.defaultSettings(), resources: [], trees: [] });
  }

  async manifest() {
    return (await readStorageManifest(this.files, await readJson(this.files, manifestPath))).record;
  }

  async resource(id: string) {
    return indexedResource(this.files, await readJson(this.files, manifestPath), parseUuid(id));
  }

  async settings() {
    const input = await readJson(this.files, manifestPath);
    requireSupportedManifest(input);
    return records.forestSettings(input);
  }

  saveManifest(forest: ForestManifestV1) {
    return this.commitManifest(forest, !this.upgradingStorage);
  }

  get needsUpgrade() { return this.upgradingStorage; }

  async finishUpgrade(forest: ForestManifestV1) {
    await this.commitManifest(forest, true);
    this.upgradingStorage = false;
  }

  private async commitManifest(forest: ForestManifestV1, promote: boolean) {
    const write: ManifestWrite = { version: 1, forest, promote };
    await stageJournal(this.files, manifestJournal, write);
    await this.publishManifest(write);
  }

  async recoverManifest() {
    const value = await readJournal(this.files, manifestJournal);
    if (value === undefined) return;
    const pending = value as Partial<ManifestWrite> | null;
    if (pending?.version !== 1 || typeof pending.promote !== "boolean") throw new Error("Invalid pending Forest manifest");
    await this.publishManifest({ version: 1, forest: records.manifest(pending.forest).record, promote: pending.promote });
  }

  private async publishManifest({ forest, promote }: ManifestWrite) {
    const current = await writeStorageManifest(this.files, forest);
    const bytes = promote ? current : json(forest);
    await this.files.write(manifestPath, bytes);
    if (promote) await this.files.write(backupPath, bytes);
    await this.files.remove(manifestJournal);
  }

  async saveChildren(children: ForestRootEntry[]) {
    const stored = await readJson(this.files, manifestPath) as object;
    const bytes = json({ ...stored, children });
    await this.files.write(manifestPath, bytes);
    if (!this.upgradingStorage) await this.files.write(backupPath, bytes);
  }

  private async record<T extends { id: string }>(dir: string, id: string, parse: (value: unknown) => T) {
    const record = parse(await readJson(this.files, recordPath(dir, id)));
    if (record.id !== id) throw new Error("Record identity does not match its filename");
    return record;
  }

  private async list<T extends { id: string }>(dir: string, read: (id: string) => Promise<T>, warnings: string[], omit?: string) {
    const result: T[] = [];
    try {
      const entries = await this.files.entries(dir);
      for (const name of entries.map(entry => entry.name).filter(name => name.endsWith(".json") && name !== omit).sort()) {
        try { result.push(await read(name.slice(0, -5))); }
        catch { warnings.push(`Unable to read ${dir}/${name}`); }
      }
    } catch { warnings.push(`Unable to list ${dir}`); }
    return result;
  }

  async storedChat(id: string) {
    const chat = await this.readTranscript(id);
    await this.checkpoints.restore(chat);
    return chat;
  }

  private async readTranscript(id: string) {
    const path = recordPath(chatDirectory, id);
    const original = await this.files.read(path);
    let backup: string | undefined;
    const chat = records.chat(JSON.parse(original.toString("utf8")), () => {
      backup ??= backupPathFor(path, original);
      return "Saved Evidence could not be read. The original Conversation record is preserved at " + backup;
    });
    if (chat.id !== id) throw new Error("Record identity does not match its filename");
    if (backup) await this.files.preserveBackup(backup, original);
    return chat;
  }

  async chat(id: string) {
    const chat = await this.storedChat(id);
    const root = chat.parent === null && !chat.reference
      ? (await this.manifest()).trees.find(tree => tree.id === chat.treeId)?.root : undefined;
    return records.normalizeChat(chat, root);
  }

  async clearConversationDiagnostics() {
    const failures: string[] = [];
    for (const { name } of await this.files.entries(chatDirectory)) {
      if (!name.endsWith(".json") || name === chatIndexFilename) continue;
      const path = chatDirectory + "/" + name;
      try {
        const id = parseUuid(name.slice(0, -5));
        const original = await this.files.read(path);
        const chat = records.chat(JSON.parse(original.toString("utf8")));
        if (chat.id !== id) throw new Error("Record identity does not match its filename");
        if (removeConversationDiagnostics(chat)) await this.files.write(path, json(chat), { beforeCommit: async () => {
          if (!(await this.files.read(path)).equals(original)) throw new Error("Conversation changed");
        } });
      } catch { failures.push(path); }
    }
    if (failures.length) throw new Error("Some Conversation diagnostics could not be removed. Check " + failures.join(", ") + " and retry.");
  }

  async saveChat(chat: ChatRecordV1) {
    await this.files.write(recordPath(chatDirectory, chat.id), json(chat));
    const turn = chat.turns.at(-1);
    if (turn && turn.attempt.status !== "queued" && turn.attempt.status !== "running") {
      await this.checkpoints.retire({ chatId: chat.id, questionId: turn.question.id, attemptId: turn.attempt.id });
    }
  }

  async listChats(forest: ForestManifestV1, warnings: string[]) {
    const roots = new Map(forest.trees.map(tree => [tree.id, tree.root]));
    const chats = await this.list(chatDirectory, id => this.storedChat(id), warnings, chatIndexFilename);
    return chats.map(chat => records.normalizeChat(chat, roots.get(chat.treeId)));
  }

  async migrateChat(id: string, roots: ReadonlyMap<string, TreeRecordV1["root"]>) {
    const stored = await this.storedChat(id).catch(() => null);
    if (!stored) return;
    const chat = records.normalizeChat(stored, roots.get(stored.treeId));
    const migrated = chat !== stored;
    if (migrated) await this.saveChat(chat);
    return { chat, migrated };
  }

  listLegacyNotes(warnings: string[]) { return this.list(noteDirectory, id => this.record(noteDirectory, id, records.note), warnings); }
  saveLegacyNote(note: ReturnType<typeof records.note>) {
    return this.files.write(recordPath(noteDirectory, note.id), json(note));
  }
  anchor(id: string) { return this.record(anchorDirectory, id, standaloneAnchor); }
  listAnchors(warnings: string[]) { return this.list(anchorDirectory, id => this.anchor(id), warnings); }
  saveAnchor(anchor: ReturnType<typeof standaloneAnchor>) {
    return this.files.write(recordPath(anchorDirectory, anchor.id), json(anchor));
  }

  async migrateSourceContexts(forest: ForestManifestV1) {
    const pdfs = new Map(forest.resources.filter(file => file.kind === "pdf").map(file => [file.resourceId, file]));
    let changed = false;
    for (const tree of forest.trees) {
      const context = tree.overrides.sourceContext;
      if (!context) continue;
      if (tree.root.kind === "pdf" && context.kind === "pdf") {
        const file = pdfs.get(tree.root.resourceId);
        if (!file) continue;
        if ("mode" in context) file.sourceContext ??= context;
      } else if (tree.root.kind === "chat" && context.kind === "chat") {
        const chat = await this.chat(tree.root.chatId).catch(() => undefined);
        if (!chat) continue;
        if (!chat.sourceContext) await this.saveChat({ ...chat, sourceContext: context });
      }
      delete tree.overrides.sourceContext;
      changed = true;
    }
    if (changed) await this.saveManifest(forest);
  }
}
