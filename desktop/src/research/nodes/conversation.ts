import type { ChatMessage, ChatRecordV1, ChatTextAnchorV1, PassageAnchorV1, UUID, WholeAnswerAnchorV1 } from "../../shared/forest-contracts";
import type { ConversationContextMode } from "../../shared/nodes";
import type { ProviderMessage } from "../../shared/provider-contracts";
import { validRange } from "../context/ranges";

type HistoryMessage = { role: ProviderMessage["role"]; record: ChatMessage; selection?: ChatTextAnchorV1["text"] };

export function conversation(chat: ChatRecordV1, through?: UUID, anchor?: ChatTextAnchorV1 | WholeAnswerAnchorV1): HistoryMessage[] {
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

export function conversationContext(chat: ChatRecordV1, questionId: UUID, parent?: ChatRecordV1,
  anchor?: PassageAnchorV1, mode?: ConversationContextMode) {
  const ownHistory = conversation(chat, questionId).map(item => ({ ...item, chatId: chat.id }));
  if (!parent) return ownHistory;
  if (parent.id === chat.id) throw new Error("Invalid conversation parent");
  if (anchor && (!("chatId" in anchor) || anchor.chatId !== parent.id)) throw new Error("Invalid conversation anchor");
  const cutoff = chat.parentHistoryThrough;
  const history = cutoff === null ? [] : conversation(parent, anchor?.messageId ?? cutoff, anchor);
  const context = anchor && mode === "selected-message" ? history.slice(-1) : history;
  return [...context.map(item => ({ ...item, chatId: parent.id })), ...ownHistory];
}
