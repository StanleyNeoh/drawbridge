import fs from "node:fs/promises";
import path from "node:path";
import { acquireForestLock } from "./forest-lock";
import { createHash, randomUUID } from "node:crypto";
import type { ForestStore } from "../../store/forest-store";
import type { ConversationJobs } from "../../jobs/conversation-attempts";
import type { ForestDiscovery } from "../../research/discovery/forest-discovery";
import type { WebResearchRecords } from "../../store/web-research-records";
import type { WebResearchJobs } from "../../jobs/web-research";
import type { ModelCallHistory } from "./provider-traffic/history";
import type { modelSettings } from "./provider";
import type { WorkspacePorts } from "../ports";

type PrepareFolder = (root: string) => Promise<void>;

interface OpenForest {
  store: ForestStore;
  jobs: ConversationJobs;
  discovery: ForestDiscovery;
  webResearchRecords: WebResearchRecords;
  lock: Awaited<ReturnType<typeof acquireForestLock>>;
  sessions: Set<ActiveForest>;
}

export interface ActiveForest extends Pick<OpenForest, "store" | "jobs" | "discovery" | "webResearchRecords"> {
  root: string;
  sessionId: string;
  layout: string;
  entry: OpenForest;
  writingRequests: Map<string, AbortController>;
  operations: Set<Promise<unknown>>;
  webResearchJobs: WebResearchJobs;
  retirementDrained?: boolean;
}

interface ForestDependencies {
  acquireLock?: typeof acquireForestLock;
  initializeForest?: WorkspacePorts["initializeForest"];
  profile: string;
  model: Pick<ReturnType<typeof modelSettings>, "provider" | "filesAccount" | "media" | "webResearch">;
  history: Pick<ModelCallHistory, "binaryCapture">;
  ForestStore: Pick<typeof ForestStore, "open">;
  ConversationJobs: typeof ConversationJobs;
  ForestDiscovery: typeof ForestDiscovery;
  WebResearchJobs: typeof WebResearchJobs;
  WebResearchRecords: typeof WebResearchRecords;
  onSwitch(session: ActiveForest): void;
}

export type ForestSessionOwner = ReturnType<typeof createForestSession>;

