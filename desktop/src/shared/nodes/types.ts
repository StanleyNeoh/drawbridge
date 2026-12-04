import type { ForestSettings, PageWindow } from "../forest-contracts";
import type { ToolName } from "../tools";

export type NodeKind = "chat" | "markdown" | "pdf" | "image";

export type ToolPreferences = Partial<Record<NodeKind, Partial<Record<ToolName, boolean>>>>;

export type RootSourceContext =
  | { kind: "pdf"; from: number; to: number }
  | { kind: "markdown"; mode: "whole-file" }
  | { kind: "image"; mode: "region" }
  | { kind: "chat"; mode: "selected-message" | "full-history" };

export type EffectiveSourceContext = RootSourceContext
  | { kind: "pdf"; mode: "all-pages" }
  | ({ kind: "pdf"; mode: "page-window" } & PageWindow);

export interface NodeDefinition {
  label: string;
  tools: readonly ToolName[];
  sourceContext: {
    label: string;
    expansionUnit?: "page" | "line";
    resolve(context: RootSourceContext | undefined, defaults: Pick<ForestSettings, "pageWindow" | "conversationContextMode"> | undefined): EffectiveSourceContext;
    instructions(context: EffectiveSourceContext): string;
  };
}
