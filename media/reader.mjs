import { getDocument, PDFWorker, TextLayer } from "../node_modules/pdfjs-dist/build/pdf.mjs";
import { indexText, rangeFor, selectionAnchor } from "./anchor.mjs";
import { drawOcr, pageImage } from "./ocr-layer.mjs";
import { chooseExcerpt } from "./excerpt.mjs";

const vscode = acquireVsCodeApi();
const find = selector => document.querySelector(selector);
const viewport = find("#viewport");
const surface = find("#surface");
const textLayer = find(".textLayer");
const highlights = find("#highlights");
const canvas = find("canvas");
const ocrLayer = find("#ocr-layer");
const recognize = find("#ocr");
const pageInput = find("#page-number");
const zoom = find("#zoom");
const ask = find("#ask");
const choosePassage = find("#choose-passage");
const addNote = find("#add-note");
const bookmark = find("#bookmark");
const readingList = find("#reading-list");
const noteForm = find("#note-form");
const noteText = find("#note-text");
const choices = find("#mark-choices");
const status = find("#status");
const saved = vscode.getState() ?? {};
let pdf, revision, index, selection, focusedId, pendingJump;
let records = [];
let reading = [];
let writable = false;
let editedNote;
let pageNumber = 1;
let scale = 1;
let generation = 0;
let rendering = Promise.resolve();
const ocrPages = new Map();
let ocrAvailable = false;
let ocrId, recognizing;

function updateOcrButton() {
  choosePassage.disabled = !index?.text.trim();
  recognize.hidden = !ocrAvailable || !writable || !index || Boolean(index.text.trim());
  recognize.disabled = recognizing !== undefined;
}

function saveView() {
  if (index) vscode.setState({ revision, pageNumber, scale, focusedId, top: viewport.scrollTop, left: viewport.scrollLeft });
}

function button(label, handler) {
  const element = document.createElement("button");
  element.type = "button";
  element.textContent = label;
  element.addEventListener("click", handler);
  return element;
}

function editNote(anchor, item) {
  editedNote = { selection: anchor, id: item?.id };
  noteText.value = item?.text ?? "";
  find("#note-quote").textContent = anchor.quote;
  noteForm.hidden = false;
  noteText.focus();
}

function updateLibrary() {
  const marked = reading.some(item => item.kind === "bookmark" && item.source.pageIndex === pageNumber - 1);
  bookmark.disabled = !pdf || !writable;
  bookmark.setAttribute("aria-pressed", String(marked));
  bookmark.textContent = marked ? "Remove page bookmark" : "Bookmark page";
  addNote.disabled = !selection || !writable;
  updateOcrButton();
  const entries = [...reading].sort((a, b) => a.source.pageIndex - b.source.pageIndex);
  readingList.replaceChildren();
  if (!entries.length) {
    const empty = document.createElement("li");
    empty.textContent = "No saved bookmarks or notes for this PDF.";
    readingList.append(empty);
  }
  for (const item of entries) {
    const row = document.createElement("li");
    const page = item.source.pageIndex + 1;
    const label = item.kind === "note" ? "Page " + page + " · " + item.text : "Page " + page;
    row.append(button(label, () => {
      focusedId = item.id;
      pendingJump = undefined;
      void render(page, { jump: item.kind === "note" });
    }));
    if (item.kind === "note" && writable) {
      row.append(button("Edit note", () => editNote(item.source, item)));
      row.append(button("Delete note", () => vscode.postMessage({ type: "deleteNote", id: item.id })));
    }
    readingList.append(row);
  }
}

function openRecord(record) {
  focusedId = record.id;
  pendingJump = undefined;
  choices.hidden = true;
  drawMarks();
  saveView();
  if (record.note) {
    find("#saved-reading").open = true;
    if (writable) editNote(record.anchor, record.note);
  } else vscode.postMessage({ type: "open", id: record.id });
}

