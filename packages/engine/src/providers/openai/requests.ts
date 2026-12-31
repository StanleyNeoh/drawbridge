import type { ChatProviderRequest } from "../../shared/provider-contracts";
import type { ChatTransport } from "../chat/exchange";
import { answerTextChatCompletions } from "../chat/text-completions";

export function answerOpenAI(request: ChatProviderRequest, signal: AbortSignal,
  options: Omit<ChatTransport, "provider" | "baseUrl">) {
  return answerTextChatCompletions(request, signal, { ...options, provider: "openai", baseUrl: "https://api.openai.com/v1/",
    bodyFields: { store: false },
  });
}
