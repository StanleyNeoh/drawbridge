import type { NodeDefinition } from "./types";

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
        ? "Use the selected chat bubble as the root branch context. Its role and focus marker are preserved."
        : "Use the supplied conversation history and preserve the role of the focused message. Ancestor conversations end at their branch point.";
    },
  },
};