export function createForestSession({ profile, model, history, ForestStore, ConversationJobs, ForestDiscovery, acquireLock = acquireForestLock,
  WebResearchJobs, WebResearchRecords, onSwitch, initializeForest = (_root, action) => action() }: ForestDependencies) {
  const recentFile = path.join(profile, "recent-forest.json");
  const forests = new Map<string, OpenForest>();
  let active: ActiveForest | undefined;
  let activation = Promise.resolve();
  let shuttingDown = false;
  let updating = false;

  function serialize<T>(open: () => Promise<T>): Promise<T> {
    if (shuttingDown) return Promise.reject(new Error("Drawbridge is closing"));
    const request = activation.then(open);
    activation = request.then(() => {}, () => {});
    return request;
  }

  async function describe(current: ActiveForest) {
    return {
      ...await current.store.explorerSnapshot(), sessionId: current.sessionId,
      name: path.basename(current.root) || current.root, directory: current.root,
    };
  }

  async function openEntry(root: string, lock: OpenForest["lock"]) {
    const store = await ForestStore.open(root);
    const recognizeImage: NonNullable<ConstructorParameters<typeof ConversationJobs>[2]> = async (bytes, name, signal, attempt, revision) => {
      const account = model.filesAccount();
      if (!account.available) throw new Error("Configure the selected Provider in Settings.");
      const result = await model.media(revision ?? account.revision, { kind: "ocr" }, signal, { bytes, name }, root, attempt);
      if (result.kind !== "ocr") throw new Error("The Provider did not return OCR text.");
      return result.text;
    };
    const jobs = new ConversationJobs(store, model.provider, recognizeImage, root);
    const entry: OpenForest = { store, jobs, discovery: new ForestDiscovery(store), webResearchRecords: new WebResearchRecords(root),
      lock, sessions: new Set() };
    await jobs.recoverInterrupted();
    return entry;
  }

  async function acquire(root: string, prepare?: PrepareFolder) {
    const lock = await acquireLock(root);
    try {
      const entry = await initializeForest(root, async () => {
        if (prepare) await prepare(root);
        return openEntry(root, lock);
      });
      forests.set(root, entry);
      return entry;
    } catch (error) { lock.close(); throw error; }
  }

  function attach(root: string, entry: OpenForest) {
    const layoutKey = createHash("sha256").update(root).digest("hex");
    const next: ActiveForest = {
      root, sessionId: randomUUID(), layout: path.join(profile, layoutKey + ".layout.json"), entry,
      store: entry.store, jobs: entry.jobs, discovery: entry.discovery, webResearchRecords: entry.webResearchRecords,
      webResearchJobs: new WebResearchJobs(entry.webResearchRecords, model.webResearch(root), () => model.filesAccount().revision),
      writingRequests: new Map(), operations: new Set(),
    };
    entry.sessions.add(next);
    return next;
  }

  function publish(next: ActiveForest) {
    const previous = active;
    active = next;
    if (previous) {
      history.binaryCapture(previous.root, false);
      void retire(previous).catch(() => console.warn("Could not drain Forest work after switching"));
    }
  }

  // A checked-out working tree invalidates the Store's in-memory manifest.
  // Reopen under the existing lock and validate before publishing the change.
  // A failed open rolls the transaction back and leaves the old session live.
  function updateFiles(root: string, refresh: boolean, write: () => Promise<void>) {
    return serialize(async () => {
      const previous = assertCurrent(active);
      if (root !== previous.root) throw new Error("The active Forest changed.");
      if (previous.entry.sessions.size !== 1 || previous.operations.size || previous.writingRequests.size ||
          previous.jobs.activeAnswers || previous.webResearchJobs.activeCount) {
        throw new Error("Wait for work in this Forest to finish, then try again.");
      }
      updating = true;
      try {
        const replacement = await initializeForest(root, async () => {
          await write();
          if (!refresh) return;
          const entry = await openEntry(root, previous.entry.lock);
          const next = attach(root, entry);
          return { next, snapshot: await describe(next) };
        });
        if (replacement) {
          forests.set(root, replacement.next.entry);
          publish(replacement.next);
          return replacement.snapshot;
        }
      } finally { updating = false; }
    });
  }

  async function activate(folder: string, prepare?: PrepareFolder) {
    if (prepare) await fs.mkdir(folder, { recursive: true });
    const root = await fs.realpath(folder);
    // Reuse an open Store and attach its new session without yielding to retirement.
    const entry = forests.get(root) ?? await acquire(root, prepare);
    const next = attach(root, entry);
    try {
      const result = await describe(next);
      await fs.writeFile(recentFile + ".tmp", JSON.stringify(root), "utf8");
      await fs.rename(recentFile + ".tmp", recentFile);
      publish(next);
      return result;
    } catch (error) { release(next); throw error; }
  }

  async function lastFolder() {
    try {
      const folder = JSON.parse(await fs.readFile(recentFile, "utf8"));
      return typeof folder === "string" && path.isAbsolute(folder) ? folder : null;
    } catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return null; throw error; }
  }

  function assertCurrent(session: ActiveForest | undefined): ActiveForest {
    if (shuttingDown || updating || !session || active !== session) throw new Error("Forest is no longer active");
    return session;
  }

  function current(sessionId: unknown) {
    const session = active?.sessionId === sessionId ? active : undefined;
    return assertCurrent(session);
  }

  async function perform<T>(session: ActiveForest, action: () => T | Promise<T>) {
    assertCurrent(session);
    const operation = Promise.resolve(action());
    session.operations.add(operation);
    try {
      const result = await operation;
      assertCurrent(session);
      return result;
    } catch (error) {
      assertCurrent(session);
      throw error;
    } finally { session.operations.delete(operation); }
  }

  function release(session: ActiveForest) {
    const { root, entry } = session;
    entry.sessions.delete(session);
    if (!entry.sessions.size && forests.get(root) === entry) {
      forests.delete(root);
      entry.lock.close();
    }
  }

  async function cancelSession(session: ActiveForest) {
    for (const controller of session.writingRequests.values()) controller.abort();
    await session.webResearchJobs.cancelAll();
  }

  async function retire(session: ActiveForest) {
    onSwitch(session);
    await Promise.allSettled([cancelSession(session), ...session.operations]);
    // Attempts finish on their own Store. Keep it open if a cancellation write still needs a retry.
    session.retirementDrained = true;
    await session.jobs.settled();
    release(session);
  }

  async function cancelAttempts(entry: OpenForest) {
    await entry.jobs.cancelAll();
    for (const session of entry.sessions) {
      if (session.retirementDrained) release(session);
    }
  }

  async function cancelAll() {
    const cancellations = await Promise.allSettled([...forests.values()].flatMap(entry =>
      [cancelAttempts(entry), ...[...entry.sessions].map(cancelSession)]));
    const failed = cancellations.find(result => result.status === "rejected");
    if (failed) throw failed.reason;
  }

  async function shutdown() {
    shuttingDown = true;
    try {
      await activation;
      try {
        await cancelAll();
      } finally {
        await Promise.allSettled([...forests.values()].flatMap(entry => [...entry.sessions].flatMap(session => [...session.operations])));
      }
      for (const entry of forests.values()) entry.lock.close();
      forests.clear();
      active = undefined;
    } catch (error) {
      shuttingDown = false;
      throw error;
    }
  }

  return {
    open: (folder: string, { prepare }: { prepare?: PrepareFolder } = {}) => serialize(() => activate(folder, prepare)),
    restore: () => serialize(async () => {
      if (active) return describe(active);
      const folder = await lastFolder();
      return folder ? activate(folder) : null;
    }),
    describe, lastFolder, current, assertCurrent, perform, updateFiles,
    isOpen: (root: string) => forests.has(root),
    hasActiveJobs: () => [...forests.values()].some(entry => entry.jobs.activeAnswers ||
      [...entry.sessions].some(session => session.writingRequests.size || session.webResearchJobs.activeCount)),
    cancelAll, shutdown,
  };
}
