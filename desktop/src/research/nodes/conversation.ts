import type { ChatAttemptV1, ChatMessage, ChatRecordV1, ChatTextAnchorV1, UUID } from "../../shared/forest-contracts";
import type { ProviderMessage } from "../../shared/provider-contracts";
import type { RootSourceContext } from "../../shared/nodes";
import { validRange } from "../context/ranges";

type HistoryMessage = { role: ProviderMessage["role"]; record: ChatMessage; attempt?: ChatAttemptV1; selection?: ChatTextAnchorV1["text"] };

export function conversation(chat: ChatRecordV1, through: UUID, anchor?: ChatTextAnchorV1): HistoryMessage[] {
  const messages: HistoryMessage[] = [];
  for (const turn of chat.turns) {
    const candidates: HistoryMessage[] = [{ role: "user", record: turn.question }];
    if (turn.attempt.status === "completed") candidates.push({ role: "assistant", record: turn.attempt.answer, attempt: turn.attempt });
    for (const item of candidates) {
      const { record } = item;
      messages.push(item);
      if (record.id !== through) continue;
      if (anchor && (anchor.revision !== record.revision || !validRange(record.text, anchor.text))) throw new Error("Branch passage has changed");
      item.selection = anchor?.text;
      return messages;
    }
  }
  throw new Error("Referenced message is unavailable");
}

export async function conversationContext(store: { readChat(id: string): Promise<ChatRecordV1> },
  chat: ChatRecordV1, questionId: UUID, source?: RootSourceContext) {
  const segments = [{ chat, messages: conversation(chat, questionId) }];
  const visited = new Set([chat.id]);
  let root = chat;
  while (root.parent?.kind === "branch") {
    const anchor = root.parent.anchor;
    if (visited.has(anchor.chatId)) throw new Error("Invalid branch cycle");
    visited.add(anchor.chatId);
    root = await store.readChat(anchor.chatId);
    if (root.treeId !== chat.treeId) throw new Error("Branch is outside this tree");
    segments.push({ chat: root, messages: conversation(root, anchor.messageId, anchor) });
  }
  if (source?.kind === "chat" && source.mode === "selected-message" && segments[1]) {
    segments[1].messages = segments[1].messages.slice(-1);
    segments.splice(2);
  }
  const history = segments.reverse().flatMap(segment => segment.messages.map(item => ({ ...item, chatId: segment.chat.id })));
  return { root, history, branched: segments.length > 1 };
}
