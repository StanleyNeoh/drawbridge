import workerAsset from "pdfjs-dist/build/pdf.worker.mjs" with { type: "file" };
import type { PDFDocumentLoadingTask, PDFDocumentProxy, PDFWorker } from "pdfjs-dist/types/src/display/api";
import { parseUuid, type PdfTextAnchorV1, type PdfRegionAnchorV1, type ResourceRecord } from "../shared/forest-contracts";
import { button, element } from "./elements";
import { exactRange, selectedQuote } from "./selection";

export type PdfAnchor = PdfTextAnchorV1 | PdfRegionAnchorV1;
export type ReaderState = { page: number; zoom: number; bookmarks: number[] };
export type ReaderMark = { id: string; label: string; anchor: PdfAnchor; unread?:boolean; open(): void };
type Selection = { anchor: PdfAnchor; capture?: Blob };

interface ReaderOptions {
  file: ResourceRecord;
  load(): Promise<{ resource: ResourceRecord; content: string | Uint8Array }>;
  saved?: ReaderState;
  save(state: ReaderState): void;
  ask(selection?: Selection): Promise<void>;
  explain(selection: Selection): Promise<void>;
  note(selection: Selection): Promise<void>;
  highlight(selection:Selection): Promise<void>;
  marks(): ReaderMark[];
}

