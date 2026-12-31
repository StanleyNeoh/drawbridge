import { parseUuid, referenceAt, refreshAnchorPath, type ChatAttemptV1, type ChatRecordV1, type Question, type QuestionReceipt, type TreeRecordV1, type UUID } from "../shared/forest-contracts";
import type { ChatSummary } from "../shared/chat-summary";
import type { ModelFileReference } from "../shared/model-files";
import { researchNodes } from "../nodes/research";
import { allowsLocalEvidence, type ResearchStore } from "../research/context/local-evidence";
import { projectConversationHistory, type ConversationHistory } from "../research/conversation/history";
import type { ConversationRequestInput } from "../research/conversation/request";
import { cleanTitle, currentChat, inProgress, message, now, uuid, type Turn } from "./conversation-records";

export interface ConversationTurnStore extends ResearchStore {
  readChat(id: string): Promise<ChatRecordV1>;
  createChat(record: ChatRecordV1, tree: TreeRecordV1): Promise<ChatRecordV1>;
  updateChat(id: string, update: (current: ChatRecordV1 | null) => ChatRecordV1): Promise<ChatRecordV1>;
  chatSummaries(): Promise<ChatSummary[]>;
}

export type ValidateConversationFiles = (files: readonly ModelFileReference[], context: { chat: ChatRecordV1; history: ConversationHistory }) => Promise<void>;
export type QueuedAttempt = ConversationRequestInput & { turn: Turn; created?: boolean };

export class ConversationTurns {
  constructor(private readonly store: ConversationTurnStore) {}

  async queueQuestion({ target, question, scope }: Question,
    modelFiles: readonly ModelFileReference[] | undefined,
    needsLabel: () => boolean, validateFiles?: ValidateConversationFiles): Promise<QueuedAttempt> {
    if (typeof question !== "string" || !question.trim()) throw new Error("A question is required");
    const continuing = target.kind === "continue" ? target.chatId : undefined;
    const sourcePage = scope?.sourcePage;
    const turn: Turn = { question: { ...message(question.trim()), ...(modelFiles?.length && { modelFiles }) },
      ...(sourcePage !== undefined && Number.isSafeInteger(sourcePage) && sourcePage >= 0 ? { sourcePage } : {}),
      attempt: { id: uuid(), status: "queued", startedAt: now() } };
    let chat: ChatRecordV1;
    let history: ConversationHistory | undefined;
    if (continuing !== undefined) {
      const chatKey = parseUuid(continuing);
      const append = (old: ChatRecordV1 | null) => {
        const record = currentChat(old);
        if (record.turns.some(item => inProgress(item.attempt))) throw new Error("A question is already running in this chat");
        return { ...record, turns: [...record.turns, turn] };
      };
      const checked = validateFiles ? await this.store.readChat(chatKey) : undefined;
      if (validateFiles && checked) history = await this.validateHistory(append(checked), turn.question.id, validateFiles);
      chat = await this.store.updateChat(chatKey, old => {
        if (checked && (old?.turns.length !== checked.turns.length || old?.turns.at(-1)?.attempt.id !== checked.turns.at(-1)?.attempt.id)) {
          throw new Error("The Conversation changed. Send the question again.");
        }
        return append(old);
      });
    } else {
      const id = uuid();
      const record = { version: 1, id, turns: [turn],
        ...(needsLabel() ? { labelOrigin: "pending" } : {}),
      } as const satisfies Omit<ChatRecordV1, "treeId">;
      if (target.kind === "branch" || target.kind === "unanchored-branch") {
        const anchor = target.kind === "branch" ? target.anchor : undefined;
        const ancestor = await this.store.readChat(parseUuid(target.kind === "branch" ? target.anchor.chatId : target.chatId));
        if (anchor) researchNodes.chat.validateAnchor(ancestor, anchor);
        const candidate: ChatRecordV1 = {
          ...record, treeId: ancestor.treeId,
          reference: anchor ? referenceAt(anchor) : { parent: { kind: "chat", id: ancestor.id } },
          ...(!anchor && { parentHistoryThrough: researchNodes.chat.parentHistoryBoundary(ancestor) }),
        };
        if (validateFiles) history = await this.validateHistory(candidate, turn.question.id, validateFiles, ancestor);
        chat = await this.store.updateChat(id, () => candidate);
      } else {
        const treeId = uuid();
        const anchor = target.kind === "source" ? target.anchor : undefined;
        const resourceId = anchor?.source.resourceId ?? (target.kind === "document" ? target.resourceId : undefined);
        let tree: TreeRecordV1 = { version: 1, id: treeId, root: { kind: "chat", chatId: id }, title: turn.question.text.slice(0, 80), overrides: {} };
        let reference: ChatRecordV1["reference"];
        if (resourceId !== undefined) {
          const manifest = await this.store.readManifest();
          const resource = manifest.resources.find(file => file.resourceId === parseUuid(resourceId));
          if (!resource) throw new Error("Forest node is unavailable");
          const existing = manifest.trees.find(item => item.root.kind !== "chat" && item.root.resourceId === resourceId);
          if (anchor) {
            if (!allowsLocalEvidence(resource, manifest.settings, existing)) throw new Error("This source is excluded from research");
            const loaded = await this.store.readResource(resourceId);
            const current = refreshAnchorPath(anchor, () => loaded.resource.relativePath);
            await researchNodes[resource.kind].verifyDestination(current, loaded.resource, loaded.content);
            reference = referenceAt(current);
          }
          const { kind, relativePath, resourceId: key } = resource;
          tree = { ...tree, root: { kind, relativePath, resourceId: key }, title: relativePath.split("/").at(-1)! };
          reference ??= { parent: { kind, id: key } };
        }
        const candidate = { ...record, ...(reference && { reference }), treeId };
        if (validateFiles) history = await this.validateHistory(candidate, turn.question.id, validateFiles);
        chat = await this.store.createChat(candidate, tree);
      }
    }
    // The approval is for this Attempt only. A Retry never inherits it.
    return { chat, turn, history, requestWebSearch: scope?.requestWebSearch === true, created: continuing === undefined };
  }

