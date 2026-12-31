import type { Provider, ProviderAdapters } from "../../shared/provider";
import type { ProviderCredentials } from "../credentials";
import type { ProviderTrafficRecorder, ProviderTransport } from "../traffic";
import type { ModelProvider } from "../../shared/provider-contracts";
import { answerAnthropic } from "./requests";
import { anthropicTraffic } from "./traffic";

export class AnthropicProvider implements Provider {
  readonly id = "anthropic";
  readonly capabilities: Pick<ProviderAdapters, "conversation">;

  constructor(settings: ProviderCredentials, transport: ProviderTransport, history: ProviderTrafficRecorder) {
    const conversation: ModelProvider = {
      answer: (request, signal, inspect, traffic, partial,
        { revision, model } = { revision: settings.revision(), model: settings.status().model }) => {
        const active = AbortSignal.any([signal, settings.signal()]);
        return history.request(transport, { ...traffic, provider: "anthropic", feature: "Conversation reply", responseMetadata: anthropicTraffic }, inspect,
          ({ transport, inspect }) => answerAnthropic(request, active, {
            model, readKey: () => settings.credential(revision).key, transport, inspect, partial,
          }));
      },
    };
    this.capabilities = { conversation };
  }
}
