import type { NodeDefinition } from "../types";
import { toolsForNode } from "../../shared/tool-contracts";

export const markdown: NodeDefinition = {
  label: "Markdown",
  tools: toolsForNode("markdown"),
};