  private async validateHistory(chat: ChatRecordV1, questionId: UUID, validate: ValidateConversationFiles,
    parent?: ChatRecordV1) {
    const history = await projectConversationHistory(this.store, chat, questionId, { parent });
    await validate(history.messages.flatMap(message => message.modelFiles), { chat, history });
    return history;
  }

  async queueRetry(chatId: string, questionId: string, expectedAttemptId: string, validateFiles?: ValidateConversationFiles): Promise<QueuedAttempt> {
    const chatKey = parseUuid(chatId);
    const id = parseUuid(questionId);
    const expected = parseUuid(expectedAttemptId);
    const retryTurn = (chat: ChatRecordV1) => {
      const turn = chat.turns.at(-1);
      if (!turn || turn.question.id !== id || turn.attempt.id !== expected || inProgress(turn.attempt) || turn.attempt.status === "completed") {
        throw new Error("This question cannot be retried");
      }
      return turn;
    };
    let history: ConversationHistory | undefined;
    if (validateFiles) {
      const chat = await this.store.readChat(chatKey);
      retryTurn(chat);
      history = await this.validateHistory(chat, id, validateFiles);
    }
    const attempt: ChatAttemptV1 = { id: uuid(), status: "queued", startedAt: now() };
    const chat = await this.store.updateChat(chatKey, old => {
      const chat = currentChat(old);
      const turn = retryTurn(chat);
      return { ...chat, turns: [...chat.turns.slice(0, -1), {
        ...turn, previousAttempts: [...turn.previousAttempts ?? [], turn.attempt], attempt,
      }] };
    });
    return { chat, turn: chat.turns.at(-1)!, history };
  }

  updateAttempt(receipt: QuestionReceipt, signal: AbortSignal, change: (attempt: ChatAttemptV1) => ChatAttemptV1,
    titleInAnswer?: { title?: string }) {
    return this.store.updateChat(receipt.chatId, old => {
      const chat = currentChat(old);
      let finishedWithTitle = false;
      const turns = chat.turns.map(turn => {
        if (turn.question.id !== receipt.questionId || turn.attempt.id !== receipt.attemptId || !inProgress(turn.attempt)) return turn;
        const attempt = signal.aborted
          ? { ...turn.attempt, status: "canceled" as const, finishedAt: now() }
          : change(turn.attempt);
        finishedWithTitle = titleInAnswer !== undefined && !inProgress(attempt);
        return { ...turn, attempt };
      });
      if (!finishedWithTitle || chat.labelOrigin !== "pending") return { ...chat, turns };
      const label = signal.aborted ? undefined : cleanTitle(titleInAnswer?.title);
      return { ...chat, turns, label, labelOrigin: label ? "generated" : undefined };
    });
  }

  updateLabel(chatId: UUID, signal: AbortSignal, title?: string) {
    return this.store.updateChat(chatId, old => {
      const chat = currentChat(old);
      if (chat.labelOrigin !== "pending") return chat;
      const label = !signal.aborted && typeof title === "string" ? cleanTitle(title) : undefined;
      return { ...chat, label, labelOrigin: label ? "generated" : undefined };
    });
  }

  async recoverInterrupted(hasAttempt: (id: UUID) => boolean, hasLabel: (id: UUID) => boolean) {
    for (const chat of await this.store.chatSummaries()) {
      const status = chat.latestAttempt?.status;
      if (status !== "queued" && status !== "running" && !chat.labelPending) continue;
      await this.store.updateChat(chat.id, old => {
        const record = currentChat(old);
        const label = record.labelOrigin === "pending" && !hasLabel(record.id) ? { labelOrigin: undefined } : {};
        const turns = record.turns.map(turn => inProgress(turn.attempt) && !hasAttempt(turn.attempt.id)
          ? { ...turn, attempt: { ...turn.attempt, status: "interrupted" as const, finishedAt: now() } } : turn);
        return { ...record, ...label, turns };
      });
    }
  }
}
