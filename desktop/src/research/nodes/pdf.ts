import { createCanvas } from "@napi-rs/canvas";
import type { PDFDocumentProxy, PDFPageProxy } from "pdfjs-dist";
import type { PdfRegionAnchorV1 } from "../../shared/forest-contracts";
import { allowsPdfPages } from "../../shared/nodes/pdf";
import { excerpt, focused, fullRange } from "../context/ranges";
import type { SourceInput } from "../context/source-input";
import { drawImageFocus } from "../context/focus-image";

async function withPdf<T>(content: Uint8Array, read: (pdf: PDFDocumentProxy) => T | Promise<T>) {
  const modulePath = "pdfjs-dist/legacy/build/pdf.mjs";
  const pdfjs: typeof import("pdfjs-dist") = await import(modulePath);
  const standardFontDataUrl = require.resolve("pdfjs-dist/package.json").replace(/package\.json$/, "standard_fonts/");
  const task = pdfjs.getDocument({ data: new Uint8Array(content), useSystemFonts: false, useWorkerFetch: false, standardFontDataUrl });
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

async function renderFocus(page: PDFPageProxy, region: PdfRegionAnchorV1["region"], signal: AbortSignal) {
  const fullSize = page.getViewport({ scale: 1 });
  const scale = Math.min(2, 1800 / Math.max(fullSize.width, fullSize.height));
  const viewport = page.getViewport({ scale });
  const canvas = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height));
  signal.throwIfAborted();
  const render = page.render({ canvas: canvas as unknown as HTMLCanvasElement, viewport });
  const cancel = () => render.cancel();
  signal.addEventListener("abort", cancel, { once: true });
  try {
    await render.promise;
    signal.throwIfAborted();
    drawImageFocus(canvas, region);
    return canvas.toBuffer("image/png");
  } finally {
    signal.removeEventListener("abort", cancel);
  }
}

export async function retrievePdf({ result, file, content, revision, original, limit, question,
  signal, pages, sourcePage, expansion, root, add }: SourceInput) {
  if (typeof content === "string") throw new Error("Expected PDF source content");
  const range = root?.kind === "pdf" && "from" in root ? root : undefined;
  const focusOutsideRange = original && "pageIndex" in original && !allowsPdfPages(root, original.pageIndex + 1);
  if (focusOutsideRange) result.history.skipped.push(file.relativePath + " (focus is outside the configured page range)");
  const source = { resourceId: file.resourceId, relativePath: file.relativePath };
  await withPdf(content, async pdf => {
    const selected = original?.kind === "pdf-text" ? original : undefined;
    const center = Math.min(pdf.numPages - 1, selected?.pageIndex ?? (original?.kind === "pdf-region" ? original.pageIndex : sourcePage));
    if (expansion && (expansion.unit !== "page" || expansion.to > pdf.numPages)) throw new Error("PDF range is unavailable");
    if (original && "pageIndex" in original && original.pageIndex >= pdf.numPages) throw new Error("PDF anchor is unavailable");
    if (range && range.to > pdf.numPages) throw new Error("PDF page range is unavailable");
    const mode = root?.kind === "pdf" && "mode" in root ? root : undefined;
    const whole = mode?.mode === "all-pages";
    const window = mode?.mode === "page-window" ? mode : pages;
    const fullPages = whole || !!window || !!range || !!expansion;
    const start = expansion ? expansion.from - 1 : range ? range.from - 1 : whole ? 0 : window ? Math.max(0, center - window.before) : center;
    const stop = expansion?.to ?? range?.to ?? (whole ? pdf.numPages
      : Math.min(pdf.numPages, window ? center + window.after + 1 : start + (selected && limit !== "resource" ? 1 : 8)));
    if (original?.kind === "pdf-region" && original.pageIndex >= start && original.pageIndex < stop) {
      const page = original.pageIndex + 1;
      const bytes = await renderFocus(await pdf.getPage(page), original.region, signal);
      const id = "source-" + (result.payload.length + 1);
      result.history.sources.push({ id, kind: "local", anchor: original });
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
      if (!pageText.trim()) { result.history.skipped.push(file.relativePath + " p. " + (index + 1) + " (no text layer)"); continue; }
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
          from: selection.from + boundaries.filter(pos => pos <= selection.from).length,
          to: selection.to + boundaries.filter(pos => pos < selection.to).length,
        };
        add({ version: 1, kind: "pdf-text", extractionVersion: "pdfjs-textlayer-v1", pageIndex: index,
          revision, source: { ...source, kind: "pdf" }, text }, undefined, readable, fullPages ? focused(readable, readableFocus) : undefined);
      }
      else result.history.skipped.push(file.relativePath + " p. " + (index + 1) + " (passage unavailable)");
    }
  });
}
