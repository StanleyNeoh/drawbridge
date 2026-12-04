import { z } from "zod";

const name = "ocr_to_markdown";
const region = z.strictObject({
  x: z.number().min(0).max(1),
  y: z.number().min(0).max(1),
  width: z.number().positive().max(1),
  height: z.number().positive().max(1),
}).refine(value => value.x + value.width <= 1 && value.y + value.height <= 1);

export const ocrToMarkdown = {
  name,
  label: "Recognize text and save Markdown",
  description: "Recognize text in the Parent Image and save it as a Markdown branch of that Image.",
  instructions: 'Use ocr_to_markdown when the user asks to save recognized text from the Parent Image. Set region to null for the whole Image, "anchor" for the selection already outlined in red, or an object with x, y, width, and height as fractions of the whole Image for an explicitly requested subregion.',
  schema: z.strictObject({ name: z.literal(name), region: z.union([z.null(), z.literal("anchor"), region]) }),
} as const;
