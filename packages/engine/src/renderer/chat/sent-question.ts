import type { QuestionReceipt } from "../../shared/forest-contracts";

/** An admitted Attempt. Retrying open only reads the existing Conversation. */
export interface SentQuestion extends QuestionReceipt {
  open(): Promise<void>;
}
