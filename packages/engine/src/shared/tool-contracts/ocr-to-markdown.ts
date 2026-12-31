import { z } from "zod";

const name = "ocr_to_markdown";
const region = z.strictObject({
  x: z.number().min(0).max(1),
  y: z.number().min(0).max(1),
  width: z.number().positive().max(1),
  height: z.number().positive().max(1),
}).refine(value => value.x + value.width <= 1 && value.y + value.height <= 1);

const instructions = `Use ocr_to_markdown to save a faithful transcription of the Parent Image.
Set region to null for the whole Image or supply x, y, width and height as fractions of
the whole Image measured from the top left, with x increasing right and y down.
If the requested region is unclear, ask which area to use and leave toolCalls empty.`;

export const ocrWithoutAnchor = {
  instructions,
  schema: z.strictObject({ name: z.literal(name), region: region.nullable() }),
};

export const ocrToMarkdown = {
  name, use: "conversation", kinds: ["image"],
  label: "Recognize text and save Markdown",
  description: "Recognize text in the Parent Image and save it as a Markdown branch of that Image.",
  instructions: instructions + ' Set region to "anchor" for the selection outlined in red.',
  schema: z.strictObject({ name: z.literal(name), region: z.union([z.null(), z.literal("anchor"), region]) }),
} as const;
