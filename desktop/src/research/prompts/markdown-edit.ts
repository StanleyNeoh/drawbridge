import type { ChatProviderRequest, MarkdownProviderRequest } from "../../shared/provider-contracts";

export function markdownEditRequest(request: MarkdownProviderRequest): ChatProviderRequest {
  return {
    evidence: [{ kind: "text", id: "document", text: request.document.text }],
    messages: [...request.messages, { role: "user", text:
      "Selected passage: " + request.selection.quote +
      "\nRespond to the edit request above anywhere in the document. Return only a JSON array of disjoint edits. Each has before (unique exact existing text) and replacement (new text)." }],
  };
}
