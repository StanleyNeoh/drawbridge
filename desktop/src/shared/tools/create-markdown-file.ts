import { z } from "zod";

const name = "create_markdown_file";
const nonempty = z.string().regex(/\S/);

export const createMarkdownFile = {
  name,
  label: "Create Markdown file",
  description: "Save a named Markdown Document as a Branch Node of the current Conversation.",
  instructions: `When the user asks to save Markdown, return one ${name} call with
a title and the complete file content in the markdown field.`,
  schema: z.strictObject({ name: z.literal(name), title: nonempty, markdown: nonempty }),
} as const;
