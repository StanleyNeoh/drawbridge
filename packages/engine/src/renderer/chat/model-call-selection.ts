import type { ChatAttemptV1 } from "../../shared/forest-contracts";
import { savedConversationCalls, type ModelCall, type ModelCallConversation, type ModelCallSummary } from "../../shared/model-calls";

export const diagnosticsCleared = "drawbridge-conversation-diagnostics-cleared";

export type Payload = "Request" | "Response";
export type SavedCallSelection = { kind: "saved"; call: ModelCall; entries: ModelCall[]; payload: Payload; attemptId: string; pending: boolean };
export type ConversationTraffic = { kind: "conversation"; conversation: ModelCallConversation; openedAt: number };
export type MarkdownTraffic = { kind: "markdown"; id: string; label: string; includesConversation(id: string): boolean };
export type TrafficSelection = ConversationTraffic | MarkdownTraffic;
export type ModelCallSelection = SavedCallSelection | TrafficSelection;

export function matchesTraffic(call: ModelCallSummary, selection?: TrafficSelection) {
  if (!selection) return true;
  if (selection.kind === "conversation") {
    return call.conversation?.id === selection.conversation.id && call.startedAt >= selection.openedAt;
  }
  return call.scope === "forest" && (call.markdownId === selection.id ||
    (!!call.conversation && selection.includesConversation(call.conversation.id)));
}

export function savedCallSelection(attempt: ChatAttemptV1, conversation: ModelCallConversation, payload: Payload): SavedCallSelection | undefined {
  const entries = savedConversationCalls(attempt, conversation);
  const eligible = payload === "Response" ? entries.filter(call => call.hasResponse) : entries;
  const call = eligible.findLast(call => call.feature === "Web research") ?? eligible.at(-1);
  if (call) return { kind: "saved", call, entries, payload, attemptId: attempt.id, pending: attempt.status === "queued" || attempt.status === "running" };
}
