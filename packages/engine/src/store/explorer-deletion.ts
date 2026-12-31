import { createHash, randomUUID } from "node:crypto";
import { extname } from "node:path";
import { parseUuid, type ForestRelativePath, type UUID } from "../shared/forest-contracts";
import type { ChatIndex } from "./chat-index";
import { cascadeIdentity, validCascadeGroup } from "./cascade-identity";
import type { EntryDeletionPreview, ResearchDeletion } from "./deletion";
import { filesystemEntryIdentity, ForestFiles, missing, parseFilesystemEntryIdentity, type FilesystemEntryIdentity } from "./files";
import type { ForestRecords } from "./forest-records";
import { json, readJournal, stageJournal } from "./forest-writes";
import { atOrBelow, explorerPath, type PendingMove } from "./relocation";

const batchDeletionJournal = ".meta/delete-selection.pending.json";
const uuid = () => parseUuid(randomUUID());
type EntryKind = "file" | "folder";
type SelectedEntry = { path: string; kind: EntryKind };
type StagedDeletion = SelectedEntry & { version: string; identity: FilesystemEntryIdentity; stagedId: UUID; fingerprint?: string; group: string[]; recoveredPath?: string; replacementPath?: string; replacementIdentity?: FilesystemEntryIdentity };
type EntryInfo = Awaited<ReturnType<ForestFiles["stat"]>>;
const matchingKind = (entry: EntryInfo, kind: EntryKind) => kind === "folder" ? entry.isDirectory() : entry.isFile();

export class ExplorerDeletion {
  constructor(private readonly files: ForestFiles, private readonly storage: ForestRecords,
    private readonly chatIndex: ChatIndex,
    private readonly researchDeletion: Pick<ResearchDeletion, "planForEntry" | "planForEntries" | "remove" | "cascadeStarted">,
    private readonly pendingMove: PendingMove,
    private readonly placementFingerprint: (path: string, kind: EntryKind, allowSpecial?: boolean) => Promise<string>,
    private readonly relocateRecoveredRecords: (from: ForestRelativePath, to: ForestRelativePath, kind: EntryKind) => Promise<void>) {}

  async planEntryDeletion(value: unknown, kind: "file" | "folder"): Promise<EntryDeletionPreview> {
    return (await this.entryDeletion(explorerPath(value), kind)).preview;
  }

  async planSelectedDeletion(selection: SelectedEntry[]): Promise<EntryDeletionPreview> {
    return (await this.selectedDeletion(selection)).preview;
  }

  private async selectedDeletion(selection: SelectedEntry[]) {
    const paths = selection.map(({ path, kind }) => ({ path: explorerPath(path), kind }));
    if (!paths.length || paths.some((entry, index) => paths.some((other, i) => i !== index && atOrBelow(entry.path, other.path)))) {
      throw new Error("Choose distinct files and folders.");
    }
    const targets = [];
    for (const { path, kind } of paths) {
      this.pendingMove.assertAvailable(path, kind === "folder");
      targets.push({ path, kind, ...await this.entryVersion(path, kind), fingerprint: await this.placementFingerprint(path, kind, true) });
    }
    const { preview: research, entries } = await this.researchDeletion.planForEntries(paths.map(({ path }) => path));
    const version = createHash("sha256").update(json([targets, research.revision])).digest("hex");
    // Preserve each target’s cascade so recovery can safely split a mixed selection.
    const groups = await Promise.all(paths.map(async ({ path }) =>
      (await this.researchDeletion.planForEntry(path)).entries.map(cascadeIdentity)));
    return { targets, entries, groups, preview: { version, research } };
  }

  async deleteSelected(selection: SelectedEntry[], expectedVersion: string) {
    const { targets, entries, groups, preview } = await this.selectedDeletion(selection);
    if (expectedVersion !== preview.version) throw new Error("The selection or its linked research changed. Review the deletion again.");
    const journal = { targets: targets.map((target, index) => ({ ...target, group: groups[index], stagedId: uuid() })), entries, phase: "staging" };
    await stageJournal(this.files, batchDeletionJournal, journal);
    await this.recoverSelectedDeletion(true);
  }

