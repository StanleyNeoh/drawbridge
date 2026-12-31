import { z } from "zod";

const name = "create_markdown_file";
const nonempty = z.string().regex(/\S/);

export const createMarkdownFile = {
  name, use: "conversation", kinds: ["chat", "markdown", "pdf", "image"],
  label: "Create Markdown file",
  description: "Save a named Markdown Document as a Branch Node of the current Conversation.",
  instructions: `When asked to save new Markdown such as a summary, return one ${name} call
with a title and the complete content in markdown. This creates a new branch of the
Conversation and leaves the Parent unchanged. Let Drawbridge report whether saving succeeded.`,
  schema: z.strictObject({ name: z.literal(name), title: nonempty, markdown: nonempty }),
} as const;
