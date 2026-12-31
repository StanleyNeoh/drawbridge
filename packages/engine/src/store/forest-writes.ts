import { ForestFiles, missing } from "./files";

const pending = new Map<string, Promise<unknown>>();
type ForestRevision = { value: number; needsReplay: boolean };
const revisions = new Map<string, WeakRef<ForestRevision>>();

export const json = (value: unknown) => JSON.stringify(value, null, 2) + "\n";

export async function readJson(files: ForestFiles, path: string): Promise<unknown> {
  return JSON.parse((await files.read(path)).toString("utf8"));
}

export async function readJournal(files: ForestFiles, path: string) {
  try { return await readJson(files, path); }
  catch (error) { if (!missing(error)) throw error; }
}

export function stageJournal(files: ForestFiles, path: string, value: unknown) {
  // The Forest queue excludes other writers. Publish with a single rename so
  // interruption cannot leave the journal hard-linked to its temporary file.
  return files.write(path, json(value), { beforeCommit: async () => {
    try { await files.stat(path); }
    catch (error) { if (missing(error)) return; throw error; }
    throw new Error(`A pending Forest write already exists at ${path}`);
  } });
}

export class ForestWrites {
  private readonly key: string;
  private readonly revision: ForestRevision;

  constructor(root: string, private readonly recoveries: ReadonlyArray<() => Promise<unknown>>) {
    this.key = process.platform === "win32" ? root.toLowerCase() : root;
    // Multiple Stores may open the same directory. Their serialization and read revision must agree.
    for (const [key, reference] of revisions) if (!reference.deref()) revisions.delete(key);
    this.revision = revisions.get(this.key)?.deref() ?? { value: 0, needsReplay: true };
    revisions.set(this.key, new WeakRef(this.revision));
  }

  open<T>(prepare: () => Promise<void>, finish: () => Promise<T>) {
    return this.change(async () => {
      await prepare();
      await this.replay();
      return finish();
    });
  }

  run<T>(operation: () => Promise<T>) {
    return this.change(async () => {
      await this.replay();
      return operation();
    });
  }

  // Queries and atomic checkpoints share the queue without invalidating Forest search data.
  withCurrentRevision<T>(operation: (revision: number) => Promise<T>) {
    return this.exclusive(async () => {
      if (this.revision.needsReplay) {
        await this.replay();
        this.revision.needsReplay = false;
      }
      return operation(this.revision.value);
    });
  }

  private change<T>(operation: () => Promise<T>) {
    return this.exclusive(async () => {
      this.revision.value++;
      this.revision.needsReplay = true;
      const result = await operation();
      this.revision.needsReplay = false;
      return result;
    });
  }

  private async replay() {
    for (const recover of this.recoveries) await recover();
  }

  private async exclusive<T>(operation: () => Promise<T>): Promise<T> {
    const next = (pending.get(this.key) ?? Promise.resolve()).catch(() => undefined).then(operation);
    pending.set(this.key, next);
    try { return await next; }
    finally { if (pending.get(this.key) === next) pending.delete(this.key); }
  }
}
