import { expect, test } from "bun:test";
import { deepSeekUsage } from "./deepseek-usage";

test("normalizes Chat Completions usage and preserves zero token counts", () => {
  expect(deepSeekUsage({ usage: {
    prompt_tokens: 200, completion_tokens: 53, total_tokens: 253,
    prompt_cache_hit_tokens: 192, prompt_cache_miss_tokens: 8,
    prompt_tokens_details: { cached_tokens: 192 },
    completion_tokens_details: { reasoning_tokens: 0, safety_tokens: 3 },
    server_tool_use: { tool_search: 2, tool_fetch: 4 },
  } })).toMatchObject({
    inputTokens: 200, outputTokens: 53, totalTokens: 253,
    cacheHitTokens: 192, cacheMissTokens: 8, reasoningTokens: 0, safetyTokens: 3, webSearches: 2, fetchedPages: 4,
  });
});

test("normalizes a Responses final event and derives its cache miss count", () => {
  const response = { usage: { input_tokens: 384, input_tokens_details: { cached_tokens: 256 },
    output_tokens: 30, output_tokens_details: { reasoning_tokens: 19 }, total_tokens: 414 } };
  const usage = { inputTokens: 384, cacheHitTokens: 256, cacheMissTokens: 128,
    outputTokens: 30, reasoningTokens: 19, totalTokens: 414 };
  expect(deepSeekUsage(response)).toMatchObject(usage);
  expect(deepSeekUsage({ type: "response.completed", response })).toMatchObject(usage);
});

test("omits missing and invalid counts and ignores protocols with a different input billing model", () => {
  expect(deepSeekUsage({ type: "response.created", response: { usage: null } })).toBeUndefined();
  expect(deepSeekUsage({ usage: { prompt_tokens: -2, completion_tokens: "4", total_tokens: 1.5 } })).toBeUndefined();
  expect(deepSeekUsage({ usage: { input_tokens: 2, cache_read_input_tokens: 20 } })).toBeUndefined();
  const incomplete = deepSeekUsage({ usage: { input_tokens: 2, output_tokens: 0 } });
  expect(incomplete).toMatchObject({ inputTokens: 2, outputTokens: 0 });
  expect(incomplete?.cacheMissTokens).toBeUndefined();
});
