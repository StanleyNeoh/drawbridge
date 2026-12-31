import { pack } from "./archive.ts";
import type { Forest } from "./forest.ts";

/** One open Forest per workbench. A missing snapshot is different from a failed read. */
export interface ForestStorage {
  load(): Promise<Uint8Array | null>;
  save(bytes: Uint8Array): Promise<void>;
  exportFile(bytes: Uint8Array, name: string): Promise<void>;
}

type State = { forest: Forest; status: "saved" | "saving" | "error"; error?: string };

/** Serialize writes and coalesce edits made while the host is busy. A failed
 * write keeps the latest working copy available for retry and export. */
export class ForestSession {
  private state: State;
  private storage: ForestStorage;
  private writing = false;
  private listeners = new Set<() => void>();

  constructor(forest: Forest, storage: ForestStorage) {
    this.state = { forest, status: "saved" };
    this.storage = storage;
  }

  snapshot = () => this.state;

  subscribe = (notify: () => void) => {
    this.listeners.add(notify);
    return () => this.listeners.delete(notify);
  };

  private update(state: State) {
    this.state = state;
    this.listeners.forEach(notify => notify());
  }

  async save(next: Forest = this.state.forest) {
    this.update({ forest: next, status: "saving" });
    if (this.writing) return;
    this.writing = true;
    try {
      while (this.state.status === "saving") {
        const { forest } = this.state;
        await this.storage.save(pack(forest));
        if (forest === this.state.forest) this.update({ forest, status: "saved" });
      }
    } catch (error) {
      this.update({
        forest: this.state.forest,
        status: "error",
        error: error instanceof Error ? error.message : String(error),
      });
    } finally {
      this.writing = false;
    }
  }

  async exportFile() {
    const { forest } = this.state;
    await this.storage.exportFile(pack(forest), "Drawbridge Forest.zip");
  }
}
