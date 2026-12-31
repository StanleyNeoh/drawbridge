import { cloudOrigin } from "../../../../cloud/src/index";
import type { Provider, ProviderAdapters } from "../../shared/provider";
import type { ProviderCredentials } from "../credentials";
import type { ProviderTrafficRecorder, ProviderTransport } from "../traffic";
import { answerTextChatCompletions } from "../chat/text-completions";
import { chatCompletionsTraffic } from "../chat/traffic";

export class DrawbridgeProvider implements Provider {
  readonly id = "drawbridge";
  readonly capabilities: Pick<ProviderAdapters, "conversation">;

  constructor(settings: ProviderCredentials, transport: ProviderTransport, history: ProviderTrafficRecorder) {
    this.capabilities = { conversation: {
      answer(request, signal, inspect, traffic, partial) {
        const active = AbortSignal.any([signal, settings.signal()]);
        return history.request(transport, { ...traffic, provider: "drawbridge", feature: "Conversation reply",
          responseMetadata: chatCompletionsTraffic }, inspect, ({ transport, inspect }) =>
          answerTextChatCompletions(request, active, {
            provider: "drawbridge", model: "drawbridge-cloud", readKey: () => "",
            baseUrl: cloudOrigin + "/api/", transport, inspect, partial, bodyFields: {},
          }));
      },
    } };
  }
}
