import { getDocument, PDFWorker, TextLayer } from "../node_modules/pdfjs-dist/build/pdf.mjs";
import { indexText, rangeFor, selectionAnchor } from "./anchor.mjs";

const vscode = acquireVsCodeApi();
const find = selector => document.querySelector(selector);
const viewport = find("#viewport");
const surface = find("#surface");
const textLayer = find(".textLayer");
const highlights = find("#highlights");
const canvas = find("canvas");
const pageInput = find("#page-number");
const zoom = find("#zoom");
const ask = find("#ask");
const status = find("#status");
const saved = vscode.getState() ?? {};
let pdf, revision, index, selection, focusedId, pendingJump;
let records = [];
let pageNumber = 1;
let scale = 1;
let generation = 0;
let rendering = Promise.resolve();

function saveView() {
  if (index) vscode.setState({ revision, pageNumber, scale, focusedId, top: viewport.scrollTop, left: viewport.scrollLeft });
}

function drawMarks() {
  if (!index) return;
  highlights.replaceChildren();
  const box = surface.getBoundingClientRect();
  let unresolved = false;
  const visible = pendingJump?.anchor && !records.some(record => record.id === pendingJump.id)
    ? [...records, { id: pendingJump.id, anchor: pendingJump.anchor, question: pendingJump.anchor.quote }] : records;
  for (const record of visible) {
    if (record.anchor.pageIndex !== pageNumber - 1) continue;
    const range = rangeFor(index, record.anchor);
    if (!range) {
      if (focusedId === record.id) unresolved = true;
      continue;
    }
    let first = true;
    for (const rect of range.getClientRects()) {
      if (!rect.width || !rect.height) continue;
      const mark = document.createElement(first ? "button" : "span");
      mark.className = record.id === focusedId ? "mark active" : "mark";
      Object.assign(mark.style, { top: rect.top - box.top + "px", left: rect.left - box.left + "px", width: rect.width + "px", height: rect.height + "px" });
      if (first) {
        mark.type = "button";
        mark.title = "Open conversation: " + record.question;
        mark.setAttribute("aria-label", mark.title);
        mark.addEventListener("click", () => vscode.postMessage({ type: "open", id: record.id }));
        first = false;
      }
      highlights.append(mark);
    }
  }
  status.textContent = unresolved ? "The saved passage could not be located on this page."
    : index.text.trim() ? "" : "Text selection is unavailable on this page.";
}

function render(number, position = {}) {
  if (!pdf) return;
  const request = ++generation;
  pageNumber = Math.min(pdf.numPages, Math.max(1, Math.trunc(number) || 1));
  pageInput.value = pageNumber;
  find("#previous").disabled = pageNumber === 1;
  find("#next").disabled = pageNumber === pdf.numPages;
  selection = index = undefined;
  ask.disabled = true;
  status.textContent = "Rendering page " + pageNumber + "…";
  highlights.replaceChildren();
  rendering = rendering.then(async () => {
    if (request !== generation) return;
    const page = await pdf.getPage(pageNumber);
    if (request !== generation) return;
    const view = page.getViewport({ scale });
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.ceil(view.width * dpr);
    canvas.height = Math.ceil(view.height * dpr);
    canvas.style.width = surface.style.width = view.width + "px";
    canvas.style.height = surface.style.height = view.height + "px";
    surface.style.setProperty("--total-scale-factor", scale * page.userUnit);
    textLayer.replaceChildren();
    const paint = page.render({ canvas, viewport: view, transform: [dpr, 0, 0, dpr, 0, 0] });
    const layer = new TextLayer({ textContentSource: page.streamTextContent(), container: textLayer, viewport: view });
    // Both tasks must release this page's canvas and layer before a newer render uses them.
    const results = await Promise.allSettled([paint.promise, layer.render()]);
    if (request !== generation) return;
    if (results[0].status === "rejected") throw results[0].reason;
    if (results[1].status === "rejected") {
      textLayer.replaceChildren();
      status.textContent = "The text layer could not be loaded on this page.";
      return;
    }
    index = indexText(textLayer);
    drawMarks();
    if (position.jump) {
      highlights.querySelector(".active")?.scrollIntoView({ block: "center", inline: "nearest" });
      vscode.postMessage({ type: "jumped", id: focusedId });
    } else {
      viewport.scrollTo(position.left ?? 0, position.top ?? 0);
    }
    saveView();
  }).catch(error => {
    if (request === generation) status.textContent = "Could not render this page. " + error.message;
  });
  return rendering;
}

async function openPdf(message) {
  revision = message.revision;
  const assets = document.body.dataset;
  const response = await fetch(assets.worker);
  if (!response.ok) throw new Error("The bundled PDF worker could not be loaded.");
  const url = URL.createObjectURL(new Blob([await response.arrayBuffer()], { type: "text/javascript" }));
  try {
    const worker = new PDFWorker({ port: new Worker(url, { type: "module" }) });
    pdf = await getDocument({
      data: new Uint8Array(message.bytes), worker, cMapUrl: assets.cmaps, standardFontDataUrl: assets.fonts,
      wasmUrl: assets.wasm, iccUrl: assets.icc
    }).promise;
  } finally {
    URL.revokeObjectURL(url);
  }
  const prior = saved.revision === revision ? saved : {};
  const option = [...zoom.options].find(item => Number(item.value) === prior.scale);
  if (option) zoom.value = option.value;
  scale = Number(zoom.value);
  zoom.disabled = pageInput.disabled = false;
  pageInput.max = pdf.numPages;
  find("#page-count").textContent = "/ " + pdf.numPages;
  focusedId = pendingJump?.id ?? prior.focusedId;
  await render(pendingJump ? pendingJump.pageIndex + 1 : prior.pageNumber ?? 1, pendingJump ? { jump: true } : prior);
}

window.addEventListener("message", ({ data }) => {
  if (data.type === "error") status.textContent = data.message;
  if (data.type === "pdf") openPdf(data).catch(error => { status.textContent = "Could not open this PDF. " + error.message; });
  if (data.type === "marks") { records = data.records; drawMarks(); }
  if (data.type === "jump") {
    pendingJump = data;
    focusedId = data.id;
    if (pdf) void render(data.pageIndex + 1, { jump: true });
  }
});

document.addEventListener("selectionchange", () => {
  const anchor = selectionAnchor(index);
  if (anchor) selection = { ...anchor, pageIndex: pageNumber - 1 };
  else if (document.activeElement !== ask) selection = undefined;
  ask.disabled = !selection;
});
ask.addEventListener("pointerdown", event => event.preventDefault());
ask.addEventListener("click", () => { if (selection) vscode.postMessage({ type: "ask", selection }); });
function navigate(number) {
  focusedId = pendingJump = undefined;
  void render(number);
}
find("#previous").addEventListener("click", () => navigate(pageNumber - 1));
find("#next").addEventListener("click", () => navigate(pageNumber + 1));
pageInput.addEventListener("change", () => navigate(Number(pageInput.value) || pageNumber));
zoom.addEventListener("change", () => {
  const ratio = Number(zoom.value) / scale;
  scale = Number(zoom.value);
  void render(pageNumber, { left: viewport.scrollLeft * ratio, top: viewport.scrollTop * ratio });
});
viewport.addEventListener("scroll", saveView, { passive: true });
vscode.postMessage({ type: "ready" });