export function createReader(options: ReaderOptions) {
  let revision = options.file.revision;
  const source = { kind: "pdf" as const, resourceId: options.file.resourceId, relativePath: options.file.relativePath };
  const panel = element("section", "wb-panel wb-paper-panel");
  panel.setAttribute("aria-label", options.file.relativePath);
  const bar = element("header", "wb-panel-bar wb-reader-bar");
  const current = element("input");
  current.type = "number"; current.min = "1"; current.value = "1";
  current.setAttribute("aria-label", "Page number");
  const count = element("span", "wb-page-number");
  const zoom = element("select");
  zoom.setAttribute("aria-label", "Zoom");
  const scales = [0.5, 0.75, 1, 1.25, 1.5, 2, 3];
  for (const scale of scales) zoom.add(new Option(scale * 100 + "%", String(scale)));
  let page = Math.max(1, Math.trunc(options.saved?.page || 1));
  let scale = scales.includes(options.saved?.zoom ?? 0) ? options.saved!.zoom : 1;
  zoom.value = String(scale);
  const bookmarks = new Set((Array.isArray(options.saved?.bookmarks) ? options.saved.bookmarks : []).filter(Number.isSafeInteger));
  const list = element("select");
  list.setAttribute("aria-label", "Bookmarked pages");
  const scroll = element("div", "wb-paper-reader wb-reader-scroll");
  const surface = element("div", "wb-reader-page");
  let canvas = element("canvas");
  canvas.setAttribute("aria-label", "PDF page");
  let layer = element("div", "wb-text-layer");
  const marks = element("div", "wb-reader-marks");
  surface.append(canvas, layer, marks);
  scroll.append(surface);
  const status = element("p", "wb-reader-status");
  status.setAttribute("role", "status");
  let pdf: PDFDocumentProxy | undefined;
  let task: PDFDocumentLoadingTask | undefined;
  let worker: PDFWorker | undefined;
  let port: Worker | undefined;
  let disposed = false;
  let generation = 0;
  let selected: Selection | undefined;
  let requested: PdfAnchor | undefined;
  let rendered = false;
  let regionMode = false;
  let draftStart: { x: number; y: number; id: number } | undefined;
  let regionBox: HTMLElement | undefined;
  function say(message: string) { status.textContent = message; status.hidden = !message; }
  function save() { options.save({ page, zoom: scale, bookmarks: [...bookmarks] }); }
  function icon(label: string, glyph: string, fn: () => void) {
    const control = button(glyph, fn);
    control.setAttribute("aria-label", label);
    control.title = label;
    return control;
  }
  const prev = icon("Previous page", "‹", () => go(page - 1));
  const next = icon("Next page", "›", () => go(page + 1));
  const bookmark = icon("Bookmark page", "☆", () => {
    if (bookmarks.has(page)) bookmarks.delete(page); else bookmarks.add(page);
    bookmarkControls(); save();
  });
  function bookmarkControls() {
    bookmark.setAttribute("aria-pressed", String(bookmarks.has(page)));
    bookmark.textContent = bookmarks.has(page) ? "★" : "☆";
    list.replaceChildren(new Option("Bookmarks", ""));
    for (const n of [...bookmarks].sort((a,b) => a-b)) list.add(new Option("Page " + n, String(n)));
    list.hidden = !bookmarks.size;
  }
  const region = button("Select region", () => {
    regionMode = !regionMode;
    surface.classList.toggle("wb-select-region", regionMode);
    region.setAttribute("aria-pressed", String(regionMode));
    if (regionMode) say("Drag across the page to select an image region.");
  });
  region.setAttribute("aria-pressed", "false");
  function run(action: () => Promise<void>) {
    void action().catch(reason => { if (!disposed) say(reason instanceof Error ? reason.message : String(reason)); });
  }
  const ask = button("Ask about source", () => run(() => options.ask(selected)));
  const explain = button("Explain this", () => { if (selected) run(() => options.explain(selected!)); });
  const note = button("Add note", () => { if (selected) run(() => options.note(selected!)); });
  const highlight = button("Highlight", () => { if (selected) run(() => options.highlight(selected!)); });
  highlight.disabled = true;
  note.disabled = true;
  for (const control of [ask, note,highlight,explain]) control.addEventListener("pointerdown", event => event.preventDefault());
  const passageActions = element("div","wb-actions");
  passageActions.hidden = true;
  passageActions.append(explain,note,highlight);
  bar.append(prev, current, count, next, zoom, bookmark, list, region, ask,passageActions);
  panel.append(bar, status, scroll);
  list.addEventListener("change", () => { if (list.value) go(Number(list.value)); list.value = ""; });
  current.addEventListener("change", () => go(current.valueAsNumber));
  zoom.addEventListener("change", () => { scale = Number(zoom.value); save(); void render(); });
  function go(number: number) {
    if (!pdf) return;
    const n = Math.min(pdf.numPages, Math.max(1, Math.round(number) || 1));
    if (n !== page) { selected = undefined; requested = undefined; }
    page = n; save(); void render();
  }
  function putMark(rect: { x:number; y:number; width:number; height:number }, entry?: ReaderMark) {
    const node = entry ? button("", entry.open, "wb-reader-mark") : element("span", "wb-reader-mark wb-active-mark");
    if (entry) {
      node.title = entry.label; node.setAttribute("aria-label", entry.label); node.toggleAttribute("data-unread",!!entry.unread);
      if(entry.unread) node.setAttribute("aria-description","Unread answer");
      const position = entry.anchor.kind === "pdf-text" ? entry.anchor.text.from : Math.round(entry.anchor.region.y*100);
      node.style.setProperty("--mark-hue",String((position * 47) % 360));
    }
    Object.assign(node.style,{ left: rect.x + "px", top: rect.y + "px", width: rect.width + "px", height: rect.height + "px" });
    marks.append(node);
    return node;
  }
  function paint(anchor: PdfAnchor, entry?: ReaderMark) {
    if (anchor.revision !== revision || anchor.pageIndex !== page - 1 || !rendered) return;
    const box = surface.getBoundingClientRect();
    if (anchor.kind === "pdf-region") {
      const r = anchor.region;
      return putMark({ x: r.x * box.width, y: r.y * box.height, width: r.width * box.width, height: r.height * box.height }, entry);
    }
    let first: HTMLElement | undefined;
    const range = exactRange(layer, anchor.text);
    for (const rect of range?.getClientRects() ?? []) {
      if (!rect.width || !rect.height) continue;
      const mark = putMark({ x: rect.left - box.left, y: rect.top - box.top, width: rect.width, height: rect.height }, first ? undefined : entry);
      first ??= mark;
    }
    return first;
  }
  function draw(jump = false) {
    marks.replaceChildren();
    for (const entry of options.marks()) paint(entry.anchor, entry);
    if (selected) paint(selected.anchor);
    if (requested && rendered) {
      const highlighted = paint(requested);
      if (!highlighted) say("The saved passage could not be located in this revision.");
      if (jump) highlighted?.scrollIntoView({ block: "nearest", inline: "center" });
    }
  }
  function listenSelection() {
    if (disposed || !rendered || regionMode) return;
    const text = selectedQuote(layer);
    if (!text) return;
    selected = { anchor: { version: 1, kind: "pdf-text", source, revision, pageIndex: page - 1, extractionVersion: "pdfjs-textlayer-v1", text } };
    requested = undefined; passageActions.hidden = false; highlight.disabled = note.disabled = false; draw();
  }
  document.addEventListener("selectionchange", listenSelection);
  function normalized(event: PointerEvent) {
    const rect = surface.getBoundingClientRect();
    return { x: Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width)), y: Math.max(0, Math.min(1, (event.clientY - rect.top) / rect.height)) };
  }
  function rectangle(event: PointerEvent) {
    const end = normalized(event), start = draftStart!;
    return { x: Math.min(start.x,end.x), y: Math.min(start.y,end.y), width: Math.abs(end.x - start.x), height: Math.abs(end.y - start.y) };
  }
  surface.addEventListener("pointerdown", event => {
    if (!rendered || !regionMode || event.button !== 0) return;
    event.preventDefault(); surface.setPointerCapture(event.pointerId);
    draftStart = { ...normalized(event), id: event.pointerId };
    regionBox = element("span", "wb-region-box"); surface.append(regionBox);
  });
  surface.addEventListener("pointermove", event => {
    if (event.pointerId !== draftStart?.id || !regionBox) return;
    const r = rectangle(event);
    Object.assign(regionBox.style, { left: r.x*100+"%", top:r.y*100+"%", width:r.width*100+"%", height:r.height*100+"%" });
  });
  function stopDrag() { draftStart = undefined; regionBox?.remove(); regionBox = undefined; }
  surface.addEventListener("pointercancel", stopDrag);
  surface.addEventListener("pointerup", async event => {
    if (event.pointerId !== draftStart?.id) return;
    const bounds = rectangle(event); stopDrag();
    if (bounds.width * canvas.width < 2 || bounds.height * canvas.height < 2) return;
    const captured = generation;
    const clip = element("canvas");
    const width = canvas.width * bounds.width, height = canvas.height * bounds.height;
    const downscale = Math.min(1, 1800/Math.max(width,height));
    clip.width = Math.max(1, Math.round(width*downscale)); clip.height = Math.max(1, Math.round(height*downscale));
    clip.getContext("2d")!.drawImage(canvas, canvas.width*bounds.x, canvas.height*bounds.y, width,height, 0,0,clip.width,clip.height);
    const capture = await new Promise<Blob | null>(resolve => clip.toBlob(resolve,"image/png"));
    if (!capture || disposed || captured !== generation) return;
    selected = { anchor: { version: 1, kind: "pdf-region", source, revision, pageIndex: page-1, region: bounds, screenshotId: parseUuid(crypto.randomUUID()) }, capture };
    requested = undefined; passageActions.hidden = false; highlight.disabled = note.disabled = false; regionMode = false;
    surface.classList.remove("wb-select-region"); region.setAttribute("aria-pressed","false");
    say("Image region selected."); draw();
  });

  async function render() {
    if (!pdf) return;
    const ticket = ++generation;
    const number = page;
    const renderScale = scale;
    rendered = false; passageActions.hidden = true; highlight.disabled = note.disabled = true; ask.disabled = true; stopDrag();
    say("Loading page…"); current.value = String(number); count.textContent = "/ " + pdf.numPages;
    prev.disabled = number <= 1; next.disabled = number >= pdf.numPages; bookmarkControls();
    try {
      const [sourcePage, pdfjs] = await Promise.all([pdf.getPage(number), import("pdfjs-dist")]);
      if (disposed || ticket !== generation) return;
      const vp = sourcePage.getViewport({ scale: renderScale });
      const dpr = Math.min(window.devicePixelRatio || 1, 4096 / Math.max(vp.width, vp.height));
      const nextCanvas = element("canvas"); const nextLayer = element("div", "wb-text-layer");
      nextCanvas.setAttribute("role", "img"); nextCanvas.setAttribute("aria-label", source.relativePath + ", page " + number);
      nextCanvas.width = Math.ceil(vp.width*dpr); nextCanvas.height = Math.ceil(vp.height*dpr);
      surface.style.width = vp.width + "px"; surface.style.height = vp.height + "px";
      surface.style.setProperty("--total-scale-factor", String(renderScale * sourcePage.userUnit));
      surface.replaceChildren(nextCanvas, nextLayer, marks); marks.replaceChildren();
      const text = new pdfjs.TextLayer({ textContentSource: sourcePage.streamTextContent(), container: nextLayer, viewport: vp });
      await Promise.all([sourcePage.render({canvas: nextCanvas, viewport: vp, transform:[dpr,0,0,dpr,0,0]}).promise, text.render()]);
      if (disposed || ticket !== generation) return;
      canvas = nextCanvas; layer = nextLayer; rendered = true; ask.disabled = false; passageActions.hidden = !selected; highlight.disabled = note.disabled = !selected;
      listenSelection();
      say(layer.textContent.trim() ? "" : "This page has no selectable text. Select an image region to ask or add a note.");
      draw(!!requested);
    } catch (error) { if (!disposed && ticket === generation) say("Could not render page. " + String(error)); }
  }

  async function load() {
    say("Opening PDF…"); ask.disabled = true; bookmarkControls();
    try {
      const [pdfjs, data] = await Promise.all([import("pdfjs-dist"), options.load()]);
      if (disposed) return;
      if (typeof data.content === "string") throw new Error("Expected PDF bytes");
      revision = data.resource.revision;
      port = new Worker(new URL(workerAsset, document.baseURI), { type: "module" });
      const failed = new Promise<never>((_, reject) => port!.addEventListener("error", () => reject(new Error("The PDF worker failed to load.")), { once: true }));
      worker = pdfjs.PDFWorker.create({ port });
      task = pdfjs.getDocument({ data: new Uint8Array(data.content), worker, useSystemFonts: true, useWasm: false });
      pdf = await Promise.race([task.promise, failed]);
      if (disposed) return;
      page = Math.max(1, Math.min(page,pdf.numPages)); current.max = String(pdf.numPages);
      await render();
    } catch (error) { if (!disposed) say("Could not open PDF. " + String(error)); }
  }
  void load();
  return { element: panel, draw, jump(anchor: PdfAnchor) {
    selected = undefined; requested = anchor; page = anchor.pageIndex + 1; save(); void render();
  }, dispose() {
    disposed = true; generation++;
    document.removeEventListener("selectionchange", listenSelection);
    const release = () => { worker?.destroy(); port?.terminate(); };
    if (task) void task.destroy().catch(() => {}).finally(release); else release();
  }};
}
