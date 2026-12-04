import { z } from "zod";
import type { DeepSeekAccountDetails } from "../shared/model-account";
import type { DeepSeekTransport } from "./deepseek";

const amount = z.string().regex(/^-?\d+(?:\.\d+)?$/);
const balanceSchema = z.object({
  is_available: z.boolean(),
  balance_infos: z.array(z.object({
    currency: z.string().regex(/^[A-Z]{3}$/),
    total_balance: amount,
    granted_balance: amount,
    topped_up_balance: amount,
  })),
});
const modelsSchema = z.object({
  object: z.literal("list"),
  data: z.array(z.object({
    id: z.string().min(1),
    object: z.literal("model"),
    name: z.string().optional(),
    context_window: z.number().int().positive().optional(),
    max_output_tokens: z.number().int().positive().optional(),
    input_modalities: z.array(z.string()).optional(),
  })),
});

export async function readDeepSeekAccount(transport: DeepSeekTransport, key: string, credential: AbortSignal): Promise<DeepSeekAccountDetails> {
  const signal = AbortSignal.any([credential, AbortSignal.timeout(15_000)]);
  async function get(endpoint: "models" | "user/balance") {
    try {
      const response = await transport("https://api.deepseek.com/" + endpoint, {
        method: "GET", redirect: "error", headers: { Authorization: "Bearer " + key }, signal,
      });
      if (!response.ok) throw new Error("Request failed");
      const result: unknown = await response.json();
      signal.throwIfAborted();
      return result;
    } catch {
      if (credential.aborted) throw new Error("The DeepSeek credential changed. Refresh and try again.");
      throw new Error("Could not read DeepSeek account details.");
    }
  }
  const [balance, models] = await Promise.all([get("user/balance"), get("models")]);
  const available = balanceSchema.safeParse(balance);
  const catalog = modelsSchema.safeParse(models);
  if (!available.success || !catalog.success) throw new Error("DeepSeek returned invalid account details.");
  return {
    available: available.data.is_available,
    balances: available.data.balance_infos.map(row => ({
      currency: row.currency, total: row.total_balance, granted: row.granted_balance, toppedUp: row.topped_up_balance,
    })),
    models: catalog.data.data.map(model => ({
      id: model.id, label: model.name || model.id, contextWindow: model.context_window,
      maxOutputTokens: model.max_output_tokens, inputs: model.input_modalities,
    })),
  };
}
