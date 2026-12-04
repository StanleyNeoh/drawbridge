import type { ChatProviderRequest } from "../../shared/provider-contracts";
import { markdownWriting } from "../../shared/nodes/markdown";

export function continuationRequest(prefix: string): ChatProviderRequest {
  return { evidence: [], messages: [{ role: "user", text:
      markdownWriting.continuation + "\n" + prefix }] };
}
