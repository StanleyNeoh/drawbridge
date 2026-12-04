import type { Canvas } from "@napi-rs/canvas";
import type { PdfRegionAnchorV1 } from "../../shared/forest-contracts";

export function drawImageFocus(canvas: Canvas, region: PdfRegionAnchorV1["region"]) {
  const { width, height } = canvas;
  const context = canvas.getContext("2d");
  const stroke = Math.max(2, Math.min(width, height) / 250);
  const inset = stroke / 2;
  const left = Math.max(inset, region.x * width);
  const top = Math.max(inset, region.y * height);
  const right = Math.min(width - inset, (region.x + region.width) * width);
  const bottom = Math.min(height - inset, (region.y + region.height) * height);
  context.strokeStyle = "red";
  context.lineWidth = stroke;
  context.strokeRect(left, top, right - left, bottom - top);
}
