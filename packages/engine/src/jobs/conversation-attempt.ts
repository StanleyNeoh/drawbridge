import { UnavailableModelFile } from "../shared/provider";
import type { ChatAttemptV1, ChatMessage, ChatRequestSnapshot, QuestionReceipt, UUID } from "../shared/forest-contracts";
import { chatTitle } from "../shared/chat-summary";
import type { ConversationAnswer } from "../research/conversation/answer";
import type { ConversationRequestInput } from "../research/conversation/request";
import { ImageOcrFailure, type ImageOcrOutput } from "../research/tools/ocr-to-markdown";
import { cleanTitle, message, now } from "./conversation-records";
import type { ConversationTurns } from "./conversation-turns";
import type { Job } from "./job-group";
import type { MarkdownOutput } from "../store/markdown-documents";
import type { ConfirmPublication } from "../research/writing/publication";

export interface AttemptStore {
  checkpointAttempt(receipt: QuestionReceipt, text: string): Promise<void>;
  publishMarkdownFile(chatId: UUID, attemptId: UUID, content: string, answer: ChatMessage,
    output: MarkdownOutput, sourceImage?: ImageOcrOutput): Promise<void>;
}

export class ConversationAttemptJob implements Job<void> {
  private committing = false;

  constructor(readonly receipt: QuestionReceipt, private readonly turns: Pick<ConversationTurns, "updateAttempt">,
    private readonly store: AttemptStore, private readonly answer: ConversationAnswer,
    private readonly request: ConversationRequestInput,
    private readonly nativeTitle: boolean, private readonly persistCancellation: () => Promise<void>,
    private readonly confirmPublication?: ConfirmPublication) {}

  get id() { return this.receipt.attemptId; }

  canCancel() { return !this.committing; }

  onCancel() { return this.persistCancellation(); }

  async execute(signal: AbortSignal) {
    try {
      const running = await this.transition(signal, attempt => ({ ...attempt, status: "running" }));
      if (!running.turns.some(turn => turn.attempt.id === this.id && turn.attempt.status === "running")) return;
      const inspect = async (snapshot: ChatRequestSnapshot, received = false) => {
        await this.transition(signal, attempt => {
          const sent = received ? attempt.requests?.at(-1) : undefined;
          const request = { ...snapshot, callId: snapshot.callId ?? sent?.callId ?? crypto.randomUUID(),
            calledAt: snapshot.calledAt ?? sent?.calledAt ?? Date.now() };
          return { ...attempt, requests: [...(received ? attempt.requests?.slice(0, -1) : attempt.requests) ?? [], request] };
        });
      };
      const includeTitle = this.nativeTitle && running.labelOrigin === "pending";
      let ordinal = 0;
      const nextAttemptCall = () => ({ id: this.id, ordinal: ++ordinal });
      const result = await this.answer.run(this.request, this.receipt.questionId, chatTitle(running), signal, includeTitle, inspect,
        async evidence => { await this.transition(signal, attempt => ({ ...attempt, evidence })); }, nextAttemptCall,
        async partialText => {
          signal.throwIfAborted();
          // Once received, this text must reach the save queue even if Cancel arrives while another write is pending.
          await this.store.checkpointAttempt(this.receipt, partialText);
        });
      if (result.status !== "completed") {
        await this.transition(signal, attempt => ({ ...attempt, finishedAt: now(), ...result,
          ...(result.status === "failed" && result.code === "content-filter" && { partialText: undefined }),
        }));
        return;
      }
      const { output, evidence, markdownEdit, title, extraction } = result;
      const response = message(result.text, true);
      if (extraction && markdownEdit) {
        await this.publish(signal, extraction.content, response, {
          title: extraction.path.split("/").at(-1)!,
          evidence, conversationTitle: this.nativeTitle ? cleanTitle(title) : undefined,
          extraction: { path: extraction.path, source: extraction.source, edit: markdownEdit },
        });
        return;
      }
      if (output) {
        try {
          await this.publish(signal, output.content, response, {
            title: output.title, evidence, conversationTitle: this.nativeTitle ? cleanTitle(title) : undefined,
          }, output.sourceImage);
        } catch (error) {
          if (output.sourceImage) throw new ImageOcrFailure(error instanceof Error ? error.message : "Image OCR could not be saved.");
          throw error;
        }
        return;
      }
      await this.transition(signal, attempt => ({ ...attempt, status: "completed", finishedAt: now(),
        evidence, answer: response, partialText: undefined, ...(markdownEdit && { markdownEdit }) }), title);
    } catch (error) {
      if (signal.aborted) return;
      const attachmentUnavailable = error instanceof UnavailableModelFile;
      const statusMessage = error instanceof ImageOcrFailure || error instanceof UnavailableModelFile ? error.message : undefined;
      await this.transition(signal, attempt => ({ ...attempt, status: "failed", code: "unavailable", finishedAt: now(), statusMessage,
        ...(attachmentUnavailable && { attachmentUnavailable: true }),
      }));
    }
  }

  private async publish(signal: AbortSignal, content: string, response: ChatMessage, output: MarkdownOutput, image?: ImageOcrOutput) {
    signal.throwIfAborted();
    const approved = await this.confirmPublication?.({
      action: output.extraction ? "extract" : image ? "ocr" : "create",
      target: output.extraction?.path ?? output.title, content,
    }, signal);
    signal.throwIfAborted();
    if (!approved) {
      await this.transition(signal, attempt => ({ ...attempt, status: "canceled", finishedAt: now(), partialText: undefined }));
      return;
    }
    this.committing = true;
    await this.store.publishMarkdownFile(this.receipt.chatId, this.id, content, response, output, image);
  }

  private async transition(signal: AbortSignal, change: (attempt: ChatAttemptV1) => ChatAttemptV1, title?: string) {
    signal.throwIfAborted();
    return this.turns.updateAttempt(this.receipt, signal, change, this.nativeTitle ? { title } : undefined);
  }
}
