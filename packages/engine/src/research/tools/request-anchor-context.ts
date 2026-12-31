import type { z } from "zod";
import { requestAnchorContext } from "../../shared/tool-contracts/request-anchor-context";
import { ValidatedConversationTool, type ConversationToolSource } from "./conversation-tool";

type Call = z.output<typeof requestAnchorContext.schema>;

export class RequestAnchorContextTool extends ValidatedConversationTool<typeof requestAnchorContext.schema> {
  constructor() { super(requestAnchorContext); }

  override isAvailable(source: ConversationToolSource) { return source.pdfContext === true; }

  protected run({ range }: Call) {
    return { kind: "request-anchor-context" as const, range };
  }
}
