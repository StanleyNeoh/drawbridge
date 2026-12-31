import type { z } from "zod";
import { createMarkdownFile } from "../../shared/tool-contracts/create-markdown-file";
import { ValidatedConversationTool } from "./conversation-tool";

type Call = z.output<typeof createMarkdownFile.schema>;

export class CreateMarkdownFileTool extends ValidatedConversationTool<typeof createMarkdownFile.schema> {
  constructor() { super(createMarkdownFile); }

  protected run({ title, markdown }: Call) {
    return { kind: "markdown-file" as const, title: title.trim(), content: markdown };
  }
}
