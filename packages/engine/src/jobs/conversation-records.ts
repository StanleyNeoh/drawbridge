import { createHash, randomUUID } from "node:crypto";
import { parseDocumentRevision, parseUuid, type ChatAttemptV1, type ChatMessage, type ChatRecordV1 } from "../shared/forest-contracts";

export type Turn = ChatRecordV1["turns"][number];
export const uuid = () => parseUuid(randomUUID());
export const now = () => new Date().toISOString();
export function message(text: string, preserveText = false): ChatMessage {
  if (!preserveText) text = text.replace(/\r\n?/g, "\n");
  return { id: uuid(), text, revision: parseDocumentRevision("sha256:" + createHash("sha256").update(text).digest("hex")), createdAt: now() };
}

export function currentChat(chat: ChatRecordV1 | null): ChatRecordV1 {
  if (!chat) throw new Error("Chat is unavailable");
  return chat;
}

export function inProgress(attempt: ChatAttemptV1) {
  return attempt.status === "queued" || attempt.status === "running";
}

export const cleanTitle = (title: string | undefined) => title?.trim().replace(/\s+/g, " ").slice(0, 80).trimEnd();
