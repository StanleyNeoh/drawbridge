import paperAsset from "../../../fixtures/windows/forest/papers/two-columns.pdf" with { type: "file" };
import markdown from "../../../fixtures/windows/forest/notes/reading-drift.md" with { type: "text" };
import workerAsset from "pdfjs-dist/build/pdf.worker.mjs" with { type: "file" };
import type { PDFDocumentLoadingTask, PDFWorker } from "pdfjs-dist/types/src/display/api";
import { button, element } from "./elements";
import { nodeById, type ForestNode } from "./forest";

export type PanelContent = {
  element: HTMLElement;
  refreshDocument?: () => void;
  dispose?: () => void;
};

export function createPaperPanel(
  node: { title: string },
  loadBytes?: () => Promise<Uint8Array>,
): PanelContent {
  const panel = element("section", "wb-panel wb-paper-panel");
  panel.setAttribute("aria-label", node.title);
  const pageNumber = element("span", "wb-page-number");
  const toolbar = element("header", "wb-panel-bar");
  toolbar.append(element("h2", "wb-bar-title", node.title), pageNumber);
  const reader = element("div", "wb-paper-reader");
  const message = element("div", "wb-paper-message");
  const status = element("p");
  status.setAttribute("role", "status");
  const canvas = element("canvas", "wb-paper-canvas");
  canvas.hidden = true;
  canvas.setAttribute("role", "img");
  const lifetime = new AbortController();
  let loading: { task: PDFDocumentLoadingTask; worker: PDFWorker; port: Worker } | undefined;
  let disposed = false;

  function stopLoading() {
    const active = loading;
    loading = undefined;
    if (!active) return;
    void active.task.destroy().catch(() => {}).finally(() => {
      active.worker.destroy();
      active.port.terminate();
    });
  }

  async function renderPage() {
    status.textContent = "Loading PDF…";
    retry.hidden = true;
    try {
      const [pdfjs, data] = await Promise.all([
        import("pdfjs-dist"),
        loadBytes ? loadBytes() : fetch(new URL(paperAsset, document.baseURI), { signal: lifetime.signal }).then(async response => {
          if (!response.ok) throw new Error(`PDF asset returned ${response.status}`);
          return new Uint8Array(await response.arrayBuffer());
        }),
      ]);
      if (disposed) return;
      const port = new Worker(new URL(workerAsset, document.baseURI), { type: "module" });
      const workerError = new Promise<never>((_, reject) => {
        port.addEventListener("error", () => reject(new Error("The PDF worker failed to load")), { once: true });
      });
      const worker = pdfjs.PDFWorker.create({ port });
      const task = pdfjs.getDocument({ data, worker, useSystemFonts: true, useWasm: false,
        standardFontDataUrl: new URL("standard_fonts/", document.baseURI).href });
      loading = { task, worker, port };
      const pdf = await Promise.race([task.promise, workerError]);
      const page = await pdf.getPage(1);
      if (disposed) return;
      const viewport = page.getViewport({ scale: 1.35 * window.devicePixelRatio });
      canvas.width = Math.ceil(viewport.width);
      canvas.height = Math.ceil(viewport.height);
      await page.render({ canvas, viewport }).promise;
      if (disposed) return;
      pageNumber.textContent = `1 / ${pdf.numPages}`;
      pageNumber.setAttribute("aria-label", `Page 1 of ${pdf.numPages}`);
      canvas.setAttribute("aria-label", `${node.title}, page 1 of ${pdf.numPages}`);
      canvas.hidden = false;
      message.hidden = true;
    } catch (error) {
      if (disposed) return;
      status.textContent = "Could not render the PDF.";
      retry.hidden = false;
      console.error("Workbench PDF render failed", error);
    } finally {
      // The canvas remains readable after releasing the document and worker.
      stopLoading();
    }
  }

  const retry = button("Retry", () => void renderPage());
  message.append(status, retry);
  reader.append(message, canvas);
  panel.append(toolbar, reader);
  void renderPage();
  return {
    element: panel,
    dispose() {
      disposed = true;
      lifetime.abort();
      stopLoading();
    },
  };
}

export function createMarkdownPanel(
  node: Extract<ForestNode, { kind: "markdown" }>,
  openNode: (id: string) => void,
): PanelContent {
  const panel = element("section", "wb-panel wb-markdown-panel");
  panel.setAttribute("aria-label", node.title);
  const toolbar = element("header", "wb-panel-bar");
  const actions = element("div", "wb-actions");
  actions.append(button("Open conversation", () => openNode(node.link.target)));
  toolbar.append(element("h2", "wb-bar-title", node.id), actions);
  const source = element("pre", "wb-markdown-source");
  source.append(element("code", undefined, markdown.trimEnd()));
  panel.append(toolbar, source);
  return { element: panel };
}

export function createChatPanel(
  node: Extract<ForestNode, { kind: "chat" }>,
  openNode: (id: string) => void,
): PanelContent {
  const panel = element("section", "wb-panel wb-chat-panel");
  panel.setAttribute("aria-label", node.title);
  const content = element("div", "wb-chat-content");
  const source = element("div", "wb-chat-source");
  const target = nodeById.get(node.link.target);
  const sourceLabel = target?.kind === "pdf" ? "Source PDF" : "Parent chat";
  source.append(
    button(sourceLabel, () => openNode(node.link.target), "wb-source-link"),
    element("blockquote", "wb-chat-excerpt", node.excerpt),
  );

  const question = element("div", "wb-chat-message wb-chat-question");
  question.append(element("h3", undefined, "You"), element("p", undefined, node.question));
  const answer = element("div", "wb-chat-message");
  answer.append(element("h3", undefined, "Sample answer"), element("p", undefined, node.answer));
  const branch = element("nav", "wb-branch-links");
  branch.setAttribute("aria-label", "Related research");
  for (const related of nodeById.values()) {
    if (related.kind === "pdf" || related.link.target !== node.id) continue;
    const label = related.kind === "chat" ? "Open branch conversation" : "Open cheat sheet";
    branch.append(button(label, () => openNode(related.id)));
  }

  content.append(element("h2", "wb-chat-title", node.title), source, question, answer);
  if (branch.childElementCount) content.append(branch);
  panel.append(content);
  return { element: panel };
}
