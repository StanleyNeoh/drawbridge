import { deepSeekTraffic } from "../protocol/traffic";
import { deepSeekWebResearch } from "../protocol/web-research";
import type { DeepSeekTransport } from "../protocol/requests";
import type { ProviderTrafficRecorder } from "../../traffic";
import type { ProviderCredentials } from "../../credentials";

export function createProviderWebResearch(settings: ProviderCredentials, transport: DeepSeekTransport, history: ProviderTrafficRecorder) {
  const { credential } = settings;
  function webResearch(root?: string): ReturnType<typeof deepSeekWebResearch> {
    const origin = { root, feature: "Web research", responseMetadata: deepSeekTraffic };
    return {
      search: (...args) => history.request(transport, origin, undefined, ({ transport }) =>
        deepSeekWebResearch(transport, credential).search(...args)),
      fetch: (...args) => history.request(transport, origin, undefined, ({ transport }) =>
        deepSeekWebResearch(transport, credential).fetch(...args)),
    };
  }
  return webResearch;
}
