import type { EffectiveSourceContext } from "../types";
import type { RequestedPdfPages } from "../../shared/tool-contracts/request-anchor-context";
import { createCanvas } from "@napi-rs/canvas";
import type { PDFDocumentProxy, PDFPageProxy } from "pdfjs-dist";
import type { PdfRegionAnchorV1, SourceAnchorV1 } from "../../shared/forest-contracts";
import { excerpt, fullRange, validRange } from "../../research/context/ranges";
import type { SourceInput } from "../../research/context/source-input";
import { drawImageFocus } from "../../research/context/focus-image";
import { DocumentResearchNode, validateRegion, type AnchorContextOptions } from "../research-types";

export class PdfResearchNode extends DocumentResearchNode {
  requestedWindow(range: RequestedPdfPages, pageCount: number, anchor?: SourceAnchorV1) {
    const anchorPage = anchor && "pageIndex" in anchor ? anchor.pageIndex + 1 : undefined;
    return {
      from: Math.min(range.from, anchorPage ?? pageCount),
      to: Math.max(Math.min(range.to, pageCount), anchorPage ?? 1),
    };
  }

  resolveAnchorContext({ saved, hasAnchor, requestedPages }: AnchorContextOptions): EffectiveSourceContext {
    if (requestedPages) return { kind: "pdf", mode: "requested-pages", ...requestedPages };
    if (hasAnchor === false) return { kind: "pdf", mode: "all-pages" };
    if (saved?.kind === "pdf" && "mode" in saved) return saved;
    return { kind: "pdf", mode: "page-window", before: 0, after: 0 };
  }

  anchorContextInstructions(context: EffectiveSourceContext) {
    if (context.kind !== "pdf") throw new Error("Expected PDF source context");
    if (context.mode === "all-pages") return "The supplied PDF context covers the whole file. Use the page locations and any supplied focus range.";
    if (context.mode === "requested-pages") return "Use the supplied PDF pages from your requested window and any supplied focus range.";
    return `The initial PDF context covers the focus page, up to ${context.before} page(s) before and ${context.after} page(s) after. Use the page locations and supplied focus range.`;
  }

  override usesEvidenceLimit(context: EffectiveSourceContext | undefined) {
    return context?.kind !== "pdf";
  }

  override toolEvidence() { return { pdfContext: true } as const; }

  protected async verifySelection(anchor: SourceAnchorV1, content: string | Uint8Array) {
    if (!("pageIndex" in anchor) || !Number.isInteger(anchor.pageIndex) || anchor.pageIndex < 0) {
      throw new Error("Invalid PDF page");
    }
    if (anchor.kind === "pdf-region") {
      validateRegion(anchor);
    } else if (!anchor.extractionVersion || !anchor.text.quote || !Number.isInteger(anchor.text.from) ||
      anchor.text.from < 0 || anchor.text.to !== anchor.text.from + anchor.text.quote.length) {
      throw new Error("Invalid PDF passage");
    }
    if (typeof content === "string") throw new Error("Expected PDF source content");
    if (anchor.kind === "pdf-region" && anchor.pageIndex < await pdfPageCount(content)) return;
    if (anchor.kind === "pdf-text" && anchor.extractionVersion === "pdfjs-textlayer-v1" &&
      validRange(await pdfPageText(content, anchor.pageIndex), anchor.text)) return;
    throw new Error("Invalid PDF selection");
  }

