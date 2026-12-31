import { parseUuid, type Question, type QuestionReceipt } from "../shared/forest-contracts";
import type { ModelFileReference } from "../shared/model-files";
import type { ModelProvider } from "../shared/provider-contracts";
import { ConversationAnswer } from "../research/conversation/answer";
import type { RecognizeImage } from "../research/tools/ocr-to-markdown";
import type { ConversationToolRegistry } from "../research/tools";
import type { ConfirmPublication } from "../research/writing/publication";
import { JobGroup, type JobLifecycle } from "./job-group";
import { ConversationAttemptJob, type AttemptStore } from "./conversation-attempt";
import { ConversationLabelJob } from "./conversation-label";
import { ConversationTurns, type ConversationTurnStore, type QueuedAttempt, type ValidateConversationFiles } from "./conversation-turns";

type JobStore = ConversationTurnStore & AttemptStore;
type AttemptOptions = { provider?: ModelProvider; accountRevision?: number; confirmPublication?: ConfirmPublication };
type RecognizeAttemptImage = (...args: [...Parameters<RecognizeImage>, accountRevision?: number]) => ReturnType<RecognizeImage>;

type FailedCancellation = { receipt: QuestionReceipt; clearPendingTitle: boolean; error: unknown; retry?: Promise<void> };

export class ConversationJobs implements JobLifecycle {
  private readonly attempts = new JobGroup();
  private readonly labels = new JobGroup();
  private readonly turns: ConversationTurns;
  private readonly submissions = new Set<Promise<QuestionReceipt>>();
  private readonly failedCancellations = new Map<string, FailedCancellation>();
  private cancellation?: Promise<void>;

  constructor(private readonly store: JobStore, private readonly provider: ModelProvider,
    private readonly recognizeImage?: RecognizeAttemptImage, private readonly root?: string, private readonly tools?: ConversationToolRegistry) {
    this.turns = new ConversationTurns(store);
  }

  sendQuestion(command: Question & { attachments?: readonly ModelFileReference[] }, validateFiles?: ValidateConversationFiles,
    destination: AttemptOptions = {}) {
    const provider = destination.provider ?? this.provider;
    return this.submit(() => this.turns.queueQuestion(command, command.attachments,
      () => Boolean(provider.titleInAnswer || provider.generateLabel), validateFiles), destination);
  }

  retry(chatId: string, questionId: string, expectedAttemptId: string, validateFiles?: ValidateConversationFiles,
    destination: AttemptOptions = {}) {
    return this.submit(() => this.turns.queueRetry(chatId, questionId, expectedAttemptId, validateFiles), destination);
  }

  private submit(queue: () => Promise<QueuedAttempt>, destination: AttemptOptions) {
    if (this.cancellation) return Promise.reject(new Error("Conversation requests are being canceled."));
    const submission = Promise.resolve().then(queue)
      .then(attempt => this.launch(attempt, destination))
      .finally(() => this.submissions.delete(submission));
    this.submissions.add(submission);
    return submission;
  }

  private async launch({ chat, turn, created, history, requestWebSearch }: QueuedAttempt, { provider = this.provider, accountRevision, confirmPublication }: AttemptOptions) {
    const receipt = { chatId: chat.id, questionId: turn.question.id, attemptId: turn.attempt.id };
    if (this.cancellation) {
      // A submission still saving its queued Attempt belongs to the work being drained.
      await this.persistCancellation(receipt, true);
      return receipt;
    }
    if (created && chat.labelOrigin === "pending" && !provider.titleInAnswer) {
      const generate = provider.generateLabel;
      if (generate) void this.labels.start(new ConversationLabelJob(this.turns, generate.bind(provider), chat, this.root)).catch(() => {});
    }
    const nativeTitle = chat.labelOrigin === "pending" && chat.turns[0].question.id === turn.question.id && !this.labels.has(chat.id);
    const recognize = this.recognizeImage;
    const answer = new ConversationAnswer(this.store, provider,
      recognize && ((...args: Parameters<RecognizeImage>) => recognize(...args, accountRevision)), this.root, this.tools);
    const attempt = new ConversationAttemptJob(receipt, this.turns, this.store, answer, { chat, history, requestWebSearch }, nativeTitle,
      () => this.persistCancellation(receipt, nativeTitle), confirmPublication);
    void this.attempts.start(attempt).catch(() => console.error("Could not persist the Conversation Attempt outcome"));
    return receipt;
  }

  hasAttempt(id: string) { return this.attempts.has(parseUuid(id)) || this.failedCancellations.has(id); }

  get activeCount() { return this.activeAnswers + this.labels.activeCount; }
  get activeAnswers() { return this.submissions.size + this.attempts.activeCount + this.failedCancellations.size; }

  async settled() {
    await Promise.allSettled(this.submissions);
    await this.cancellation;
    await Promise.all([this.attempts.settled(), this.labels.settled()]);
    await Promise.allSettled([...this.failedCancellations.values()].map(failed => failed.retry));
    const failed = this.failedCancellations.values().next().value;
    if (failed) throw failed.error;
  }

  private persistCancellation(receipt: QuestionReceipt, clearPendingTitle: boolean) {
    const failed = this.failedCancellations.get(receipt.attemptId);
    if (failed?.retry) return failed.retry;
    const write = Promise.resolve()
      .then(() => this.turns.updateAttempt(receipt, AbortSignal.abort(), attempt => attempt, clearPendingTitle ? {} : undefined))
      .then(() => { this.failedCancellations.delete(receipt.attemptId); }, error => {
        this.failedCancellations.set(receipt.attemptId, { receipt, clearPendingTitle, error });
        throw error;
      });
    if (failed) failed.retry = write;
    return write;
  }

  async cancel(attemptId: string) {
    const id = parseUuid(attemptId);
    if (this.attempts.has(id)) return this.attempts.cancel(id);
    const failed = this.failedCancellations.get(id);
    if (failed) await this.persistCancellation(failed.receipt, failed.clearPendingTitle);
  }

  cancelAll() {
    if (this.cancellation) return this.cancellation;
    const { promise, resolve, reject } = Promise.withResolvers<void>();
    this.cancellation = promise;
    const submissions = Promise.allSettled(this.submissions);
    const retries = [...this.failedCancellations.keys()].filter(id => !this.attempts.has(id)).map(id => this.cancel(id));
    void Promise.allSettled([this.attempts.cancelAll(), this.labels.cancelAll(), submissions, ...retries]).then(outcomes => {
      this.cancellation = undefined;
      const pending = this.failedCancellations.values().next().value;
      const failed = outcomes.find(outcome => outcome.status === "rejected");
      if (pending) reject(pending.error);
      else if (failed) reject(failed.reason);
      else resolve();
    });
    return promise;
  }

  // Invoke when the host takes ownership of a Forest, before accepting new jobs.
  async recoverInterrupted() {
    await this.turns.recoverInterrupted(id => this.attempts.has(id), id => this.labels.has(id));
    this.failedCancellations.clear();
  }
}
