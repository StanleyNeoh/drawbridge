import type { ForestSettings, PageWindow } from "../forest-contracts";
import type { ToolName } from "../tools";

export type NodeKind = "chat" | "markdown" | "pdf" | "image";

export type ToolPreferences = Partial<Record<NodeKind, Partial<Record<ToolName, boolean>>>>;

export type PdfPageRange = { kind: "pdf"; from: number; to: number };
export type ConversationContextMode = "selected-message" | "full-history";
export type ConversationSourceContext = { kind: "chat"; mode: ConversationContextMode };

export type NodeSourceContext =
  | PdfPageRange
  | { kind: "markdown"; mode: "whole-file" }
  | { kind: "image"; mode: "region" }
  | ConversationSourceContext;

export type EffectiveSourceContext = NodeSourceContext
  | { kind: "pdf"; mode: "all-pages" }
  | ({ kind: "pdf"; mode: "page-window" } & PageWindow);

export interface NodeDefinition {
  label: string;
  tools: readonly ToolName[];
  sourceContext: {
    label: string;
    expansionUnit?: "page" | "line";
    resolve(context: NodeSourceContext | undefined, defaults: Pick<ForestSettings, "pageWindow" | "conversationContextMode"> | undefined): EffectiveSourceContext;
    instructions(context: EffectiveSourceContext): string;
  };
}
