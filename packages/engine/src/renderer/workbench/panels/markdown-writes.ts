import type { ResourceRecord } from "../../../shared/forest-contracts";

export type MarkdownDraft = { file: ResourceRecord; text: string; error?: string };
export type SaveState = { status: "saving" | "failed"; error?: string };

export function createMarkdownWrites() {
  const pending = new Map<string, Promise<void>>();
  const drafts = new Map<string, MarkdownDraft>();
  const states = new Map<string, SaveState>();
  const retries = new Map<string, () => Promise<void>>();
  const versions = new Map<string, number>();
  const listeners = new Set<() => void>();
  function publish() { for (const listener of listeners) listener(); }
  function waitFor(id: string) { return pending.get(id) ?? Promise.resolve(); }
  async function settle(ids?: string[]) {
    while (ids ? ids.some(id => pending.has(id)) : pending.size)
      await Promise.all(ids ? ids.map(waitFor) : pending.values());
  }
  function save(id: string, draft: MarkdownDraft, write: () => Promise<MarkdownDraft | undefined>) {
    const version = (versions.get(id) ?? 0) + 1;
    versions.set(id, version);
    drafts.set(id, draft);
    states.set(id, { status: "saving" });
    retries.set(id, () => save(id, drafts.get(id) ?? draft, write));
    const result = waitFor(id).then(async () => {
      // A later draft supersedes queued text, but never interrupt an in-flight save.
      if (versions.get(id) !== version) return;
      let failed: MarkdownDraft | undefined;
      try { failed = await write(); }
      catch (error) { failed = { ...draft, error: String(error) }; }
      if (versions.get(id) !== version) return;
      if (failed) {
        drafts.set(id, failed);
        states.set(id, { status: "failed", error: failed.error ?? "The document could not be saved." });
      } else {
        drafts.delete(id);
        states.delete(id);
        retries.delete(id);
      }
    }).finally(() => {
      if (pending.get(id) === result) pending.delete(id);
      publish();
    });
    pending.set(id, result);
    publish();
    return result;
  }
  return {
    waitFor, settle, save,
    unsaved: () => drafts.size > 0 || pending.size > 0,
    draft: (id: string) => drafts.get(id),
    state: (id: string) => states.get(id),
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    async retry(ids = [...drafts.keys()]) {
      await settle(ids);
      await Promise.all(ids.map(id => states.get(id)?.status === "failed" ? retries.get(id)?.() : undefined));
    },
    discard(ids: string[]) {
      for (const id of ids) {
        // Closing waits for all writes before allowing an explicit discard.
        if (pending.has(id)) throw new Error("Wait for the document to finish saving.");
        drafts.delete(id); states.delete(id); retries.delete(id);
      }
      publish();
    },
    async flush() {
      await settle();
      if (drafts.size) throw new Error("Markdown could not be saved. Retry Save, discard changes, or keep working.");
    },
  };
}
