import { loadPdfJs } from "../../nodes/pdf/pdfjs";
import type { PDFDocumentLoadingTask, PDFPageProxy, PDFWorker } from "pdfjs-dist/types/src/display/api";
import type { ResourceRecord } from "../../shared/forest-contracts";

type ReadPdf = () => Promise<{ resource: ResourceRecord; content: string | Uint8Array }>;

export function openPdfDocument(read: ReadPdf, baseUrl: string) {
  let disposed = false;
  let task: PDFDocumentLoadingTask | undefined;
  let worker: PDFWorker | undefined;
  let port: Worker | undefined;
  const stopped = Promise.withResolvers<undefined>();

  async function open() {
    const [pdfjs, data] = await Promise.all([loadPdfJs(), read()]);
    if (disposed) return;
    if (typeof data.content === "string") throw new Error("Expected PDF bytes");
    port = new Worker(new URL(pdfjs.GlobalWorkerOptions.workerSrc, baseUrl), { type: "module" });
    const failed = new Promise<never>((_, reject) => port!.addEventListener("error",
      () => reject(new Error("The PDF worker failed to load. Save your changes and reload Drawbridge to try again.")), { once: true }));
    worker = pdfjs.PDFWorker.create({ port });
    task = pdfjs.getDocument({ data: new Uint8Array(data.content), worker, useSystemFonts: true, useWasm: false,
      standardFontDataUrl: new URL("/runtime/standard_fonts/", baseUrl).href });
    const pdf = await Promise.race([task.promise, failed]);
    if (disposed) return;

    async function renderPage(page: PDFPageProxy, surface: HTMLElement, marks: HTMLElement,
      scale: number, label: string, signal: AbortSignal) {
      const owner = surface.ownerDocument;
      const viewport = page.getViewport({ scale });
      const dpr = Math.min(owner.defaultView?.devicePixelRatio || 1, 4096 / Math.max(viewport.width, viewport.height));
      const canvas = owner.createElement("canvas");
      canvas.setAttribute("role", "img");
      canvas.setAttribute("aria-label", label);
      canvas.width = Math.ceil(viewport.width * dpr);
      canvas.height = Math.ceil(viewport.height * dpr);
      const layer = owner.createElement("div");
      layer.className = "wb-text-layer";
      marks.replaceChildren();
      surface.replaceChildren(canvas, layer, marks);
      const text = new pdfjs.TextLayer({ textContentSource: page.streamTextContent(), container: layer, viewport });
      const image = page.render({ canvas, viewport, transform: [dpr, 0, 0, dpr, 0, 0] });
      const cancel = () => { image.cancel(); text.cancel(); };
      signal.addEventListener("abort", cancel, { once: true });
      try { await Promise.all([image.promise, text.render()]); }
      finally { signal.removeEventListener("abort", cancel); }
      return { canvas, layer };
    }
    return { pageCount: pdf.numPages, getPage: (number: number) => pdf.getPage(number), renderPage,
      revision: data.resource.revision };
  }

  return {
    ready: Promise.race([open(), stopped.promise]),
    dispose() {
      if (disposed) return;
      disposed = true;
      stopped.resolve(undefined);
      const release = () => { worker?.destroy(); port?.terminate(); };
      if (task) void task.destroy().catch(() => {}).finally(release);
      else release();
    },
  };
}
