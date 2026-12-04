import type { ChatAttemptV1, ChatRecordV1, ForestRelativePath, TreeRecordV1, UUID } from "./forest-contracts";

export type ChatLocation =
  | { kind: "standalone"; folder: ForestRelativePath | "" }
  | { kind: "file"; resourceId: UUID }
  | { kind: "branch"; chatId: UUID; messageId: UUID };

export interface ChatSummary {
  id: UUID;
  treeId: UUID;
  title: string;
  label?: string;
  labelPending?: boolean;
  bookmarked: boolean;
  parent: ChatRecordV1["parent"];
  location: ChatLocation;
  latestAttempt?: { id: UUID; status: ChatAttemptV1["status"] };
}

export function chatTitle(chat: ChatRecordV1 | ChatSummary) {
  return "title" in chat ? chat.title : chat.label || chat.turns[0]?.question.text || "Conversation";
}

export function summarizeChat(chat: ChatRecordV1, root?: TreeRecordV1["root"]): ChatSummary {
  const parent = chat.parent;
  const attempt = chat.turns.at(-1)?.attempt;
  let location: ChatLocation;
  if (parent?.kind === "branch") location = { kind: "branch", chatId: parent.anchor.chatId, messageId: parent.anchor.messageId };
  else if (parent?.kind === "source") location = { kind: "file", resourceId: parent.anchor.source.resourceId };
  else if (root && root.kind !== "chat") location = { kind: "file", resourceId: root.resourceId };
  else location = { kind: "standalone", folder: chat.folder ?? "" };
  return {
    id: chat.id, treeId: chat.treeId, title: chatTitle(chat), ...(chat.label === undefined ? {} : { label: chat.label }),
    ...(chat.labelOrigin === "pending" ? { labelPending: true } : {}),
    bookmarked: !!chat.bookmarked, parent, location, ...(attempt ? { latestAttempt: { id: attempt.id, status: attempt.status } } : {}),
  };
}
