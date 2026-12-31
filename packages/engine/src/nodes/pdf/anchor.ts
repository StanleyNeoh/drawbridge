import { parseUuid, type PdfRegionAnchorV1, type PdfTextAnchorV1 } from "../../shared/forest-contracts";

type PdfLocation = Pick<PdfTextAnchorV1, "source" | "revision" | "pageIndex">;

export function createPdfTextAnchor(location: PdfLocation, text: PdfTextAnchorV1["text"]): PdfTextAnchorV1 {
  return { version: 1, kind: "pdf-text", ...location, extractionVersion: "pdfjs-textlayer-v1", text };
}

export function createPdfRegionAnchor(location: PdfLocation, region: PdfRegionAnchorV1["region"]): PdfRegionAnchorV1 {
  return { version: 1, kind: "pdf-region", ...location, region, screenshotId: parseUuid(crypto.randomUUID()) };
}
