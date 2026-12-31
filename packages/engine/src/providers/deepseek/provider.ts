import type { Provider, ProviderAdapters } from "../../shared/provider";
import type { ProviderCredentials } from "../credentials";
import type { ProviderTrafficRecorder } from "../traffic";
import { createProviderFiles } from "./adapter/files";
import { createProviderMedia } from "./adapter/media";
import { createProviderAccount } from "./adapter/account";
import { createModelRequests } from "./adapter/model-requests";
import { createProviderWebResearch } from "./adapter/web-research";
import type { DeepSeekTransport } from "./protocol/requests";
import type { SpeechSocketConnect } from "./protocol/media";

export class DeepSeekProvider implements Provider {
  readonly id = "deepseek";
  private readonly adapters: Omit<ProviderAdapters, "attachments">;
  private readonly attachments: ProviderAdapters["attachments"];

  constructor(private readonly settings: ProviderCredentials, transport: DeepSeekTransport,
    history: ProviderTrafficRecorder, connectSpeech?: SpeechSocketConnect) {
    const { files: { listForAttachment, ...files }, resolve } = createProviderFiles(settings, transport, history);
    const requests = createModelRequests(settings, transport, history, resolve);
    this.attachments = { listForAttachment, resolve };
    this.adapters = {
      conversation: requests.provider,
      writing: { propose: requests.propose, complete: requests.complete },
      files,
      account: { details: createProviderAccount(settings, transport, history) },
      media: { run: createProviderMedia(settings, transport, history, connectSpeech) },
      "web-research": createProviderWebResearch(settings, transport, history),
    };
  }

  get capabilities(): Partial<ProviderAdapters> {
    return this.settings.status().model === "deepseek-flash"
      ? { ...this.adapters, attachments: this.attachments } : this.adapters;
  }
}
