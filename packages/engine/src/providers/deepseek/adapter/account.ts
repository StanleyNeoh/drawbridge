import { deepSeekTraffic } from "../protocol/traffic";
import { readDeepSeekAccount } from "../protocol/account";
import type { ProviderTransport, ProviderTrafficRecorder } from "../../traffic";
import type { ProviderCredentials } from "../../credentials";

export function createProviderAccount(settings: ProviderCredentials, transport: ProviderTransport, history: ProviderTrafficRecorder) {
  function accountDetails(root?: string) {
    const { key, signal } = settings.currentCredential();
    return readDeepSeekAccount(transport, key, signal, request =>
      history.request(transport, { root, feature: "Provider account", initiator: "Provider Store", responseMetadata: deepSeekTraffic }, undefined,
        ({ transport }) => request(transport)));
  }
  return accountDetails;
}
