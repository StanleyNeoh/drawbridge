import type { NodeDefinition } from "./types";

export const image: NodeDefinition = {
  label: "Image",
  tools: ["create_markdown_file", "ocr_to_markdown"],
  sourceContext: {
    label: "Whole Image",
    resolve: () => ({ kind: "image", mode: "whole-image" }),
    instructions: () => "Use the whole Image as source evidence. When a red rectangle marks a selection, use the marked region as the focus.",
  },
};
