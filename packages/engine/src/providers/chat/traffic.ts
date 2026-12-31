import type { ModelCallUsage } from "../../shared/model-calls";
import { responseHeaders, tokenCount, wireObject } from "../response-metadata";
import type { ResponseMetadataReader } from "../traffic";

export function requestId(body: unknown) {
  if (!body || typeof body !== "object") return;
  const fields = body as Record<string, unknown>;
  for (const name of ["request_id", "requestId"]) {
    const id = fields[name];
    if (typeof id === "string" && id) return id;
  }
  if (fields.object === "file" || fields.type === "file" || fields.type === "file_deleted") return;
  if (typeof fields.id === "string" && fields.id) return fields.id;
}

function chatCompletionsUsage(body: unknown): ModelCallUsage | undefined {
  const usage = wireObject(wireObject(body)?.usage);
  if (!usage) return;
  const inputTokens = tokenCount(usage.prompt_tokens);
  const cacheHitTokens = tokenCount(wireObject(usage.prompt_tokens_details)?.cached_tokens);
  const result = {
    inputTokens,
    outputTokens: tokenCount(usage.completion_tokens),
    totalTokens: tokenCount(usage.total_tokens),
    cacheHitTokens,
    cacheMissTokens: inputTokens !== undefined && cacheHitTokens !== undefined && inputTokens >= cacheHitTokens
      ? inputTokens - cacheHitTokens : undefined,
    reasoningTokens: tokenCount(wireObject(usage.completion_tokens_details)?.reasoning_tokens),
  };
  return Object.values(result).some(value => value !== undefined) ? result : undefined;
}

export const chatCompletionsTraffic: ResponseMetadataReader = {
  headers: responseHeaders,
  json: body => ({ requestId: requestId(body), usage: chatCompletionsUsage(body) }),
  event({ data, json }) {
    return { ...chatCompletionsTraffic.json(json), terminal: data === "[DONE]" };
  },
};
