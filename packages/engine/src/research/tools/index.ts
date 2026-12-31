import type { NodeKind, ToolPreferences } from "../../nodes/types";
import { toolPreference, type ConversationToolName, type ResearchToolCall } from "../../shared/tool-contracts";
import type { ConversationTool, ConversationToolContext, ConversationToolSource } from "./conversation-tool";
import { CreateMarkdownFileTool } from "./create-markdown-file";
import { EditInlineTool } from "./edit-inline";
import { OcrToMarkdownTool } from "./ocr-to-markdown";
import { RequestAnchorContextTool } from "./request-anchor-context";

export class ConversationToolRegistry {
  private readonly tools = new Map<string, ConversationTool>();

  constructor(tools: Iterable<ConversationTool>) {
    for (const tool of tools) {
      const { name } = tool.definition;
      if (this.tools.has(name)) throw new Error("Duplicate Conversation tool: " + name);
      this.tools.set(name, tool);
    }
  }

  available(kind: NodeKind, preferences: ToolPreferences | undefined, source: ConversationToolSource) {
    return [...this.tools.values()].filter(tool => toolPreference(tool.definition, kind, preferences) === "enabled" &&
      tool.isAvailable(source)).map(tool => tool.definition);
  }

  async execute(calls: readonly ResearchToolCall[], enabled: readonly string[], context: ConversationToolContext) {
    if (calls.some(call => !enabled.includes(call.name))) throw new Error("The model returned a disabled tool.");
    if (calls.length > 1) throw new Error("Use one tool call per Turn.");
    const call = calls[0];
    if (!call) return;
    const tool = this.tools.get(call.name);
    if (!tool) throw new Error("The model returned an unsupported Conversation tool.");
    return tool.execute(call, context);
  }
}

const commands = {
  request_anchor_context: new RequestAnchorContextTool(),
  create_markdown_file: new CreateMarkdownFileTool(),
  edit_inline: new EditInlineTool(),
  ocr_to_markdown: new OcrToMarkdownTool(),
} satisfies { [Name in ConversationToolName]: ConversationTool & { definition: { name: Name } } };

export const conversationTools = new ConversationToolRegistry(Object.values(commands));
