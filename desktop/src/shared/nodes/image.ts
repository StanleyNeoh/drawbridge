import type { NodeDefinition } from "./types";

export const image: NodeDefinition = {
  label: "Image",
  tools: [],
  sourceContext: {
    label: "Selected region",
    resolve: () => ({ kind: "image", mode: "region" }),
    instructions: () => "Use the selected image region as source evidence. Describe what is visible and state what cannot be verified from the crop.",
  },
};
