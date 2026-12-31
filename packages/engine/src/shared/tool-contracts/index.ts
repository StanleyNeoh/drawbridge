import { z } from "zod";
import type { NodeKind, ToolPreferences } from "../../nodes/types";
import { expandSourceContext } from "./expand-source-context";
import { createMarkdownFile } from "./create-markdown-file";
import { requestAnchorContext } from "./request-anchor-context";
import { editInline } from "./edit-inline";
import { proposeMarkdownEdits } from "./propose-markdown-edits";
import { ocrToMarkdown } from "./ocr-to-markdown";

export const toolDefinitions = {
  [expandSourceContext.name]: expandSourceContext,
  [requestAnchorContext.name]: requestAnchorContext,
  [createMarkdownFile.name]: createMarkdownFile,
  [editInline.name]: editInline,
  [proposeMarkdownEdits.name]: proposeMarkdownEdits,
  [ocrToMarkdown.name]: ocrToMarkdown,
} as const;

export type ToolName = keyof typeof toolDefinitions;
const installedTools = Object.values(toolDefinitions);
export const installedConversationTools = installedTools.filter(tool => tool.use === "conversation");
export type ConversationToolName = (typeof installedConversationTools)[number]["name"];

export function toolPreference(tool: { name: string; kinds: readonly NodeKind[] }, kind: NodeKind,
  preferences?: ToolPreferences): "unsupported" | "disabled" | "enabled" {
  if (!tool.kinds.includes(kind)) return "unsupported";
  const saved: Readonly<Record<string, boolean | undefined>> | undefined = preferences?.[kind];
  return saved?.[tool.name] === false ? "disabled" : "enabled";
}

export function conversationToolSettings(kind: NodeKind, preferences?: ToolPreferences) {
  return installedConversationTools.flatMap(definition => {
    const state = toolPreference(definition, kind, preferences);
    return state === "unsupported" ? [] : [{ definition, enabled: state === "enabled" }];
  });
}

export function toolsForNode(kind: NodeKind): ToolName[] {
  return installedTools.filter(tool => toolPreference(tool, kind) !== "unsupported").map(tool => tool.name);
}

export type ResearchToolCall = { name: string } & Record<string, unknown>;

export interface ConversationToolDefinition<Schema extends z.ZodType<ResearchToolCall> = z.ZodType<ResearchToolCall>> {
  readonly name: z.output<Schema>["name"];
  readonly label: string;
  readonly description: string;
  readonly instructions: string;
  readonly kinds: readonly NodeKind[];
  readonly schema: Schema;
  readonly reply?: "anchor-context" | "legacy-expansion";
  readonly example?: ResearchToolCall;
}

export const conversationToolDefinitions: readonly ConversationToolDefinition[] = installedTools.filter(tool => tool.use !== "editor");

export function toolDocumentation(name: ToolName) {
  const { label, description, instructions, schema } = toolDefinitions[name];
  return { name, label, description, instructions, schema: z.toJSONSchema(schema) };
}
