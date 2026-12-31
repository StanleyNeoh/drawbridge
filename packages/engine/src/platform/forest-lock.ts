import { disk, mounted } from "./runtime";
import { reload, remotePath } from "./volume";
import { remoteForest } from "./remote-forest";

export async function acquireForestLock(root: string): Promise<{ close(): void }> {
  if (remotePath(root)) {
    // Each remote edit session is isolated. The service checks If-Match on every write.
    const remote = remoteForest(root);
    if (!remote) throw new Error("Reopen this remote Forest from Drawbridge Cloud.");
    return { close: () => remote.close() };
  }
  if (mounted(root)) {
    await disk("lock", root);
    return { close: () => { void disk("unlock", root).catch(console.error); } };
  }
  if (!navigator.locks) throw new Error("Open Drawbridge on HTTPS or localhost to safely lock this Forest.");
  const opened = Promise.withResolvers<void>();
  const held = Promise.withResolvers<void>();
  // A closing tab can retain its lock briefly after its window disappears.
  // Queue for that handoff without ever taking ownership from a live editor.
  const waiting = new AbortController();
  const timeout = setTimeout(() => waiting.abort(), 750);
  void navigator.locks.request("drawbridge:" + root, { signal: waiting.signal }, async () => {
    clearTimeout(timeout);
    try { await reload(root); }
    catch (error) { opened.reject(error); return; }
    opened.resolve();
    await held.promise;
  }).catch(error => {
    clearTimeout(timeout);
    opened.reject(waiting.signal.aborted ? new Error("This Forest is already open in another Drawbridge tab.") : error);
  });
  await opened.promise;
  return { close: () => held.resolve() };
}
