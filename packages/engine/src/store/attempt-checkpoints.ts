import { parseUuid, type ChatRecordV1, type QuestionReceipt } from "../shared/forest-contracts";
import { backupPathFor, ForestFiles, missing } from "./files";
import { chatDirectory } from "./layout";

type Conversation = Pick<ChatRecordV1, "id" | "turns">;
type ReadConversation = (id: string) => Promise<Conversation>;

function checkpointPath({ chatId, questionId, attemptId }: QuestionReceipt) {
  return [chatDirectory + "/" + parseUuid(chatId), parseUuid(questionId), parseUuid(attemptId), "partial"].join(".");
}

function ownsCheckpoint(chat: Conversation, receipt: QuestionReceipt) {
  return chat.id === receipt.chatId && chat.turns.some(turn => turn.question.id === receipt.questionId &&
    turn.attempt.id === receipt.attemptId && turn.attempt.status === "running");
}

export class AttemptCheckpoints {
  // Jobs reuse their receipt. Revalidate against the transcript whenever another write replaces it.
  private readonly verified = new WeakMap<QuestionReceipt, string>();

  constructor(private readonly files: ForestFiles, private readonly readTranscript: ReadConversation) {}

  async write(receipt: QuestionReceipt, text: string) {
    const path = checkpointPath(receipt);
    const stat = await this.files.statIfPresent(chatDirectory + "/" + receipt.chatId + ".json");
    if (!stat) return;
    const stamp = [path, stat.dev, stat.ino, stat.size, stat.ctimeNs, stat.mtimeNs].join(":");
    if (this.verified.get(receipt) !== stamp) {
      if (!ownsCheckpoint(await this.readTranscript(receipt.chatId), receipt)) return;
      this.verified.set(receipt, stamp);
    }
    await this.files.write(path, JSON.stringify(text));
  }

  async restore(chat: Conversation) {
    for (const turn of chat.turns) {
      if (turn.attempt.status !== "running") continue;
      const path = checkpointPath({ chatId: chat.id, questionId: turn.question.id, attemptId: turn.attempt.id });
      let bytes: Buffer;
      try { bytes = await this.files.read(path); }
      catch (error) { if (missing(error)) continue; throw error; }
      let text: unknown;
      try { text = JSON.parse(bytes.toString("utf8")); }
      catch { /* Preserve malformed JSON just like an unexpected record type. */ }
      if (typeof text === "string") {
        turn.attempt.partialText = text;
      } else {
        const backup = backupPathFor(path, bytes);
        await this.files.preserveBackup(backup, bytes);
        turn.attempt.statusMessage = "The partial answer could not be read. Original checkpoint saved at " + backup;
      }
    }
  }

  async retire(receipt: QuestionReceipt) {
    try { await this.files.remove(checkpointPath(receipt)); }
    catch (error) { if (!missing(error)) throw error; }
  }

  async recover() {
    for (const entry of await this.files.entries(chatDirectory)) {
      const match = /^([\da-f-]{36})\.([\da-f-]{36})\.([\da-f-]{36})\.partial$/.exec(entry.name);
      if (!entry.isFile() || !match) continue;
      let receipt: QuestionReceipt;
      try { receipt = { chatId: parseUuid(match[1]), questionId: parseUuid(match[2]), attemptId: parseUuid(match[3]) }; }
      catch { continue; }
      let chat: Conversation;
      try { chat = await this.readTranscript(receipt.chatId); }
      catch (error) {
        // An unreadable transcript may still need its checkpoint.
        if (missing(error)) await this.retire(receipt);
        continue;
      }
      if (!ownsCheckpoint(chat, receipt)) await this.retire(receipt);
    }
  }
}
