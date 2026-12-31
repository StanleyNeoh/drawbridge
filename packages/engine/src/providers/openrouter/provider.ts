import type { Provider, ProviderAdapters } from "../../shared/provider";
import type { ProviderCredentials } from "../credentials";
import type { ProviderTrafficRecorder, ProviderTransport } from "../traffic";
import type { ModelProvider } from "../../shared/provider-contracts";
import { answerOpenRouter } from "./requests";
import { chatCompletionsTraffic } from "../chat/traffic";

export class OpenRouterProvider implements Provider {
  readonly id = "openrouter";
  readonly capabilities: Pick<ProviderAdapters, "conversation">;

  constructor(settings: ProviderCredentials, transport: ProviderTransport, history: ProviderTrafficRecorder) {
    const conversation: ModelProvider = {
      answer: (request, signal, inspect, traffic, partial,
        { revision, model } = { revision: settings.revision(), model: settings.status().model }) => {
        const active = AbortSignal.any([signal, settings.signal()]);
        return history.request(transport, { ...traffic, provider: "openrouter", feature: "Conversation reply",
          responseMetadata: chatCompletionsTraffic }, inspect,
          ({ transport, inspect }) => answerOpenRouter(request, active, {
            model, readKey: () => settings.credential(revision).key, transport, inspect, partial,
          }));
      },
    };
    this.capabilities = { conversation };
  }
}