  async recoverSelectedDeletion(confirming = false) {
    const journal = await readJournal(this.files, batchDeletionJournal) as
      { targets: StagedDeletion[]; entries: unknown; phase: string } | null | undefined;
    if (journal === undefined) return;
    if (!journal || !Array.isArray(journal.targets) || !["staging", "restore", "remove"].includes(journal.phase)) {
      throw new Error("Invalid pending selection deletion");
    }
    const targets = journal.targets.map(target => {
      const path = explorerPath(target.path);
      const { kind, version, group } = target;
      if ((kind !== "file" && kind !== "folder") || typeof version !== "string" || !validCascadeGroup(group)) {
        throw new Error("Invalid pending selection deletion");
      }
      return { path, kind, version, identity: parseFilesystemEntryIdentity(target.identity), target,
        group, active: true, staged: `.meta/delete-${kind}-${parseUuid(target.stagedId)}.tmp` };
    });
    if (targets.some(({ path, kind }) => this.pendingMove.includes(path, kind === "folder"))) return;
    if (journal.phase === "staging") {
      for (const { path, staged, kind, version, identity } of targets) {
        if (await this.stageDeletion(path, staged, kind, version, identity)) continue;
        journal.phase = "restore";
        break;
      }
      if (journal.phase === "staging") journal.phase = "remove";
      await this.files.write(batchDeletionJournal, json(journal));
    }
    if (journal.phase === "remove") {
      let unverifiable = false;
      let started = false;
      for (const selection of targets) {
        const { staged, kind, identity, group } = selection;
        const entry = await this.files.statEntryIfPresent(staged);
        const deleted = await this.researchDeletion.cascadeStarted(journal.entries, group);
        if (deleted) started = true;
        if (!entry || !matchingKind(entry, kind) || filesystemEntryIdentity(entry) !== identity) {
          unverifiable = true;
          if (!deleted) selection.active = false;
        }
      }
      if (unverifiable && !started) {
        journal.phase = "restore";
        await this.files.write(batchDeletionJournal, json(journal));
      }
    }
    if (journal.phase === "restore") {
      for (const { path, staged, identity, kind, target } of targets) {
        const stagedEntry = await this.files.statEntryIfPresent(staged);
        if (stagedEntry && matchingKind(stagedEntry, kind) && filesystemEntryIdentity(stagedEntry) === identity) {
          const destination = target.recoveredPath ?? (await this.files.statEntryIfPresent(path)
            ? await this.recoveryDestination(path, kind === "file" ? extname(path) : "", target, journal) : path);
          await this.files.move(staged, destination, identity);
        }
        if ((stagedEntry && (!matchingKind(stagedEntry, kind) || filesystemEntryIdentity(stagedEntry) !== identity)) || target.replacementPath) {
          await this.preserveStagedReplacement(path, staged, target, journal);
        }
        if (target.recoveredPath) {
          const destination = explorerPath(target.recoveredPath);
          const restored = await this.files.statIfPresent(destination);
          if (!restored || filesystemEntryIdentity(restored) !== identity) throw new Error("The recovered selection changed");
          await this.relocateRecoveredRecords(path, destination, kind);
        }
      }
      await this.files.remove(batchDeletionJournal);
      if (confirming) throw new Error("The selection changed. Review the deletion again.");
      return;
    }
    const removalEntries = targets.every(target => target.active) ? journal.entries : (() => {
      if (!Array.isArray(journal.entries)) throw new Error("Invalid pending selection deletion");
      const keys = new Set(targets.flatMap(target => target.active ? target.group : []));
      return journal.entries.filter(entry => keys.has(cascadeIdentity(entry)));
    })();
    await this.researchDeletion.remove(removalEntries, targets.filter(target => target.active).map(({ path }) => path));
    const forest = await this.storage.manifest();
    for (const chat of await this.chatIndex.list(forest)) {
      const location = chat.location;
      if (location.kind === "standalone" && targets.some(({ kind, path, active }) => active && kind === "folder" && atOrBelow(location.folder, path))) {
        const record = await this.storage.chat(chat.id);
        await this.storage.saveChat({ ...record, folder: undefined });
      }
    }
    for (const { path, staged, kind, identity, target, active } of targets) {
      if (!active) {
        await this.preserveStagedReplacement(path, staged, target, journal);
        continue;
      }
      const entry = await this.files.statEntryIfPresent(staged);
      if ((entry && (!matchingKind(entry, kind) || filesystemEntryIdentity(entry) !== identity)) || target.replacementPath) {
        await this.preserveStagedReplacement(path, staged, target, journal);
        continue;
      }
      if (!entry) continue;
      // An unverifiable staged entry may contain new user data; preserve it.
      if (target.fingerprint === undefined || await this.placementFingerprint(staged, kind, true).catch(() => undefined) !== target.fingerprint) {
        const destination = target.recoveredPath ?? await this.recoveryDestination(
          path, kind === "file" ? extname(path) : "", target, journal);
        await this.files.move(staged, explorerPath(destination), identity);
      } else if (kind === "folder") await this.files.removeStagedFolder(staged, identity);
      else await this.files.remove(staged, identity);
    }
    await this.files.remove(batchDeletionJournal);
  }

