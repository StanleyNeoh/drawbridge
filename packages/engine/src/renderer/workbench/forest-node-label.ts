import { nodeDefinitions, type NodeKind } from "../../nodes/shared";

export function forestNodeLabel(kind: NodeKind) {
  const { label } = nodeDefinitions[kind];
  return kind === "markdown" || kind === "pdf" ? label + " Document" : label;
}
