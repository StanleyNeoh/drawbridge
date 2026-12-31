// The viewer and PDF research must use the worker shipped with this exact
// version of PDF.js. Both shells load it locally, including offline.
export async function loadPdfJs() {
  const pdfjs = await import("pdfjs-dist");
  if (typeof document !== "undefined") {
    pdfjs.GlobalWorkerOptions.workerSrc = `/runtime/pdf.worker-${pdfjs.version}.js`;
  }
  return pdfjs;
}
