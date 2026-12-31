import { conversation } from "./conversation/definition";
import { markdown } from "./markdown/definition";
import { image } from "./image/definition";
import { pdf } from "./pdf/definition";
import type { NodeDefinition, NodeKind, ToolPreferences } from "./types";
import type { ToolName } from "../shared/tool-contracts";

export { conversationContextLabels, isConversationContextMode } from "./conversation/definition";

export type { ConversationContextMode, ConversationSourceContext, EffectiveSourceContext, NodeKind, NodeSourceContext, PdfAnchorContext, PdfPageRange,
  ToolPreferences } from "./types";

export const nodeDefinitions = { chat: conversation, markdown, pdf, image } satisfies Record<NodeKind, NodeDefinition>;

// Existing forests have no preferences. Each supported tool is available by default.
export function enabledTools(kind: NodeKind, preferences?: ToolPreferences) {
  return nodeDefinitions[kind].tools.filter(name => preferences?.[kind]?.[name] !== false);
}

export function isNodeKind(value: string): value is NodeKind {
  return Object.hasOwn(nodeDefinitions, value);
}

export function supportsTool(kind: NodeKind, name: string): name is ToolName {
  return nodeDefinitions[kind].tools.some(tool => tool === name);
}

export function validateToolPreferences(value: unknown): asserts value is ToolPreferences {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid tool preferences");
  for (const [kind, tools] of Object.entries(value)) {
    if (!isNodeKind(kind) || !tools || typeof tools !== "object" || Array.isArray(tools)) throw new Error("Invalid tool preferences");
    for (const [name, enabled] of Object.entries(tools)) {
      const legacyExpansion = kind !== "image" && name === "expand_source_context";
      if ((!legacyExpansion && !supportsTool(kind, name)) || typeof enabled !== "boolean") throw new Error("Invalid tool preference");
    }
  }
}
