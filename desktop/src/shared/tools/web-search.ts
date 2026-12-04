import { z } from "zod";

const name = "web_search";
const flash = { model: "deepseek-flash", endpoint: "chat/completions",
  tools: [{ type: "deepseek_web_search" }, { type: "deepseek_read_url" }] } as const;
const pro = { model: "deepseek-v4-pro", endpoint: "responses", tools: [{ type: name }] } as const;
const flashSchema = z.strictObject({ model: z.literal(flash.model), endpoint: z.literal(flash.endpoint),
  tools: z.tuple([z.strictObject({ type: z.literal(flash.tools[0].type) }), z.strictObject({ type: z.literal(flash.tools[1].type) })]) });
const proSchema = z.strictObject({ model: z.literal(pro.model), endpoint: z.literal(pro.endpoint),
  tools: z.tuple([z.strictObject({ type: z.literal(pro.tools[0].type) })]) });

export const webSearch = {
  name,
  label: "Search the web",
  description: "Let DeepSeek search the web and read pages. The provider supplies search activity and citations.",
  instructions: `Use DeepSeek’s hosted web search when it helps answer the question.
Attach native web citations to the claims they support. Include a short
source quote or section heading when you can identify it precisely.`,
  schema: z.union([flashSchema, proSchema]),
  configurations: { [flash.model]: flash, [pro.model]: pro },
} as const;
