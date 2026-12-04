import type { ModelId } from "../shared/model-catalog";
import { markdownWriting } from "../shared/nodes/markdown";
import type { ModelProvider } from "../shared/provider-contracts";
import type { DeepSeekTransport } from "./deepseek";

export async function completeDeepSeek(
  transport: DeepSeekTransport, model: Exclude<ModelId, "mock">, key: string, credential: AbortSignal,
  prefix: string, suffix: string, inspect: NonNullable<Parameters<ModelProvider["answer"]>[2]>,
) {
  const between = suffix.length > 0 || !prefix;
  const endpoint = between ? "beta/completions" : "beta/chat/completions";
  const body = between ? { model, prompt: prefix, ...(suffix ? { suffix } : {}), max_tokens: 80 }
    : { model, max_tokens: 80, thinking: { type: "disabled" }, messages: [
      { role: "user", content: markdownWriting.continuation },
      { role: "assistant", content: prefix, prefix: true },
    ] };
  const redact = (text: string) => text.replaceAll(key, "[redacted]");
  const snapshot = { provider: "deepseek", endpoint, prompt: redact(prefix),
    body: JSON.parse(JSON.stringify(body, (_, value: unknown) => typeof value === "string" ? redact(value) : value)) as Record<string, unknown> } as const;
  const signal = AbortSignal.any([credential, AbortSignal.timeout(30_000)]);
  try {
    await inspect(snapshot);
    const response = await transport("https://api.deepseek.com/" + endpoint, {
      method: "POST", redirect: "error", signal,
      headers: { Authorization: "Bearer " + key, "Content-Type": "application/json" }, body: JSON.stringify(body),
    });
    const raw = await response.text();
    signal.throwIfAborted();
    await inspect({ ...snapshot, response: redact(raw) }, true);
    if (!response.ok) throw new Error("Completion failed");
    const choice = JSON.parse(raw).choices?.[0];
    const text: unknown = between ? choice?.text : choice?.message?.content;
    if (typeof text !== "string" || !text.trim() || !["stop", "length"].includes(choice.finish_reason)) {
      throw new Error("No writing suggestion");
    }
    return text.slice(0, 300);
  } catch {
    throw new Error("Writing suggestion unavailable");
  }
}
