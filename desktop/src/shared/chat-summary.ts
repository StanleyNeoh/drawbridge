import type { ChatAttemptV1, ChatRecordV1, ForestReference, ForestRelativePath, UUID } from "./forest-contracts";

export type ChatLocation =
  | { kind: "standalone"; folder: ForestRelativePath | "" }
  | { kind: "file"; resourceId: UUID }
  | { kind: "branch"; chatId: UUID; messageId?: UUID };

export interface ChatSummary {
  id: UUID;
  treeId: UUID;
  title: string;
  label?: string;
  labelPending?: boolean;
  bookmarked: boolean;
  reference?: ForestReference;
  sourceContext?: ChatRecordV1["sourceContext"];
  location: ChatLocation;
  latestAttempt?: { id: UUID; status: ChatAttemptV1["status"] };
}

export function chatTitle(chat: ChatRecordV1 | ChatSummary) {
  return "title" in chat ? chat.title : chat.label || chat.turns[0]?.question.text || "Conversation";
}

export function summarizeChat(chat: ChatRecordV1): ChatSummary {
  const { reference } = chat;
  const attempt = chat.turns.at(-1)?.attempt;
  let location: ChatLocation;
  if (reference?.parent.kind === "chat") location = { kind: "branch", chatId: reference.parent.id,
    ...(reference.anchor && "messageId" in reference.anchor && { messageId: reference.anchor.messageId }) };
  else if (reference) location = { kind: "file", resourceId: reference.parent.id };
  else location = { kind: "standalone", folder: chat.folder ?? "" };
  return {
    id: chat.id, treeId: chat.treeId, title: chatTitle(chat), ...(chat.label === undefined ? {} : { label: chat.label }),
    ...(chat.labelOrigin === "pending" ? { labelPending: true } : {}),
    bookmarked: !!chat.bookmarked, ...(reference && { reference }), location,
    ...(chat.sourceContext && { sourceContext: chat.sourceContext }),
    ...(attempt ? { latestAttempt: { id: attempt.id, status: attempt.status } } : {}),
  };
}
