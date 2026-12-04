import { z } from "zod";
import { expandSourceContext } from "./expand-source-context";
import { requestAnchorContext } from "./request-anchor-context";
import { createCheatsheet } from "./create-cheatsheet";
import { webSearch } from "./web-search";
import { proposeMarkdownEdits } from "./propose-markdown-edits";

export const toolDefinitions = {
  [expandSourceContext.name]: expandSourceContext,
  [requestAnchorContext.name]: requestAnchorContext,
  [createCheatsheet.name]: createCheatsheet,
  [webSearch.name]: webSearch,
  [proposeMarkdownEdits.name]: proposeMarkdownEdits,
};

export type ToolName = keyof typeof toolDefinitions;

export function toolDocumentation(name: ToolName) {
  const { label, description, instructions, schema } = toolDefinitions[name];
  return { name, label, description, instructions, schema: z.toJSONSchema(schema) };
}