  async retrieve({ result, file, content, revision, original, limit, question,
    signal, pages, sourcePage, root, add }: SourceInput) {
    if (typeof content === "string") throw new Error("Expected PDF source content");
    const source = { resourceId: file.resourceId, relativePath: file.relativePath };
    await withPdf(content, async pdf => {
      const selected = original?.kind === "pdf-text" ? original : undefined;
      const center = Math.min(pdf.numPages - 1, selected?.pageIndex ?? (original?.kind === "pdf-region" ? original.pageIndex : sourcePage));
      if (original && "pageIndex" in original && original.pageIndex >= pdf.numPages) throw new Error("PDF anchor is unavailable");
      const mode = root?.kind === "pdf" ? root : undefined;
      const whole = mode?.mode === "all-pages";
      const window = mode?.mode === "page-window" ? mode : pages;
      const requested = mode?.mode === "requested-pages" ? mode : undefined;
      const fullPages = whole || !!window || !!requested;
      let start = whole ? 0 : window ? Math.max(0, center - window.before) : center;
      let stop = whole ? pdf.numPages
        : Math.min(pdf.numPages, window ? center + window.after + 1 : start + (selected && limit !== "resource" ? 1 : 8));
      if (requested) {
        const actual = this.requestedWindow(requested, pdf.numPages, original);
        start = actual.from - 1;
        stop = actual.to;
      }
      result.pdf = { pageCount: pdf.numPages, window: { from: start + 1, to: stop } };
      const selectedRegion = original?.kind === "pdf-region" && original.pageIndex >= start && original.pageIndex < stop
        ? original : undefined;
      if (selectedRegion) {
        const page = selectedRegion.pageIndex + 1;
        const bytes = await renderPage(await pdf.getPage(page), signal, selectedRegion.region);
        const id = "region-" + page;
        result.history.sources.push({ id, kind: "local", anchor: selectedRegion });
        result.payload.push({ id, kind: "image", mimeType: "image/png", page, bytes });
      }
      for (let index = start; index < stop; index++) {
        signal.throwIfAborted();
        const page = await pdf.getPage(index + 1);
        const items = await page.getTextContent();
        // TextLayer and saved citations count characters without synthetic line breaks.
        // Record line boundaries separately so a readable excerpt still points to the same range.
        const ends = new Set<number>();
        let pageText = "";
        for (const item of items.items) {
          if (!("str" in item)) continue;
          pageText += item.str;
          if (item.hasEOL) ends.add(pageText.length);
        }
        if (!pageText.trim()) {
          const label = file.relativePath + " p. " + page.pageNumber;
          if (!mode) {
            result.history.skipped.push(label + " (no text layer)");
          } else if (selectedRegion?.pageIndex !== index) {
            try {
              const bytes = await renderPage(page, signal);
              const id = "page-image-" + page.pageNumber;
              result.payload.push({ id, kind: "image", mimeType: "image/png", page: page.pageNumber, bytes, focus: false });
            } catch {
              signal.throwIfAborted();
              result.history.skipped.push(label + " (page image unavailable)");
            }
          }
          continue;
        }
        const selection = selected?.pageIndex === index ? selected.text : undefined;
        if (selection && pageText.slice(selection.from, selection.to) !== selection.quote) {
          result.history.skipped.push(file.relativePath + " p. " + (index + 1) + " (passage unavailable)");
          continue;
        }
        const text = fullPages ? fullRange(pageText) : excerpt(pageText, selection, limit, question);
        if (text) {
          const boundaries = [...ends].filter(pos => pos > text.from && pos < text.to);
          const starts = [text.from, ...boundaries];
          const readable = starts.map((from,i) => pageText.slice(from, boundaries[i] ?? text.to)).join("\n");
          const readableFocus = selection && {
            ...selection,
            from: selection.from - text.from + boundaries.filter(pos => pos <= selection.from).length,
            to: selection.to - text.from + boundaries.filter(pos => pos < selection.to).length,
          };
          add({ version: 1, kind: "pdf-text", extractionVersion: "pdfjs-textlayer-v1", pageIndex: index,
            revision, source: { ...source, kind: "pdf" }, text }, undefined, readable, readableFocus);
        }
        else result.history.skipped.push(file.relativePath + " p. " + (index + 1) + " (passage unavailable)");
      }
    });
  }
}

async function withPdf<T>(content: Uint8Array, read: (pdf: PDFDocumentProxy) => T | Promise<T>) {
  const modulePath = "pdfjs-dist/legacy/build/pdf.mjs";
  const browser = typeof document !== "undefined";
  const pdfjs: typeof import("pdfjs-dist") = browser ? await import("pdfjs-dist") : await import(modulePath);
  const standardFontDataUrl = browser ? new URL("/runtime/standard_fonts/", document.baseURI).href
    : require.resolve("pdfjs-dist/package.json").replace(/package\.json$/, "standard_fonts/");
  if (browser) pdfjs.GlobalWorkerOptions.workerSrc = "/runtime/pdf.worker.min.mjs";
  const task = pdfjs.getDocument({ data: new Uint8Array(content), useSystemFonts: false, useWasm: false, useWorkerFetch: false, standardFontDataUrl });
  try {
    return await read(await task.promise);
  } finally { await task.destroy(); }
}

export function pdfPageCount(content: Uint8Array) {
  return withPdf(content, pdf => pdf.numPages);
}

export function pdfPageText(content: Uint8Array, pageIndex: number) {
  return withPdf(content, async pdf => {
    const page = await pdf.getPage(pageIndex + 1);
    return (await page.getTextContent()).items.map(item => "str" in item ? item.str : "").join("");
  });
}

async function renderPage(page: PDFPageProxy, signal: AbortSignal, region?: PdfRegionAnchorV1["region"]) {
  const fullSize = page.getViewport({ scale: 1 });
  const scale = Math.min(2, 1800 / Math.max(fullSize.width, fullSize.height));
  const viewport = page.getViewport({ scale });
  const canvas = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height));
  signal.throwIfAborted();
  // PDF.js uses the same canvas interface for its browser and native Node backends.
  type PdfCanvas = Parameters<PDFPageProxy["render"]>[0]["canvas"];
  const render = page.render({ canvas: canvas as unknown as PdfCanvas, viewport });
  const cancel = () => render.cancel();
  signal.addEventListener("abort", cancel, { once: true });
  try {
    await render.promise;
    signal.throwIfAborted();
    if (region) drawImageFocus(canvas, region);
    return canvas.toBuffer("image/png");
  } finally {
    signal.removeEventListener("abort", cancel);
  }
}
