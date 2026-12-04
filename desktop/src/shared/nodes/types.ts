import type { ForestSettings } from "../forest-contracts";
import type { ToolName } from "../tools";
import type { RequestedPdfPages } from "../tools/request-anchor-context";

export type NodeKind = "chat" | "markdown" | "pdf" | "image";

export type ToolPreferences = Partial<Record<NodeKind, Partial<Record<ToolName, boolean>>>>;

export type PdfPageRange = { kind: "pdf"; from: number; to: number };
export type PdfAnchorContext =
  | { kind: "pdf"; mode: "all-pages" }
  | { kind: "pdf"; mode: "page-window"; before: number; after: number };
export type ConversationContextMode = "selected-message" | "full-history";
export type ConversationSourceContext = { kind: "chat"; mode: ConversationContextMode };

export type NodeSourceContext =
  | PdfAnchorContext
  | { kind: "markdown"; mode: "whole-file" }
  | { kind: "image"; mode: "whole-image" }
  | ConversationSourceContext;

export type EffectiveSourceContext = NodeSourceContext | ({ kind: "pdf"; mode: "requested-pages" } & RequestedPdfPages);

export interface NodeDefinition {
  label: string;
  tools: readonly ToolName[];
  sourceContext: {
    label: string;
    expansionUnit?: "page" | "line";
    resolve(context: NodeSourceContext | PdfPageRange | undefined, defaults: Pick<ForestSettings, "conversationContextMode"> | undefined): EffectiveSourceContext;
    instructions(context: EffectiveSourceContext): string;
  };
}
