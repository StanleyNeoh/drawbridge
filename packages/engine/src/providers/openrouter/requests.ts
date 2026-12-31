import type { ChatProviderRequest } from "../../shared/provider-contracts";
import type { ChatTransport } from "../chat/exchange";
import { answerTextChatCompletions } from "../chat/text-completions";

export function answerOpenRouter(request: ChatProviderRequest, signal: AbortSignal,
  options: Omit<ChatTransport, "provider" | "baseUrl">) {
  return answerTextChatCompletions(request, signal, { ...options, provider: "openrouter", baseUrl: "https://openrouter.ai/api/v1/",
    bodyFields: { provider: { require_parameters: true } }, rejectEmbeddedErrors: true,
    httpFailure(status, body) {
      if (status === 408) return "timeout";
      if (status !== 403) return;
      try {
        const metadata = JSON.parse(body)?.error?.metadata;
        if (typeof metadata?.flagged_input === "string") return "content-filter";
      } catch { /* Permission failures may not contain JSON. */ }
      return "unavailable";
    },
  });
}
