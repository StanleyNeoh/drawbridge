import type { ForestSession, ForestWorkbenchApi } from "../../shared/host-contracts";
import { removeConversationDiagnostics } from "../../shared/model-calls";
import type { ChatRecordV1 } from "../../shared/forest-contracts";
import type { ChatSummary } from "../../shared/chat-summary";

type TranscriptListener = { update(record: ChatRecordV1): void; failed(reason: unknown): void };
type Transcript = {
  listener: TranscriptListener;
  record?: ChatRecordV1;
  read?: ReturnType<typeof Promise.withResolvers<void>>;
  failed?: boolean;
};

function needsForestSnapshot(previous: Map<string, ChatSummary>, chats: ChatSummary[]) {
  if (previous.size !== chats.length) return true;
  return chats.some(chat => {
    const before = previous.get(chat.id);
    if (!before || before.treeId !== chat.treeId || JSON.stringify(before.location) !== JSON.stringify(chat.location) ||
      JSON.stringify(before.reference) !== JSON.stringify(chat.reference)) return true;
    const attempt = chat.latestAttempt;
    return !!attempt && attempt.status !== "queued" && attempt.status !== "running" &&
      (attempt.id !== before.latestAttempt?.id || attempt.status !== before.latestAttempt?.status);
  });
}

export function mountForestRefresh(initial: ForestSession, host: Pick<ForestWorkbenchApi, "refresh" | "readChat" | "readConversationProgress">,
  applySnapshot: (snapshot: ForestSession) => void, applyProgress: (snapshot: ForestSession, changed: ChatSummary[]) => void,
  reportPollingError: (failed: boolean) => void) {
  const transcripts = new Map<string, Transcript>();
  const listeners = new Set<() => void>();
  let latest = initial;
  let snapshots = Promise.resolve();
  let queued = 0;
  let polling = false;
  let disposed = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  function stopTimer() {
    clearTimeout(timer);
    timer = undefined;
  }

  function schedule() {
    if (disposed || !polling || queued || timer) return;
    const pending = latest.chats.some(chat => chat.labelPending || chat.latestAttempt?.status === "queued" ||
      chat.latestAttempt?.status === "running");
    if (!pending && ![...transcripts.values()].some(transcript => transcript.failed && !transcript.read)) return;
    timer = setTimeout(() => {
      timer = undefined;
      void refresh(true).catch(() => { if (!disposed) reportPollingError(true); });
    }, 400);
  }

  async function readTranscript(id: string, force = false): Promise<void> {
    const transcript = transcripts.get(id);
    if (disposed || !transcript) return;
    if (force || (!transcript.read && (!transcript.record || transcript.failed))) beginRead(id, transcript);
    while (transcript.read) await transcript.read.promise;
  }

  function beginRead(id: string, transcript: Transcript) {
    const previous = transcript.read;
    const read = Promise.withResolvers<void>();
    transcript.read = read;
    previous?.resolve();
    const isCurrent = () => !disposed && transcripts.get(id) === transcript && transcript.read === read;
    void Promise.resolve().then(() => {
      if (isCurrent()) return host.readChat(id);
    }).then(record => {
      if (!record || !isCurrent()) return;
      transcript.record = record;
      transcript.failed = false;
      transcript.listener.update(record);
    }, reason => {
      if (!isCurrent()) return;
      transcript.failed = true;
      transcript.listener.failed(reason);
    }).finally(() => {
      if (isCurrent()) {
        transcript.read = undefined;
        schedule();
      }
      read.resolve();
    });
  }

  function release(transcript: Transcript) {
    transcript.read?.resolve();
    transcript.read = undefined;
  }

  function refresh(progressOnly: boolean) {
    if (disposed) return Promise.resolve();
    queued++;
    stopTimer();
    // Each request starts a fresh read after preceding snapshots, including when called after a mutation.
    const request = snapshots.then(async () => {
      if (disposed) return;
      const previous = new Map(latest.chats.map(chat => [chat.id, chat]));
      let changed: ChatSummary[] | undefined;
      let next = latest;
      if (progressOnly) {
        const progress = await host.readConversationProgress();
        if (disposed) return;
        if (progress.sessionId !== initial.sessionId) throw new Error("The progress belongs to another Forest session.");
        if (!needsForestSnapshot(previous, progress.chats)) {
          changed = progress.chats.filter(chat => JSON.stringify(chat) !== JSON.stringify(previous.get(chat.id)));
          if (changed.length) next = { ...latest, chats: progress.chats };
        }
      }
      if (changed === undefined) {
        next = await host.refresh();
        if (disposed) return;
        if (next.sessionId !== initial.sessionId) throw new Error("The snapshot belongs to another Forest session.");
      }
      if (next !== latest) {
        latest = next;
        if (changed) applyProgress(next, changed);
        else applySnapshot(next);
        for (const listener of listeners) listener();
      }
      for (const chat of next.chats) {
        const transcript = transcripts.get(chat.id);
        if (!transcript) continue;
        const prior = previous.get(chat.id);
        const attempt = chat.latestAttempt;
        const changed = attempt?.id !== prior?.latestAttempt?.id || attempt?.status !== prior?.latestAttempt?.status ||
          JSON.stringify(chat.reference) !== JSON.stringify(prior?.reference);
        // A changed Attempt can supersede an older read. Periodic reads reuse the in-flight request.
        if (changed || (!transcript.read && (attempt?.status === "running" || transcript.failed))) {
          beginRead(chat.id, transcript);
        }
      }
      reportPollingError(false);
    }).finally(() => {
      queued--;
      schedule();
    });
    snapshots = request.catch(() => {});
    return request;
  }

  return {
    start() { polling = true; schedule(); },
    refresh: () => refresh(false),
    async readSentConversation(id: string) {
      await refresh(false);
      if (!disposed && !latest.chats.some(chat => chat.id === id)) throw new Error("Sent Conversation unavailable in this Forest.");
    },
    getSnapshot: () => latest,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    transcript: (id: string) => transcripts.get(id)?.record,
    mountConversation(id: string, listener: TranscriptListener) {
      const previous = transcripts.get(id);
      if (previous) release(previous);
      const transcript: Transcript = { listener };
      transcripts.set(id, transcript);
      beginRead(id, transcript);
      return () => {
        release(transcript);
        if (transcripts.get(id) === transcript) transcripts.delete(id);
      };
    },
    readTranscript,
    clearCachedDiagnostics() {
      for (const [id, transcript] of transcripts) {
        if (transcript.record) {
          const next = structuredClone(transcript.record);
          if (removeConversationDiagnostics(next)) {
            transcript.record = next;
            transcript.listener.update(next);
          }
        }
        // Supersede reads that may already hold a pre-clear copy.
        if (transcript.read) beginRead(id, transcript);
      }
    },
    dispose() {
      disposed = true;
      stopTimer();
      for (const transcript of transcripts.values()) release(transcript);
      transcripts.clear();
      listeners.clear();
    },
  };
}