function drawMarks() {
  if (!index) return;
  const focusedMark = document.activeElement?.dataset.marker;
  highlights.replaceChildren();
  const box = surface.getBoundingClientRect();
  let unresolved = false;
  const visible = pendingJump?.anchor && !records.some(record => record.id === pendingJump.id)
    ? [...records, { id: pendingJump.id, anchor: pendingJump.anchor, question: pendingJump.anchor.quote }] : records;
  const groups = new Map();
  const notes = reading.filter(item => item.kind === "note")
    .map(note => ({ id: note.id, anchor: note.source, question: note.text, note }));
  for (const record of [...visible, ...notes]) {
    if (record.anchor.pageIndex !== pageNumber - 1) continue;
    const { start, end, quote } = record.anchor;
    const key = record.note ? record.id : JSON.stringify([record.anchor.ocrId, start, end, quote]);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(record);
  }
  for (const group of groups.values()) {
    const record = group[0];
    const active = group.some(entry => focusedId === entry.id);
    const range = ocrId === record.anchor.ocrId ? rangeFor(index, record.anchor) : undefined;
    if (!range) {
      if (active) unresolved = true;
      continue;
    }
    let first = true;
    for (const rect of range.getClientRects()) {
      if (!rect.width || !rect.height) continue;
      const mark = document.createElement(first ? "button" : "span");
      mark.className = active ? "mark active" : "mark";
      if (record.note) mark.classList.add("note-mark");
      Object.assign(mark.style, { top: rect.top - box.top + "px", left: rect.left - box.left + "px", width: rect.width + "px", height: rect.height + "px" });
      if (first) {
        mark.type = "button";
        mark.dataset.marker = record.id;
        mark.title = group.length > 1 ? group.length + " conversations at this passage" :
          (record.note ? "Open note: " : "Open conversation: ") + record.question;
        if (group.length > 1) mark.dataset.count = String(group.length);
        const unread = group.reduce((count, entry) => count + (entry.unread ?? 0), 0);
        if (unread) {
          mark.title += " · " + unread + " unread";
          mark.dataset.unread = unread + " unread";
        }
        mark.setAttribute("aria-label", mark.title);
        mark.addEventListener("click", () => {
          if (group.length === 1) return openRecord(record);
          choices.replaceChildren(...group.map(entry => button(entry.question, () => openRecord(entry))));
          choices.dataset.members = JSON.stringify(group.map(entry => entry.id));
          choices.append(button("Close", () => {
            choices.hidden = true;
            highlights.querySelector('[data-marker="' + CSS.escape(record.id) + '"]')?.focus();
          }));
          choices.hidden = false;
          choices.firstChild.focus();
        });
        first = false;
      }
      highlights.append(mark);
    }
  }
  if (focusedMark) highlights.querySelector('[data-marker="' + CSS.escape(focusedMark) + '"]')?.focus({ preventScroll: true });
  status.textContent = unresolved ? "The saved passage could not be located in this text revision."
    : ocrId ? "Text recognized by Windows OCR · " + ocrPages.get(pageNumber - 1).language
    : index.text.trim() ? "" : recognizing === pageNumber - 1 ? "Recognizing this page on this PC…" : "Text selection is unavailable on this page.";
}

