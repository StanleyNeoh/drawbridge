import type { z } from "zod";
import { parseForestRelativePath } from "../../shared/forest-contracts";
import { editInline } from "../../shared/tool-contracts/edit-inline";
import { prepareConversationMarkdownEdit } from "../writing/edits";
import { ValidatedConversationTool, type ConversationToolContext, type ConversationToolSource } from "./conversation-tool";

type Call = z.output<typeof editInline.schema>;

export class EditInlineTool extends ValidatedConversationTool<typeof editInline.schema> {
  constructor() { super(editInline); }

  override isAvailable(source: ConversationToolSource) {
    return source.parentMarkdown !== undefined;
  }

  protected async run(call: Call, { parentMarkdown, reference, readResource }: ConversationToolContext) {
    if (!parentMarkdown) throw new Error("The Parent Markdown Document is unavailable.");
    const extractions = call.changes.filter(change => "kind" in change);
    if (!extractions.length) {
      return { kind: "markdown-edit" as const, edit: prepareConversationMarkdownEdit(parentMarkdown, call) };
    }
    if (extractions.length > 1) throw new Error("Only one Markdown section can be extracted per request.");
    if (reference?.parent.kind !== "markdown") throw new Error("The Parent Markdown Document is unavailable.");
    const { resource } = await readResource(reference.parent.id);
    if (resource.revision !== parentMarkdown.revision) throw new Error("The Parent Markdown Document changed.");
    const [extraction] = extractions;
    return {
      kind: "markdown-edit" as const,
      edit: prepareConversationMarkdownEdit(parentMarkdown, call, resource.relativePath),
      extraction: { path: parseForestRelativePath(extraction.path), content: extraction.before, source: resource },
    };
  }
}
