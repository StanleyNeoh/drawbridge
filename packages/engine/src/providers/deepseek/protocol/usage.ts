import type { ModelCallUsage } from "../../../shared/model-calls";
import { tokenCount, wireObject } from "../../response-metadata";

export function deepSeekUsage(response: unknown): ModelCallUsage | undefined {
  const envelope = wireObject(response);
  const body = wireObject(envelope?.response) ?? envelope;
  const usage = wireObject(body?.usage);
  if (!usage || body?.type === "message" || "cache_read_input_tokens" in usage) return;
  const input = wireObject(usage.input_tokens_details ?? usage.prompt_tokens_details);
  const output = wireObject(usage.output_tokens_details ?? usage.completion_tokens_details);
  const tools = wireObject(usage.server_tool_use);
  const inputTokens = tokenCount(usage.input_tokens ?? usage.prompt_tokens);
  const cacheHitTokens = tokenCount(usage.prompt_cache_hit_tokens) ?? tokenCount(input?.cached_tokens);
  const cacheMissTokens = tokenCount(usage.prompt_cache_miss_tokens)
    ?? (inputTokens !== undefined && cacheHitTokens !== undefined && inputTokens >= cacheHitTokens
      ? inputTokens - cacheHitTokens : undefined);
  const result = {
    inputTokens, cacheHitTokens, cacheMissTokens,
    outputTokens: tokenCount(usage.output_tokens ?? usage.completion_tokens),
    totalTokens: tokenCount(usage.total_tokens),
    reasoningTokens: tokenCount(output?.reasoning_tokens),
    safetyTokens: tokenCount(output?.safety_tokens),
    webSearches: tokenCount(tools?.tool_search),
    fetchedPages: tokenCount(tools?.tool_fetch),
    imageSearches: tokenCount(tools?.tool_image_search),
  };
  return Object.values(result).some(value => value !== undefined) ? result : undefined;
}
