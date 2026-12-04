import type { ChatProviderRequest, MarkdownProviderRequest } from "../../shared/provider-contracts";
import { markdownWriting } from "../../shared/nodes/markdown";
import { toolDocumentation } from "../../shared/tools";
import { proposeMarkdownEdits } from "../../shared/tools/propose-markdown-edits";

export function markdownEditRequest(request: MarkdownProviderRequest): ChatProviderRequest {
  const { instructions, schema } = toolDocumentation(proposeMarkdownEdits.name);
  const { document, selection } = request;
  const location = document.relativePath ? "\nSource path in the forest: " + document.relativePath : "";
  const range = "from" in selection ? "\nSelection range: " + JSON.stringify({ from: selection.from, to: selection.to }) : "";
  return {
    instructions: [markdownWriting.edit, instructions, JSON.stringify(schema)].join("\n\n"),
    evidence: [{ kind: "text", id: "document", text: document.text }],
    messages: [...request.messages, { role: "user", text:
      "Selected passage: " + selection.quote + range + location }],
  };
}