  private async preserveStagedReplacement(path: string, staged: string, target: { kind: EntryKind; replacementPath?: string; replacementIdentity?: FilesystemEntryIdentity }, journal: unknown) {
    const entry = await this.files.statEntryIfPresent(staged);
    if (!target.replacementPath) {
      if (!entry) return;
      const extension = target.kind === "file" ? extname(path) : "";
      target.replacementPath = await this.availableRecoveryDestination(path, extension);
      target.replacementIdentity = filesystemEntryIdentity(entry);
      await this.files.write(batchDeletionJournal, json(journal));
    }
    const destination = explorerPath(target.replacementPath);
    const identity = parseFilesystemEntryIdentity(target.replacementIdentity);
    if (entry) await this.files.move(staged, destination, identity, true);
    else {
      const recovered = await this.files.statEntryIfPresent(destination);
      if (!recovered || filesystemEntryIdentity(recovered) !== identity) throw new Error("The recovered replacement changed");
    }
  }

  private async recoveryDestination(path: string, extension: string, target: { recoveredPath?: string }, journal: unknown) {
    const destination = await this.availableRecoveryDestination(path, extension);
    target.recoveredPath = destination;
    await this.files.write(batchDeletionJournal, json(journal));
    return destination;
  }

  private async availableRecoveryDestination(path: string, extension: string) {
    const base = extension ? path.slice(0, -extension.length) : path;
    let destination: string;
    do { destination = `${base} (recovered ${uuid()})${extension}`; }
    while (await this.files.statEntryIfPresent(destination));
    return destination;
  }

  private async entryDeletion(path: string, kind: "file" | "folder") {
    this.pendingMove.assertAvailable(path, kind === "folder");
    const { version, identity } = await this.entryVersion(path, kind);
    const forest = await this.storage.manifest();
    const { preview: research, entries } = await this.researchDeletion.planForEntry(path);
    const preview = { version: `${version}:${research.revision}`, research };
    return { forest, entries, version, identity, preview };
  }

  private async entryVersion(path: string, kind: EntryKind) {
    if (kind !== "file" && kind !== "folder") throw new Error("Invalid item type");
    const entry = await this.files.stat(path);
    const stamp = (stat: typeof entry) => [stat.dev, stat.ino, stat.size, stat.mtimeNs, stat.ctimeNs].join(":");
    if (kind === "file") {
      if (!entry.isFile()) throw new Error("The selected item is not a file");
      return { version: stamp(entry), identity: filesystemEntryIdentity(entry) };
    }
    if (!entry.isDirectory()) throw new Error("The selected item is not a folder");
    const digest = createHash("sha256").update(stamp(entry));
    const visit = async (folder: string) => {
      const names = (await this.files.entries(folder)).map(entry => entry.name).sort();
      for (const name of names) {
        const child = explorerPath(`${folder}/${name}`);
        const stat = await this.files.statChild(folder, name);
        digest.update(JSON.stringify([child, stamp(stat)]));
        if (stat.isDirectory()) await visit(child);
      }
    };
    try { await visit(path); }
    catch (error) { if (missing(error)) throw new Error("The folder changed. Review the deletion again."); throw error; }
    return { version: digest.digest("hex"), identity: filesystemEntryIdentity(entry) };
  }

  async deleteEntry(value: unknown, kind: "file" | "folder", expectedVersion: unknown) {
    const path = explorerPath(value);
    const { version, identity, preview, entries } = await this.entryDeletion(path, kind);
    const fingerprint = await this.placementFingerprint(path, kind, true);
    if (expectedVersion !== preview.version) throw new Error(`The ${kind} changed or its linked research changed. Review the deletion again.`);
    await stageJournal(this.files, batchDeletionJournal, {
      targets: [{ path, kind, version, identity, fingerprint, stagedId: uuid(),
        group: entries.map(cascadeIdentity) }], entries, phase: "staging",
    });
    await this.recoverSelectedDeletion(true);
  }

  private async stageDeletion(path: string, staged: string, kind: EntryKind, version: string, identity: FilesystemEntryIdentity) {
    let entry = await this.files.statEntryIfPresent(staged);
    if (!entry) {
      const original = await this.files.statIfPresent(path);
      if (!original || !matchingKind(original, kind) || filesystemEntryIdentity(original) !== identity) return;
      const current = await this.entryVersion(path, kind).catch(error => { if (!missing(error)) throw error; });
      if (current?.version !== version || current.identity !== identity) return;
      await this.files.move(path, staged, identity);
      entry = await this.files.statIfPresent(staged);
    }
    if (entry && matchingKind(entry, kind) && filesystemEntryIdentity(entry) === identity) return entry;
  }

}
