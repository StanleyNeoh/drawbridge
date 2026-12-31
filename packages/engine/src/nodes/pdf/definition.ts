import type { NodeDefinition } from "../types";
import { toolsForNode } from "../../shared/tool-contracts";

export const pdf: NodeDefinition = {
  label: "PDF",
  tools: toolsForNode("pdf"),
};
