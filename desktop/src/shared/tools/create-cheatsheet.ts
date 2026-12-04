import { z } from "zod";

const name = "create_cheatsheet";
const nonempty = z.string().regex(/\S/);

export const createCheatsheet = {
  name,
  label: "Create cheat sheet",
  description: "Prepare a Markdown cheatsheet linked to the conversation.",
  instructions: `When Drawbridge asks for a cheatsheet, return one ${name} call with
a title and Markdown content in the markdown field. Describe the action
as complete after Drawbridge confirms success.`,
  schema: z.strictObject({ name: z.literal(name), title: nonempty, markdown: nonempty }),
} as const;
