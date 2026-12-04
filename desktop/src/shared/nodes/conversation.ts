import type { ConversationContextMode, NodeDefinition } from "./types";

export const conversationContextLabels = {
  "selected-message": "Current bubble",
  "full-history": "Chat history",
} satisfies Record<ConversationContextMode, string>;

export function isConversationContextMode(mode: unknown): mode is ConversationContextMode {
  return typeof mode === "string" && Object.hasOwn(conversationContextLabels, mode);
}

export const conversation: NodeDefinition = {
  label: "Conversation",
  tools: ["web_search", "expand_source_context", "create_cheatsheet"],
  sourceContext: {
    label: "Conversation history",
    resolve: (context, defaults) => context?.kind === "chat" ? context
      : { kind: "chat", mode: defaults?.conversationContextMode ?? "full-history" },
    instructions(context) {
      if (context.kind !== "chat") throw new Error("Expected conversation source context");
      return context.mode === "selected-message"
        ? "Use the selected message from the parent conversation as context. Its role and focus marker are preserved."
        : "Use the supplied conversation history. Parent conversation history ends at the anchor when one is present.";
    },
  },
};
