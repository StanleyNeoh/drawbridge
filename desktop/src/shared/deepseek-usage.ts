export interface DeepSeekUsage {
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

function object(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown> : undefined;
}

function count(value: unknown): number | undefined {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : undefined;
}

export function deepSeekUsage(response: unknown): DeepSeekUsage | undefined {
  const envelope = object(response);
  const body = object(envelope?.response) ?? envelope;
  const usage = object(body?.usage);
  if (!usage || body?.type === "message" || "cache_read_input_tokens" in usage) return;
  const input = object(usage.input_tokens_details ?? usage.prompt_tokens_details);
  const output = object(usage.output_tokens_details ?? usage.completion_tokens_details);
  const tools = object(usage.server_tool_use);
  const inputTokens = count(usage.input_tokens ?? usage.prompt_tokens);
  const cacheHitTokens = count(usage.prompt_cache_hit_tokens) ?? count(input?.cached_tokens);
  const cacheMissTokens = count(usage.prompt_cache_miss_tokens)
    ?? (inputTokens !== undefined && cacheHitTokens !== undefined && inputTokens >= cacheHitTokens
      ? inputTokens - cacheHitTokens : undefined);
  const result = {
    inputTokens, cacheHitTokens, cacheMissTokens,
    outputTokens: count(usage.output_tokens ?? usage.completion_tokens),
    totalTokens: count(usage.total_tokens),
    reasoningTokens: count(output?.reasoning_tokens),
    safetyTokens: count(output?.safety_tokens),
    webSearches: count(tools?.tool_search),
    fetchedPages: count(tools?.tool_fetch),
    imageSearches: count(tools?.tool_image_search),
  };
  return Object.values(result).some(value => value !== undefined) ? result : undefined;
}
