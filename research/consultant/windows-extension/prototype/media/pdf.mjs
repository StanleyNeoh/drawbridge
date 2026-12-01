import { getDocument, PDFWorker, TextLayer } from "../node_modules/pdfjs-dist/build/pdf.mjs";
import { rangeFor, selectionAnchor } from "./anchor.mjs";

const vscode = acquireVsCodeApi();
const root = document.body;
const container = document.querySelector("#page");
const surface = document.querySelector("#surface");
const canvas = document.querySelector("canvas");
const text = document.querySelector(".textLayer");
const highlights = document.querySelector("#highlights");
const pageInput = document.querySelector("#page-number");
const zoom = document.querySelector("#zoom");
const ask = document.querySelector("#ask");
const status = document.querySelector("#status");
let pdf;
let pageNumber = 1;
let selection;
let records = [];
let focusedId;
let requestedPage;
let documentProperties;
let generation = 0;
let rendering = Promise.resolve();
let selectionReady = false;

function drawMarks() {
  highlights.replaceChildren();
  const box = surface.getBoundingClientRect();
  let unresolved = false;
  for (const record of records) {
    if (record.anchor.page !== pageNumber) continue;
    const range = rangeFor(text, record.anchor);
    if (!range) {
      unresolved ||= record.id === focusedId;
      continue;
    }
    let first = true;
    for (const rect of range.getClientRects()) {
      if (!rect.width || !rect.height) continue;
      const mark = document.createElement(first ? "button" : "span");
      mark.className = record.id === focusedId ? "mark active" : "mark";
      mark.style.setProperty("--x", (rect.x - box.x) + "px");
      mark.style.setProperty("--y", (rect.y - box.y) + "px");
      mark.style.setProperty("--width", rect.width + "px");
      mark.style.setProperty("--height", rect.height + "px");
      if (first) {
        mark.type = "button";
        const name = "Open conversation about " + record.question;
        mark.title = name;
        mark.setAttribute("aria-label", name);
        mark.addEventListener("click", () => send("open", { id: record.id }));
        first = false;
      }
      highlights.append(mark);
    }
  }
  status.textContent = unresolved
    ? "The saved passage could not be restored."
    : text.textContent.trim() ? "" : "Text selection is unavailable on this page.";
}

async function render(number, shouldScroll = false) {
  if (!pdf) return;
  const nextGeneration = ++generation;
  const selectedNumber = Math.max(1, Math.min(pdf.numPages, number));
  const scale = Number(zoom.value);
  ask.disabled = true;
  selectionReady = false;
  selection = undefined;
  const oldRender = rendering;
  rendering = oldRender.catch(() => {}).then(async () => {
    if (nextGeneration !== generation) return;
    pageNumber = selectedNumber;
    pageInput.value = pageNumber;
    vscode.setState({ pageNumber, scale, focusedId });
    const page = await pdf.getPage(pageNumber);
    const viewport = page.getViewport({ scale });
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.ceil(viewport.width * dpr);
    canvas.height = Math.ceil(viewport.height * dpr);
    surface.style.width = viewport.width + "px";
    surface.style.height = viewport.height + "px";
    surface.style.setProperty("--total-scale-factor", scale);
    canvas.style.width = viewport.width + "px";
    canvas.style.height = viewport.height + "px";
    text.replaceChildren();
    highlights.replaceChildren();
    const task = page.render({ canvas, viewport, transform: [dpr, 0, 0, dpr, 0, 0] });
    const layer = new TextLayer({ textContentSource: page.streamTextContent(), container: text, viewport });
    await Promise.all([task.promise, layer.render()]);
    if (nextGeneration !== generation) return;
    selectionReady = true;
    drawMarks();
    if (shouldScroll) (highlights.querySelector(".active") || container).scrollIntoView({ block: "center" });
  });
  try {
    await rendering;
  } catch (error) {
    status.textContent = error.message;
  }
}

async function initialize(bytes, metadata) {
  documentProperties = metadata;
  try {
    const moduleSource = await fetch(root.dataset.worker);
    if (!moduleSource.ok) throw new Error("Unable to load the bundled PDF worker");
    const blob = new Blob([await moduleSource.arrayBuffer()], { type: "text/javascript" });
    const url = URL.createObjectURL(blob);
    try {
      const worker = new PDFWorker({ port: new Worker(url, { type: "module" }) });
      pdf = await getDocument({
        data: new Uint8Array(bytes),
        worker,
        cMapUrl: root.dataset.cmaps,
        standardFontDataUrl: root.dataset.fonts,
        wasmUrl: root.dataset.wasm,
        iccUrl: root.dataset.icc
      }).promise;
    } finally {
      URL.revokeObjectURL(url);
    }
    pageInput.max = pdf.numPages;
    document.querySelector("#page-count").textContent = "/ " + pdf.numPages;
    const saved = vscode.getState();
    if (saved) {
      zoom.value = saved.scale;
      focusedId ??= saved.focusedId;
    }
    await render(requestedPage ?? saved?.pageNumber ?? 1, Boolean(focusedId));
  } catch (error) {
    status.textContent = error.message;
  }
}

function send(type, fields = {}) {
  vscode.postMessage({ type, ...fields });
}

window.addEventListener("message", event => {
  const message = event.data;
  if (message.type === "pdf") void initialize(message.bytes, message.document);
  if (message.type === "records") {
    records = message.records;
    if (pdf) void rendering.then(drawMarks).catch(() => {});
  }
  if (message.type === "jump") {
    focusedId = message.id;
    requestedPage = message.page;
    if (pdf) void render(requestedPage, true);
    send("jumpReceived", { id: focusedId });
  }
});

document.addEventListener("selectionchange", () => {
  selection = selectionAnchor(text);
  ask.disabled = !selection || !documentProperties || !selectionReady;
});
ask.addEventListener("pointerdown", event => event.preventDefault());
ask.addEventListener("click", () => {
  if (ask.disabled) return;
  send("ask", { anchor: { ...selection, page: pageNumber } });
});
function navigate(number) {
  focusedId = undefined;
  requestedPage = undefined;
  void render(number);
}
document.querySelector("#previous").addEventListener("click", () => navigate(pageNumber - 1));
document.querySelector("#next").addEventListener("click", () => navigate(pageNumber + 1));
pageInput.addEventListener("change", () => navigate(Number(pageInput.value) || pageNumber));
zoom.addEventListener("change", () => { void render(pageNumber, Boolean(focusedId)); });
send("ready");
