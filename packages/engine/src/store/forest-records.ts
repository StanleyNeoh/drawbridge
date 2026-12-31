import { randomUUID } from "node:crypto";
import { backupPath, manifestJournal, manifestPath, missingManifestMessage, parseManifestCopy,
  pendingManifest, requireSupportedManifest, storageVersion } from "../shared/forest-format";
import { AttemptCheckpoints } from "./attempt-checkpoints";
import { parseUuid, type ChatRecordV1, type ForestManifest, type ForestRootEntry } from "../shared/forest-contracts";
import { removeConversationDiagnostics } from "../shared/model-calls";
import { markdownRedirectDirectory } from "../shared/markdown-anchors";
import { backupPathFor, ForestFiles, missing } from "./files";
import { chatDirectory, chatIndexFilename } from "./layout";
import * as records from "./records";
import { backupDirectory, resourceDirectory, indexedResource, readStorageManifest, ResourceReadError, writeChanged, writeStorageManifest } from "./resource-metadata";
import { json, readJournal, readJson, stageJournal } from "./forest-writes";

const anchorDirectory = ".meta/anchors";
const recordPath = (directory: string, id: string) => `${directory}/${parseUuid(id)}.json`;
type ManifestWrite = { version: typeof storageVersion; forest: ForestManifest };

export function standaloneAnchor(value: unknown) {
  if (!value || typeof value !== "object" || !("version" in value) || value.version !== 1
    || !("id" in value) || !("anchor" in value)) throw new Error("Invalid saved anchor");
  return { version: 1, id: parseUuid(value.id), anchor: records.anchor(value.anchor) };
}

export class ForestRecords {
  private readonly warnings = new Set<string>();
  get recoveryWarning() { return [...this.warnings].join(" "); }
  warn(message: string) { this.warnings.add(message); }

  readonly checkpoints: AttemptCheckpoints;

  constructor(private readonly files: ForestFiles) { this.checkpoints = new AttemptCheckpoints(files, id => this.readTranscript(id)); }

  private async readCopy(path: string) {
    let bytes: Buffer;
    try { bytes = await this.files.read(path); }
    catch (error) { if (missing(error)) return; throw error; }
    return { bytes, input: parseManifestCopy(bytes.toString("utf8")) };
  }

  private async ensureUninitialized() {
    if (await this.files.exists(".chats")) throw new Error(missingManifestMessage);
    if (!await this.files.exists(".meta")) return;
    // A first save may have stopped after creating empty metadata directories.
    for (const entry of await this.files.entries(".meta")) {
      if (!entry.isDirectory() || (await this.files.entries(".meta/" + entry.name)).length) {
        throw new Error(missingManifestMessage);
      }
    }
  }

  async prepare() {
    const primary = await this.readCopy(manifestPath);
    let backup = primary?.input ? undefined : await this.readCopy(backupPath);
    const pending = await this.pendingWrite();
    if (!primary && !backup && !pending) await this.ensureUninitialized();

    // A ZIP or version control checkout may omit empty resource directories.
    for (const dir of [".meta", anchorDirectory, markdownRedirectDirectory, backupDirectory,
      resourceDirectory("markdown"), resourceDirectory("pdf"), chatDirectory]) await this.files.directory(dir);
    if (pending) return this.publishManifest(pending);
    if (!primary && !backup) {
      return this.saveManifest({ version: storageVersion, id: parseUuid(randomUUID()),
        settings: records.defaultSettings(), resources: [], trees: [] });
    }

    const recovered = (message: string) => this.warn(message);
    if (primary?.input) {
      try {
        await readStorageManifest(this.files, primary.input, recovered);
      } catch (error) {
        if (error instanceof ResourceReadError) throw error;
        backup = await this.readCopy(backupPath);
        if (!backup?.input) throw error;
      }
      if (!backup) return writeChanged(this.files, backupPath, primary.bytes.toString("utf8"));
    }

    if (!backup?.input) throw new Error("Unable to read .meta/forest.json or its backup. Restore a valid manifest to reopen this forest.");
    await readStorageManifest(this.files, backup.input, recovered);
    if (primary) {
      const saved = `.meta/forest.damaged-${randomUUID()}.bak`;
      await this.files.write(saved, primary.bytes);
      recovered(`Restored the forest manifest from its backup. Original data saved at ${saved}.`);
    } else recovered("Restored the missing forest manifest from its backup.");
    await this.files.write(manifestPath, backup.bytes);
  }

  async manifest() {
    return readStorageManifest(this.files, await readJson(this.files, manifestPath));
  }

  async resource(id: string) {
    return indexedResource(this.files, await readJson(this.files, manifestPath), parseUuid(id));
  }

  async settings() {
    const input = await readJson(this.files, manifestPath);
    requireSupportedManifest(input);
    return records.forestSettings(input);
  }

  async saveManifest(forest: ForestManifest) {
    const write: ManifestWrite = { version: storageVersion, forest };
    await stageJournal(this.files, manifestJournal, write);
    await this.publishManifest(write);
  }

  private async pendingWrite(): Promise<ManifestWrite | undefined> {
    const value = await readJournal(this.files, manifestJournal);
    if (value === undefined) return;
    return { version: storageVersion, forest: records.manifest(pendingManifest(value)) };
  }

  async recoverManifest() {
    const pending = await this.pendingWrite();
    if (pending) await this.publishManifest(pending);
  }

  private async publishManifest({ forest }: ManifestWrite) {
    const bytes = await writeStorageManifest(this.files, forest);
    await this.files.write(manifestPath, bytes);
    await this.files.write(backupPath, bytes);
    await this.files.remove(manifestJournal);
  }

  async saveChildren(children: ForestRootEntry[]) {
    const stored = await readJson(this.files, manifestPath);
    requireSupportedManifest(stored);
    const bytes = json({ ...stored, children });
    await this.files.write(manifestPath, bytes);
    await this.files.write(backupPath, bytes);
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

  async chat(id: string) {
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

  listChats(warnings: string[]) {
    return this.list(chatDirectory, id => this.chat(id), warnings, chatIndexFilename);
  }

  anchor(id: string) { return this.record(anchorDirectory, id, standaloneAnchor); }
  listAnchors(warnings: string[]) { return this.list(anchorDirectory, id => this.anchor(id), warnings); }
  saveAnchor(anchor: ReturnType<typeof standaloneAnchor>) {
    return this.files.write(recordPath(anchorDirectory, anchor.id), json(anchor));
  }
}
