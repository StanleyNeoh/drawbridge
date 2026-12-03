import type { ChatProviderRequest } from "../../shared/provider-contracts";

export function continuationRequest(prefix: string): ChatProviderRequest {
  return { evidence: [], messages: [{ role: "user", text:
      "Continue this Markdown passage with one short phrase. Return only the continuation.\n" + prefix }] };
}
