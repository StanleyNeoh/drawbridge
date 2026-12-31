import { deepSeekTraffic } from "../protocol/traffic";
import { deepSeekFiles } from "../protocol/files";
import type { DeepSeekTransport } from "../protocol/requests";
import type { ModelFileIdentity } from "../../../shared/model-files";
import { UnavailableModelFile, type AttachmentRequest } from "../../../shared/provider";
import type { ConversationSelection } from "../../../shared/provider-contracts";
import { resolveConversationFiles } from "../../conversation-files";
import type { ProviderTrafficRecorder, TrafficOrigin } from "../../traffic";
import type { ProviderCredentials } from "../../credentials";

export function createProviderFiles(settings: ProviderCredentials, transport: DeepSeekTransport, history: ProviderTrafficRecorder) {
  const { credential } = settings;
  function fileRequest<T>(origin: TrafficOrigin, run: (files: ReturnType<typeof deepSeekFiles>) => Promise<T>) {
    return history.request(transport, { ...origin, responseMetadata: deepSeekTraffic }, undefined, ({ transport }) => run(deepSeekFiles(transport, credential)));
  }
  const storeOrigin = (root?: string): TrafficOrigin => ({ root, feature: "Provider Store", initiator: "Provider Store" });
  const files = {
    list: (revision: unknown, query?: unknown, root?: string) => fileRequest(storeOrigin(root), files => files.list(revision, query)),
    read: (revision: unknown, id: unknown, root?: string) => fileRequest(storeOrigin(root), files => files.read(revision, id)),
    upload: (revision: unknown, options: unknown, chooseFile: () => Promise<string | undefined>, root?: string) =>
      fileRequest(storeOrigin(root), files => files.upload(revision, options, chooseFile)),
    remove: (revision: unknown, id: unknown, root?: string) => fileRequest(storeOrigin(root), files => files.remove(revision, id)),
    listForAttachment: (revision: unknown, query: unknown, root: string) =>
      fileRequest({ root, feature: "Conversation attachment", initiator: "Conversation file picker" }, files => files.list(revision, query)),
  };
  async function resolve(references: readonly ModelFileIdentity[], request: AttachmentRequest = {}, selection?: ConversationSelection) {
    if (!references.length) return [];
    const supportsFiles = () => (selection?.model ?? settings.status().model) === "deepseek-flash";
    if (!supportsFiles()) {
      throw new UnavailableModelFile("Provider files require DeepSeek Flash.", references[0]);
    }
    const { root, conversation, markdownId, signal, nextAttemptCall } = request;
    const revision = selection?.revision ?? settings.revision();
    const files = await resolveConversationFiles("deepseek", references,
      id => history.request(transport, { root, feature: "Conversation attachment", conversation, markdownId, nextAttemptCall, responseMetadata: deepSeekTraffic }, undefined,
        ({ transport }) => deepSeekFiles(transport, revision => {
          const current = credential(revision);
          return signal ? { ...current, signal: AbortSignal.any([current.signal, signal]) } : current;
        }).read(revision, id)), request);
    if (revision !== settings.revision()) {
      throw new UnavailableModelFile("The DeepSeek account changed. Retry with the account that owns this file.", references[0]);
    }
    if (!supportsFiles()) {
      throw new UnavailableModelFile("Provider files require DeepSeek Flash.", references[0]);
    }
    return files;
  }

  return { files, resolve };
}
