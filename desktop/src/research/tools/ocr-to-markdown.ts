import type { DocumentRevision, ForestReference, ImageRegionAnchorV1, ResourceRecord } from "../../shared/forest-contracts";
import { ocrToMarkdown } from "../../shared/tools/ocr-to-markdown";
import type { ResearchToolCall } from "../prompts/research-reply";
import { cropImagePng, imagePng } from "../nodes/image";

export type RecognizeImage = (png: Uint8Array, name: string, signal: AbortSignal) => Promise<string>;

export type ImageOcrOutput = {
  revision: DocumentRevision;
  capture?: { region: ImageRegionAnchorV1["region"]; png: Uint8Array };
};

export class ImageOcrFailure extends Error {}

export async function recognizeImageMarkdown(store: {
  readResource(id: string): Promise<{ resource: ResourceRecord; content: string | Uint8Array }>;
}, recognize: RecognizeImage | undefined,
  call: Extract<ResearchToolCall, { name: typeof ocrToMarkdown.name }>,
  source: { reference?: ForestReference; revision: DocumentRevision },
  signal: AbortSignal) {
  try {
    const { reference, revision } = source;
    if (!recognize || reference?.parent.kind !== "image") throw new Error("Image OCR is unavailable.");
    const { parent, anchor } = reference;
    const { region: selection } = ocrToMarkdown.schema.parse(call);
    const selectionAnchor = anchor?.kind === "image-region" ? anchor : undefined;
    if (selection === "anchor" && !selectionAnchor) throw new Error("Select an Image region or request OCR of the whole Image.");
    const region = selection === "anchor" ? selectionAnchor!.region : selection;
    const { resource, content } = await store.readResource(parent.id);
    if (resource.kind !== "image" || typeof content === "string" || revision !== resource.revision) {
      throw new Error("The source Image changed.");
    }
    const title = resource.relativePath.split("/").at(-1)!.replace(/\.[^.]+$/, "") + " OCR";
    const bytes = await (region ? cropImagePng(content, region, signal) : imagePng(content, signal));
    const body = await recognize(bytes, region ? "selected-region.png" : "source-image.png", signal);
    signal.throwIfAborted();
    if (!body.trim()) throw new Error("No text was recognized in the Image.");
    const sourceImage: ImageOcrOutput = { revision, ...(region && { capture: { region, png: bytes } }) };
    return { title, body, sourceImage };
  } catch (error) {
    throw new ImageOcrFailure(error instanceof Error ? error.message : "Image OCR failed.");
  }
}
