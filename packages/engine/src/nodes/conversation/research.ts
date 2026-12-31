import { parseUuid, type ChatMessage, type ChatRecordV1, type ChatTextAnchorV1, type PassageAnchorV1, type UUID,
  type WholeAnswerAnchorV1 } from "../../shared/forest-contracts";
import type { ConversationContextMode, ConversationSourceContext, EffectiveSourceContext } from "../types";
import type { ProviderMessage } from "../../shared/provider-contracts";
import { validRange } from "../../research/context/ranges";
import type { AnchorContextOptions, ResearchNode } from "../research-types";

type HistoryMessage = { role: ProviderMessage["role"]; record: ChatMessage; selection?: ChatTextAnchorV1["text"] };
type Branch = Pick<ChatRecordV1, "id" | "reference" | "parentHistoryThrough">;

export class ConversationResearchNode implements ResearchNode {
  resolveAnchorContext({ saved, defaults, hasAnchor }: AnchorContextOptions): ConversationSourceContext {
    if (hasAnchor === false) return { kind: "chat", mode: "full-history" };
    return saved?.kind === "chat" ? saved : { kind: "chat", mode: defaults?.conversationContextMode ?? "full-history" };
  }

  anchorContextInstructions(context: EffectiveSourceContext) {
    if (context.kind !== "chat") throw new Error("Expected conversation source context");
    const history = context.mode === "selected-message"
      ? "The immediate Parent contributes its selected message."
      : "Use the supplied history in order. Any Parent Conversation history ends at the branch point.";
    return history + " If an earlier conversation message has a focus range, use that selection for ambiguous references in the latest question.";
  }

  validateAnchor(chat: ChatRecordV1, anchor: ChatTextAnchorV1 | WholeAnswerAnchorV1) {
    this.history(chat, parseUuid(anchor.messageId), anchor);
  }

  validateParentContext(chat: ChatRecordV1, parent: ChatRecordV1) {
    this.parentHistory(chat, parent, chat.reference?.anchor);
  }

  parentHistoryBoundary(parent: ChatRecordV1) {
    const latest = parent.turns.findLast(turn => turn.attempt.status === "completed")?.attempt;
    return latest?.status === "completed" ? latest.answer.id : null;
  }

  private history(chat: ChatRecordV1, through?: UUID, anchor?: ChatTextAnchorV1 | WholeAnswerAnchorV1): HistoryMessage[] {
    if (anchor && anchor.chatId !== chat.id) throw new Error("Invalid conversation anchor");
    const messages: HistoryMessage[] = [];
    for (const turn of chat.turns) {
      const candidates: HistoryMessage[] = [{ role: "user", record: turn.question }];
      if (turn.attempt.status === "completed") candidates.push({ role: "assistant", record: turn.attempt.answer });
      for (const item of candidates) {
        const { record } = item;
        messages.push(item);
        if (record.id !== through) continue;
        if (anchor && (anchor.revision !== record.revision ||
          (anchor.kind === "chat-text" ? !validRange(record.text, anchor.text) : item.role !== "assistant"))) {
          throw new Error("Branch passage has changed");
        }
        item.selection = anchor?.kind === "chat-text" ? anchor.text : undefined;
        return messages;
      }
    }
    if (through !== undefined) throw new Error("Referenced message is unavailable");
    return messages;
  }

  context(chat: ChatRecordV1, questionId: UUID) {
    return this.history(chat, questionId).map(item => ({ ...item, chatId: chat.id }));
  }

  inheritedContext(chat: Branch, parent: ChatRecordV1, mode: ConversationContextMode) {
    const anchor = chat.reference?.anchor;
    const history = this.parentHistory(chat, parent, anchor);
    const context = anchor && mode === "selected-message" ? history.slice(-1) : history;
    return context.map(item => ({ ...item, chatId: parent.id }));
  }

  private parentHistory(chat: Branch, parent: ChatRecordV1, anchor?: PassageAnchorV1) {
    if (parent.id === chat.id) throw new Error("Invalid conversation parent");
    if (anchor && (!("chatId" in anchor) || anchor.chatId !== parent.id)) throw new Error("Invalid conversation anchor");
    if (anchor) return this.history(parent, anchor.messageId, anchor);
    const cutoff = chat.parentHistoryThrough;
    if (cutoff === undefined) throw new Error("The Conversation Branch is missing its Parent history cutoff.");
    return cutoff === null ? [] : this.history(parent, cutoff);
  }
}