function render(number, position = {}) {
  if (!pdf) return;
  const request = ++generation;
  pageNumber = Math.min(pdf.numPages, Math.max(1, Math.trunc(number) || 1));
  pageInput.value = pageNumber;
  find("#previous").disabled = pageNumber === 1;
  find("#next").disabled = pageNumber === pdf.numPages;
  selection = index = undefined;
  ocrId = undefined;
  ocrLayer.hidden = true;
  ocrLayer.replaceChildren();
  ask.disabled = true;
  choices.hidden = true;
  updateLibrary();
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
    const recognized = ocrPages.get(pageNumber - 1);
    if (!index.text.trim() && recognized) {
      drawOcr(ocrLayer, recognized, view);
      index = indexText(ocrLayer);
      ocrId = recognized.id;
    }
    updateOcrButton();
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
  if (data.type === "ocrPages" || data.type === "ocrPage") {
    const pages = data.type === "ocrPages" ? data.pages : [data.page];
    for (const page of pages) {
      if (revision === page.revision) ocrPages.set(page.pageIndex, page);
    }
    if (data.type === "ocrPages") ocrAvailable = data.available;
    if (data.page?.pageIndex === recognizing) recognizing = undefined;
    updateOcrButton();
    if (index && !index.text.trim() && ocrPages.has(pageNumber - 1)) {
      void render(pageNumber, { jump: Boolean(pendingJump), top: viewport.scrollTop, left: viewport.scrollLeft });
    }
  }
  if (data.type === "ocrError") {
    recognizing = undefined;
    updateOcrButton();
    if (data.pageIndex === pageNumber - 1) status.textContent = data.message;
  }
  if (data.type === "error") status.textContent = data.message;
  if (data.type === "pdf") openPdf(data).catch(error => { status.textContent = "Could not open this PDF. " + error.message; });
  if (data.type === "marks") {
    records = data.records;
    reading = data.reading ?? [];
    writable = data.writable;
    if (!choices.hidden && JSON.parse(choices.dataset.members).some(id => !records.some(record => record.id === id))) choices.hidden = true;
    updateLibrary();
    drawMarks();
  }
  if (data.type === "jump") {
    pendingJump = data;
    focusedId = data.id;
    if (pdf) void render(data.pageIndex + 1, { jump: true });
  }
});

document.addEventListener("selectionchange", () => {
  const anchor = selectionAnchor(index);
  if (anchor) selection = { ...anchor, pageIndex: pageNumber - 1, ...(ocrId ? { ocrId } : {}) };
  else if (document.activeElement !== ask && document.activeElement !== addNote) selection = undefined;
  ask.disabled = !selection;
  addNote.disabled = !selection || !writable;
});
ask.addEventListener("pointerdown", event => event.preventDefault());
choosePassage.addEventListener("click", async () => {
  const page = index;
  if (!page?.text.trim()) return;
  const picked = await chooseExcerpt([{ label: "Page " + pageNumber, text: page.text }], "Choose text on page " + pageNumber);
  if (!picked) return;
  if (index !== page) { status.textContent = "The page changed. Choose its text again."; return; }
  const { start, end, quote, prefix, suffix } = picked;
  selection = { start, end, quote, prefix, suffix, pageIndex: pageNumber - 1, ...(ocrId ? { ocrId } : {}) };
  const range = rangeFor(page, selection);
  if (!range) { status.textContent = "This selection could not be located on the page."; return; }
  const selected = window.getSelection();
  selected.removeAllRanges();
  selected.addRange(range);
  ask.disabled = addNote.disabled = !writable;
  if (writable) ask.focus();
});
recognize.addEventListener("click", async () => {
  if (recognize.hidden || recognize.disabled) return;
  const pageIndex = recognizing = pageNumber - 1;
  updateOcrButton();
  status.textContent = "Recognizing this page on this PC…";
  try {
    const image = await pageImage(await pdf.getPage(pageIndex + 1));
    vscode.postMessage({ type: "recognizePage", pageIndex, image });
  } catch {
    recognizing = undefined;
    updateOcrButton();
    if (pageIndex === pageNumber - 1) status.textContent = "Could not render the page image for OCR.";
  }
});
ask.addEventListener("click", () => { if (selection) vscode.postMessage({ type: "ask", selection }); });
addNote.addEventListener("pointerdown", event => event.preventDefault());
addNote.addEventListener("click", () => { if (selection) editNote(selection); });
noteForm.addEventListener("submit", event => {
  event.preventDefault();
  if (!noteText.value.trim() || !editedNote) return;
  vscode.postMessage({ type: "saveNote", ...editedNote, text: noteText.value });
  noteForm.hidden = true;
  editedNote = undefined;
  find("#saved-reading").open = true;
});
find("#cancel-note").addEventListener("click", () => { noteForm.hidden = true; editedNote = undefined; });
bookmark.addEventListener("click", () => vscode.postMessage({
  type: "bookmark", pageIndex: pageNumber - 1, enabled: bookmark.getAttribute("aria-pressed") !== "true"
}));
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
