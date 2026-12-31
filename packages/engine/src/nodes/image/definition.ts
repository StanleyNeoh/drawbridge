import type { NodeDefinition } from "../types";
import { toolsForNode } from "../../shared/tool-contracts";

export const image: NodeDefinition = {
  label: "Image",
  tools: toolsForNode("image"),
};
