import { createCanvas, loadImage } from "@napi-rs/canvas";
import type { ImageRegionAnchorV1 } from "../../shared/forest-contracts";
import { drawImageFocus } from "../context/focus-image";
import type { SourceInput } from "../context/source-input";

export async function retrieveImage({ result, content, original, signal }: SourceInput) {
  if (typeof content === "string") throw new Error("Expected Image content");
  const anchor = original?.kind === "image-region" ? original : undefined;
  const bytes = await imagePng(content, signal, anchor?.region);
  const id = "source-" + (result.payload.length + 1);
  if (anchor) result.history.sources.push({ id, kind: "local", anchor });
  result.payload.push({ id, kind: "image", mimeType: "image/png", bytes, focus: !!anchor });
}

export async function imagePng(bytes: Uint8Array, signal: AbortSignal, focus?: ImageRegionAnchorV1["region"]) {
  signal.throwIfAborted();
  if (!focus && Buffer.from(bytes.subarray(0, 8)).equals(Buffer.from("89504e470d0a1a0a", "hex"))) return bytes;
  const image = await loadImage(bytes);
  signal.throwIfAborted();
  const canvas = createCanvas(image.width, image.height);
  canvas.getContext("2d").drawImage(image, 0, 0);
  if (focus) drawImageFocus(canvas, focus);
  return canvas.toBuffer("image/png");
}

export async function cropImagePng(bytes: Uint8Array, region: ImageRegionAnchorV1["region"], signal: AbortSignal) {
  signal.throwIfAborted();
  const image = await loadImage(bytes);
  signal.throwIfAborted();
  const left = Math.floor(region.x * image.width);
  const top = Math.floor(region.y * image.height);
  const width = Math.ceil((region.x + region.width) * image.width) - left;
  const height = Math.ceil((region.y + region.height) * image.height) - top;
  const canvas = createCanvas(width, height);
  canvas.getContext("2d").drawImage(image, left, top, width, height, 0, 0, width, height);
  return canvas.toBuffer("image/png");
}
