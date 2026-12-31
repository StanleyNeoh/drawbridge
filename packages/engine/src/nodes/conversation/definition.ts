import type { ConversationContextMode, NodeDefinition } from "../types";
import { toolsForNode } from "../../shared/tool-contracts";

export const conversationContextLabels = {
  "selected-message": "Selected message",
  "full-history": "Chat history",
} satisfies Record<ConversationContextMode, string>;

export function isConversationContextMode(mode: unknown): mode is ConversationContextMode {
  return typeof mode === "string" && Object.hasOwn(conversationContextLabels, mode);
}

export const conversation: NodeDefinition = {
  label: "Conversation",
  tools: toolsForNode("chat"),
};
