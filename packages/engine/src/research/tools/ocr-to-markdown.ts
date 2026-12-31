import type { z } from "zod";
import type { DocumentRevision, ImageRegionAnchorV1 } from "../../shared/forest-contracts";
import type { AttemptTrafficContext } from "../../shared/model-calls";
import { ocrToMarkdown } from "../../shared/tool-contracts/ocr-to-markdown";
import { cropImagePng, imagePng } from "../../nodes/image/research";
import { ValidatedConversationTool, type ConversationToolContext, type ConversationToolSource } from "./conversation-tool";

export type RecognizeImage = (png: Uint8Array, name: string, signal: AbortSignal, attempt?: AttemptTrafficContext) => Promise<string>;

export type ImageOcrOutput = {
  revision: DocumentRevision;
  capture?: { region: ImageRegionAnchorV1["region"]; png: Uint8Array };
};

export class ImageOcrFailure extends Error {}

type Call = z.output<typeof ocrToMarkdown.schema>;

export class OcrToMarkdownTool extends ValidatedConversationTool<typeof ocrToMarkdown.schema> {
  constructor() { super(ocrToMarkdown); }

  override isAvailable(source: ConversationToolSource) {
    return source.canRecognizeImage === true && source.imageRevision !== undefined;
  }

  protected async run(call: Call, context: ConversationToolContext) {
    const { imageRevision: revision, reference, readResource, recognizeImage, signal } = context;
    if (!revision) throw new ImageOcrFailure("The source Image is unavailable.");
    try {
      if (!recognizeImage || reference?.parent.kind !== "image") throw new Error("Image OCR is unavailable.");
      const { parent, anchor } = reference;
      const { region: selection } = call;
      const selectionAnchor = anchor?.kind === "image-region" ? anchor : undefined;
      if (selection === "anchor" && !selectionAnchor) throw new Error("Select an Image region or request OCR of the whole Image.");
      const region = selection === "anchor" ? selectionAnchor!.region : selection;
      const { resource, content } = await readResource(parent.id);
      if (resource.kind !== "image" || typeof content === "string" || revision !== resource.revision) {
        throw new Error("The source Image changed.");
      }
      const title = resource.relativePath.split("/").at(-1)!.replace(/\.[^.]+$/, "") + " OCR";
      const bytes = await (region ? cropImagePng(content, region, signal) : imagePng(content, signal));
      const body = await recognizeImage(bytes, region ? "selected-region.png" : "source-image.png", signal);
      signal.throwIfAborted();
      if (!body.trim()) throw new Error("No text was recognized in the Image.");
      const sourceImage: ImageOcrOutput = { revision, ...(region && { capture: { region, png: bytes } }) };
      return { kind: "markdown-file" as const, title, content: body, sourceImage };
    } catch (error) {
      throw new ImageOcrFailure(error instanceof Error ? error.message : "Image OCR failed.");
    }
  }
}
