import type { NodeDefinition } from "./types";

export const markdown: NodeDefinition = {
  label: "Markdown",
  tools: ["web_search", "expand_source_context", "create_cheatsheet", "propose_markdown_edits"],
  sourceContext: {
    label: "Whole file",
    expansionUnit: "line",
    resolve: () => ({ kind: "markdown", mode: "whole-file" }),
    instructions(context) {
      if (context.kind !== "markdown") throw new Error("Expected Markdown source context");
      return "Use the supplied Markdown document as source context. When available, start with the focused section and use heading and line locations to distinguish passages.";
    },
  },
};

export const markdownWriting = {
  edit: "Treat the supplied Markdown as the document to revise. Propose changes for user review.",
  continuation: "Continue this Markdown passage with one short phrase. Return only the continuation.",
};
