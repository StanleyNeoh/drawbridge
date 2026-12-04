import { z } from "zod";
import { expandSourceContext } from "./expand-source-context";
import { createMarkdownFile } from "./create-markdown-file";
import { requestAnchorContext } from "./request-anchor-context";
import { editInline } from "./edit-inline";
import { proposeMarkdownEdits } from "./propose-markdown-edits";

export const toolDefinitions = {
  [expandSourceContext.name]: expandSourceContext,
  [createMarkdownFile.name]: createMarkdownFile,
  [requestAnchorContext.name]: requestAnchorContext,
  [editInline.name]: editInline,
  [proposeMarkdownEdits.name]: proposeMarkdownEdits,
};

export type ToolName = keyof typeof toolDefinitions;

export function toolDocumentation(name: ToolName) {
  const { label, description, instructions, schema } = toolDefinitions[name];
  return { name, label, description, instructions, schema: z.toJSONSchema(schema) };
}
