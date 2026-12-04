import type { ChatAttemptV1, ChatRequestSnapshot } from "./forest-contracts";
import type { DeepSeekUsage } from "./deepseek-usage";

export interface ModelCallConversation {
  id: string;
  label: string;
}

export interface ModelCallSummary {
  id: string;
  startedAt: number;
  feature: string;
  conversation?: ModelCallConversation;
  provider?: ChatRequestSnapshot["provider"];
  endpoint?: string;
  hasResponse: boolean;
  status?: "running" | "completed" | "failed" | "canceled" | "interrupted";
  source?: "provider" | "mock" | "legacy";
  scope?: "forest" | "app";
  model?: string;
  initiator?: string;
  finishedAt?: number;
  transport?: "websocket";
}

export type TrafficBody =
  | { kind: "json"; data: unknown }
  | { kind: "text"; text: string }
  | { kind: "binary"; filename?: string; mediaType: string; bytes: number; base64: string }
  | { kind: "form"; parts: { name: string; value: string | Extract<TrafficBody, { kind: "binary" }> }[] };

export type WebSocketFrame = Extract<TrafficBody, { kind: "json" | "text" }> | { kind: "binary"; offset: number; bytes: number };

export interface ModelCall extends ModelCallSummary {
  snapshot?: ChatRequestSnapshot;
  savedText?: string;
  providerRequestId?: string;
  usage?: DeepSeekUsage;
  request?: { method: string; url: string; headers: Record<string, string>; body?: TrafficBody };
  response?: { status?: number; headers: Record<string, string>; body?: TrafficBody; partial?: boolean;
    frames?: WebSocketFrame[]; close?: { code: number; reason: string } };
  error?: string;
}

export function savedConversationCalls(attempt: ChatAttemptV1, conversation: ModelCallConversation): ModelCall[] {
  const startedAt = Date.parse(attempt.startedAt);
  const base = { startedAt, conversation, scope: "forest", source: "legacy", initiator: conversation.label } as const;
  const entries = (attempt.requests ?? []).map((snapshot, index): ModelCall => {
    const purpose = snapshot.purpose;
    const feature = purpose === "web-tool" || purpose === "hosted-answer" ? "Web research"
      : purpose === "citation-resolution" || purpose === "local-citations" || purpose === "citation-clarification" ? "Citation resolution"
      : "Conversation reply";
    const status = attempt.status === "queued" ? "running" : attempt.status;
    return { ...base, id: snapshot.callId ?? `${attempt.id}:${index}`, startedAt: snapshot.calledAt ?? startedAt,
      feature, provider: snapshot.provider, endpoint: snapshot.endpoint, hasResponse: snapshot.response !== undefined, status,
      model: typeof snapshot.body.model === "string" ? snapshot.body.model : undefined,
      source: snapshot.provider === "mock" ? "mock" : "legacy", snapshot };
  });
  if (!entries.length && attempt.status === "completed") entries.push({
    ...base, id: `${attempt.id}:reply`, feature: "Conversation reply", status: "completed", savedText: attempt.answer.text, hasResponse: true,
  });
  return entries;
}
