import type { ChatAttemptV1, ChatRecordV1, ChatRequestSnapshot } from "./forest-contracts";

// Keep the destination available to the consent check even after the payloads are gone.
// This runs on the writable record or a private copy of a cached transcript.
export function removeConversationDiagnostics(chat: ChatRecordV1) {
  let changed = false;
  for (const turn of chat.turns) {
    for (const attempt of [turn.attempt, ...turn.previousAttempts ?? []]) {
      if (!attempt.requests) continue;
      const provider = attempt.requests.at(-1)?.provider;
      if (provider) attempt.provider = provider;
      delete attempt.requests;
      changed = true;
    }
  }
  return changed;
}

export interface ModelCallConversation {
  id: string;
  label: string;
}

export interface ModelCallAttempt {
  id: string;
  ordinal: number;
}

export type NextAttemptCall = () => ModelCallAttempt;

export interface TrafficContext {
  root?: string;
  markdownId?: string;
  conversation?: ModelCallConversation;
  nextAttemptCall?: NextAttemptCall;
}

export interface AttemptTrafficContext extends TrafficContext {
  conversation: ModelCallConversation;
  nextAttemptCall: NextAttemptCall;
}

export interface ModelCallSummary {
  id: string;
  startedAt: number;
  feature: string;
  markdownId?: string;
  conversation?: ModelCallConversation;
  attempt?: ModelCallAttempt;
  provider?: ChatRequestSnapshot["provider"];
  endpoint?: string;
  hasResponse: boolean;
  status?: "running" | "completed" | "failed" | "canceled" | "interrupted";
  source?: "provider" | "mock" | "legacy";
  provenance?: "captured" | "saved";
  scope?: "forest" | "app";
  model?: string;
  initiator?: string;
  finishedAt?: number;
  transport?: "websocket";
}

export type TrafficBody =
  | { kind: "json"; data: unknown }
  | { kind: "text"; text: string }
  | { kind: "binary"; filename?: string; mediaType: string; bytes: number; base64?: string }
  | { kind: "form"; parts: { name: string; value: string | Extract<TrafficBody, { kind: "binary" }> }[] };

export type WebSocketFrame = Extract<TrafficBody, { kind: "json" | "text" }> | { kind: "binary"; offset: number; bytes: number };

export interface ModelCallUsage {
  inputTokens?: number;
  outputTokens?: number;
  totalTokens?: number;
  cacheHitTokens?: number;
  cacheMissTokens?: number;
  reasoningTokens?: number;
  safetyTokens?: number;
  webSearches?: number;
  fetchedPages?: number;
  imageSearches?: number;
}

export interface ModelCall extends ModelCallSummary {
  snapshot?: ChatRequestSnapshot;
  savedText?: string;
  providerRequestId?: string;
  usage?: ModelCallUsage;
  request?: { method: string; url: string; headers: Record<string, string>; body?: TrafficBody; partial?: boolean };
  response?: { status?: number; headers: Record<string, string>; body?: TrafficBody; partial?: boolean;
    frames?: WebSocketFrame[]; close?: { code: number; reason: string } };
  error?: string;
}

export function modelCallProvenance(call: ModelCallSummary): ModelCallSummary["provenance"] {
  if (call.provenance) return call.provenance;
  if (call.source === "legacy") return "saved";
  if (call.source !== "mock" || call.attempt || call.finishedAt !== undefined || "request" in call || "response" in call) {
    return "captured";
  }
  // Older Local mock imports shared their source with captures. Only their full
  // records can confirm a saved payload when Attempt and completion metadata are absent.
  if (("snapshot" in call && call.snapshot !== undefined) || ("savedText" in call && call.savedText !== undefined)) return "saved";
}

// Old Forests used the visible answer as the only saved copy. A retained
// destination after an explicit purge must not recreate that inspector entry.
export function hasLegacyReply(attempt: ChatAttemptV1) {
  return attempt.status === "completed" && !attempt.provider && !attempt.requests?.length;
}

export function savedConversationCalls(attempt: ChatAttemptV1, conversation: ModelCallConversation): ModelCall[] {
  const startedAt = Date.parse(attempt.startedAt);
  const base = { startedAt, conversation, scope: "forest", source: "legacy", provenance: "saved", initiator: conversation.label } as const;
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
  if (attempt.status === "completed" && hasLegacyReply(attempt)) entries.push({
    ...base, id: `${attempt.id}:reply`, feature: "Conversation reply", status: "completed", savedText: attempt.answer.text, hasResponse: true,
  });
  return entries;
}
