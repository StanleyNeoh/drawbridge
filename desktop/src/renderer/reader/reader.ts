import workerAsset from "pdfjs-dist/build/pdf.worker.mjs" with { type: "file" };
import type { PDFDocumentLoadingTask, PDFDocumentProxy, PDFWorker } from "pdfjs-dist/types/src/display/api";
import { parseUuid, type PdfTextAnchorV1, type PdfRegionAnchorV1, type ResourceRecord } from "../../shared/forest-contracts";
import { button, element, iconButton, labelIconButton, setButtonIcon } from "../workbench/elements";
import { exactRange, selectedQuote } from "../workbench/selection";
import { passageHover } from "../workbench/passage-hover";
import { passageActions, passageKeyboard } from "../workbench/passage-actions";
import { contextKey } from "../workbench/context-menu";
import { evidencePulseDuration } from "../workbench/evidence-pulse";
import { watchPanelDocument } from "../workbench/panel-document";

export type PdfAnchor = PdfTextAnchorV1 | PdfRegionAnchorV1;
type WheelMode = "scroll" | "pages";
export type ReaderState = { page: number; zoom: number; bookmarks: number[]; wheelMode?: WheelMode };
export type ReaderMark = { id: string; label: string; anchor: PdfAnchor; unread?:boolean; open(): void };
type Selection = { anchor: PdfAnchor; capture?: Blob };

interface ReaderOptions {
  file: ResourceRecord;
  load(): Promise<{ resource: ResourceRecord; content: string | Uint8Array }>;
  saved?: ReaderState;
  save(state: ReaderState): void;
  ask(selection?: Selection): Promise<void>;
  explain(selection: Selection, question: string): Promise<void>;
  note(selection: Selection, body: string): Promise<void>;
  marks(): ReaderMark[];
  previewText?(anchor: PdfAnchor): string;
  removePassage?(anchor:PdfAnchor):void;
}

export function createReader(options: ReaderOptions) {
  let revision = options.file.revision;
  const source = { kind: "pdf" as const, resourceId: options.file.resourceId, relativePath: options.file.relativePath };
  const panel = element("section", "wb-panel wb-paper-panel");
  const preview = passageHover(panel);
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
  const wheelMode = element("select");
  wheelMode.setAttribute("aria-label", "Mouse wheel behavior");
  wheelMode.add(new Option("Scroll page", "scroll"));
  wheelMode.add(new Option("Turn pages", "pages"));
  wheelMode.value = options.saved?.wheelMode === "pages" ? "pages" : "scroll";
  const bookmarks = new Set((Array.isArray(options.saved?.bookmarks) ? options.saved.bookmarks : []).filter(Number.isSafeInteger));
  const list = element("select");
  list.setAttribute("aria-label", "Bookmarked pages");
  const scroll = element("div", "wb-paper-reader wb-reader-scroll");
  const surface = element("div", "wb-reader-page");
  surface.tabIndex = -1;
  let canvas = element("canvas");
  canvas.setAttribute("aria-label", "PDF page");
  let layer = element("div", "wb-text-layer");
  const marks = element("div", "wb-reader-marks");
  const markedAnchors = new WeakMap<Element,PdfAnchor>();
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
  let pulseStarted = 0;
  let pulseTimer: ReturnType<typeof setTimeout> | undefined;
  let rendered = false;
  let regionMode = false;
  let draftStart: { x: number; y: number; id: number } | undefined;
  let regionBox: HTMLElement | undefined;
  function say(message: string) { status.textContent = message; status.hidden = !message; }
  function save() { options.save({ page, zoom: scale, bookmarks: [...bookmarks], wheelMode: wheelMode.value as WheelMode }); }
  const prev = iconButton("Previous page", "previous", () => go(page - 1));
  const next = iconButton("Next page", "next", () => go(page + 1));
  const bookmark = iconButton("Bookmark page", "bookmark", () => {
    if (bookmarks.has(page)) bookmarks.delete(page); else bookmarks.add(page);
    bookmarkControls(); save();
  });
  function bookmarkControls() {
    const bookmarked = bookmarks.has(page);
    bookmark.setAttribute("aria-pressed", String(bookmarked));
    labelIconButton(bookmark, "Bookmark page", bookmarked ? "Remove page bookmark" : "Bookmark page");
    setButtonIcon(bookmark, bookmarked ? "bookmark-remove" : "bookmark");
    list.replaceChildren(new Option("Bookmarks", ""));
    for (const n of [...bookmarks].sort((a,b) => a-b)) list.add(new Option("Page " + n, String(n)));
    list.hidden = !bookmarks.size;
  }
  const region = iconButton("Select region", "region", () => {
    setRegionMode(!regionMode);
    if (regionMode) say("Drag across the page to select an image region.");
  });
  region.setAttribute("aria-pressed", "false");
  function setRegionMode(selecting: boolean) {
    regionMode = selecting;
    surface.classList.toggle("wb-select-region", selecting);
    region.setAttribute("aria-pressed", String(selecting));
    labelIconButton(region, "Select region", selecting ? "Exit region selection" : "Select region");
  }
  function run(action: () => Promise<void>) {
    void action().catch(reason => { if (!disposed) say(reason instanceof Error ? reason.message : String(reason)); });
  }
  const ask = iconButton("Ask about source", "message", () => run(() => options.ask(selected)));
  ask.addEventListener("pointerdown", event => event.preventDefault());
  bar.append(prev, current, count, next, zoom, bookmark, list, region, ask, wheelMode);
  surface.addEventListener("contextmenu", event => {
    if (event.defaultPrevented) return;
    const saved = event.target instanceof Element ? markedAnchors.get(event.target) : undefined;
    if (!rendered) return;
    const active = Array.from(marks.querySelectorAll(".wb-active-mark")).map(node => node.getBoundingClientRect());
    const keyboard = !event.clientX && !event.clientY;
    const inside = keyboard || active.some(rect => rect.left <= event.clientX && rect.right >= event.clientX &&
      rect.top <= event.clientY && rect.bottom >= event.clientY);
    const target = selected && inside ? selected : saved ? {anchor:saved} : undefined;
    if (!target) return;
    event.preventDefault(); preview.hide();
    passageActions(panel, keyboard ? active[0]?.left ?? 0 : event.clientX, keyboard ? active[0]?.bottom ?? 0 : event.clientY, {
      note: body => options.note(target, body),
      explain: question => options.explain(target, question),
      more: saved && options.removePassage ? [{label:"Delete passage",run:()=>options.removePassage!(saved)}] : [],
    });
  });
  panel.addEventListener("keydown", event => {
    if (event.defaultPrevented || !contextKey(event) || selected?.anchor.kind !== "pdf-region" ||
      (event.target !== surface && event.target !== region)) return;
    event.preventDefault();
    surface.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
  });
  panel.append(bar, status, scroll);
  list.addEventListener("change", () => { if (list.value) go(Number(list.value)); list.value = ""; });
  current.addEventListener("change", () => go(current.valueAsNumber));
  zoom.addEventListener("change", () => setZoom(Number(zoom.value)));
  wheelMode.addEventListener("change", save);
  let wheelDelta = 0;
  let lastWheel = 0;
  let lastWheelZoom = false;
  scroll.addEventListener("wheel", event => {
    const zooming = event.ctrlKey;
    if (!event.deltaY || (!zooming && (wheelMode.value !== "pages" || event.shiftKey || event.altKey || event.metaKey))) return;
    event.preventDefault();
    if (!pdf) return;
    const delta = event.deltaY * (event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16 : event.deltaMode === WheelEvent.DOM_DELTA_PAGE ? scroll.clientHeight : 1);
    if (event.timeStamp - lastWheel > 150 || zooming !== lastWheelZoom || Math.sign(delta) !== Math.sign(wheelDelta)) wheelDelta = 0;
    lastWheel = event.timeStamp;
    lastWheelZoom = zooming;
    wheelDelta += delta;
    if (Math.abs(wheelDelta) < 40) return;
    wheelDelta = 0;
    const direction = Math.sign(delta);
    if (zooming) {
      const step = Math.max(0, Math.min(scales.length - 1, scales.indexOf(scale) - direction));
      setZoom(scales[step]);
    } else if (page + direction >= 1 && page + direction <= pdf.numPages) {
      go(page + direction);
    }
  }, { passive: false });
  function setZoom(value: number) {
    if (value === scale) return;
    scale = value;
    zoom.value = String(scale);
    save(); void render();
  }
  function go(number: number) {
    if (!pdf) return;
    const n = Math.min(pdf.numPages, Math.max(1, Math.round(number) || 1));
    if (n !== page) { selected = undefined; requested = undefined; scroll.scrollTo(0, 0); }
    page = n; save(); void render();
  }
  function putMark(rect: { x:number; y:number; width:number; height:number }, entry?: ReaderMark) {
    const node = entry ? button("", entry.open, "wb-reader-mark") : element("span", "wb-reader-mark wb-active-mark");
    if (entry) {
      node.setAttribute("aria-label", entry.label); node.toggleAttribute("data-unread",!!entry.unread);
      node.addEventListener("pointerenter", event => preview.show(options.previewText?.(entry.anchor) || entry.label, event.clientX, event.clientY));
      node.addEventListener("pointerleave", preview.hide);
      markedAnchors.set(node,entry.anchor);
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
      const mark = putMark({ x: rect.left - box.left, y: rect.top - box.top, width: rect.width, height: rect.height }, entry);
      if (entry && first) mark.tabIndex = -1;
      first ??= mark;
    }
    return first;
  }
  function draw(jump = false) {
    marks.replaceChildren();
    for (const entry of options.marks()) paint(entry.anchor, entry);
    if (selected) paint(selected.anchor);
    if (requested && rendered) {
      const start = marks.childElementCount;
      const highlighted = paint(requested);
      if (!highlighted) say("The saved passage could not be located in this revision.");
      if (jump) highlighted?.scrollIntoView({ block: "nearest", inline: "center" });
      if (pulseStarted) for (const mark of Array.from(marks.children).slice(start)) {
        if (!(mark instanceof HTMLElement)) continue;
        mark.classList.add("wb-region-pulsing");
        mark.style.animationDelay = `-${performance.now() - pulseStarted}ms`;
      }
    }
  }
  function listenSelection() {
    if (disposed || !rendered || regionMode) return;
    const text = selectedQuote(layer);
    if (!text) return;
    selected = { anchor: { version: 1, kind: "pdf-text", source, revision, pageIndex: page - 1, extractionVersion: "pdfjs-textlayer-v1", text } };
    requested = undefined; draw();
  }
  function clearOnClickAway(event: PointerEvent) {
    if (event.button !== 0 || (!selected && !requested) || !(event.target instanceof Element)) return;
    if (bar.contains(event.target) || event.target.closest("dialog, [popover], .wb-reader-mark")) return;
    selected = requested = undefined;
    if (status.textContent === "Image region selected.") say("");
    const selection = panel.ownerDocument.getSelection();
    if (selection?.anchorNode && layer.contains(selection.anchorNode)) selection.removeAllRanges();
    draw();
  }
  const ownerEvents = watchPanelDocument(panel, owner => {
    const keys = passageKeyboard(surface);
    owner.addEventListener("selectionchange", listenSelection);
    owner.addEventListener("pointerdown", clearOnClickAway, true);
    return () => {
      keys();
      owner.removeEventListener("selectionchange", listenSelection);
      owner.removeEventListener("pointerdown", clearOnClickAway, true);
    };
  });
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
    requested = undefined;
    setRegionMode(false);
    say("Image region selected."); draw();
    surface.focus({ preventScroll: true });
  });

  async function render() {
    if (!pdf) return;
    const ticket = ++generation;
    const number = page;
    const renderScale = scale;
    rendered = false; ask.disabled = true; stopDrag();
    say("Loading page…"); current.value = String(number); count.textContent = "/ " + pdf.numPages;
    prev.disabled = number <= 1; next.disabled = number >= pdf.numPages; bookmarkControls();
    try {
      const [sourcePage, pdfjs] = await Promise.all([pdf.getPage(number), import("pdfjs-dist")]);
      if (disposed || ticket !== generation) return;
      const vp = sourcePage.getViewport({ scale: renderScale });
      const dpr = Math.min(panel.ownerDocument.defaultView?.devicePixelRatio || 1, 4096 / Math.max(vp.width, vp.height));
      const nextCanvas = element("canvas"); const nextLayer = element("div", "wb-text-layer");
      nextCanvas.setAttribute("role", "img"); nextCanvas.setAttribute("aria-label", source.relativePath + ", page " + number);
      nextCanvas.width = Math.ceil(vp.width*dpr); nextCanvas.height = Math.ceil(vp.height*dpr);
      surface.style.width = vp.width + "px"; surface.style.height = vp.height + "px";
      surface.style.setProperty("--total-scale-factor", String(renderScale * sourcePage.userUnit));
      surface.replaceChildren(nextCanvas, nextLayer, marks); marks.replaceChildren();
      const text = new pdfjs.TextLayer({ textContentSource: sourcePage.streamTextContent(), container: nextLayer, viewport: vp });
      await Promise.all([sourcePage.render({canvas: nextCanvas, viewport: vp, transform:[dpr,0,0,dpr,0,0]}).promise, text.render()]);
      if (disposed || ticket !== generation) return;
      canvas = nextCanvas; layer = nextLayer; rendered = true; ask.disabled = false;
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
      task = pdfjs.getDocument({ data: new Uint8Array(data.content), worker, useSystemFonts: true, useWasm: false,
        standardFontDataUrl: new URL("standard_fonts/", document.baseURI).href });
      pdf = await Promise.race([task.promise, failed]);
      if (disposed) return;
      page = Math.max(1, Math.min(page,pdf.numPages)); current.max = String(pdf.numPages);
      await render();
    } catch (error) { if (!disposed) say("Could not open PDF. " + String(error)); }
  }
  const loading = load();
  return { element: panel, draw, refreshDocument: ownerEvents.refresh, relocate(relativePath: typeof source.relativePath) {
    source.relativePath = relativePath;
    panel.setAttribute("aria-label", relativePath);
    surface.querySelector("canvas")?.setAttribute("aria-label", relativePath + ", page " + page);
  }, async jump(anchor: PdfAnchor, pulse = false) {
    clearTimeout(pulseTimer);
    pulseStarted = 0;
    selected = undefined;
    requested = anchor;
    page = anchor.pageIndex + 1;
    save();
    if (pdf) await render(); else await loading;
    if (disposed || requested !== anchor || !rendered || !marks.querySelector(".wb-active-mark")) return false;
    if (pulse) {
      pulseStarted = performance.now();
      draw(true);
      pulseTimer = setTimeout(() => {
        if (requested === anchor) requested = undefined;
        pulseStarted = 0;
        if (!disposed) draw();
      }, evidencePulseDuration);
    }
    return true;
  }, dispose() {
    disposed = true; generation++; clearTimeout(pulseTimer);
    ownerEvents.dispose();
    preview.dispose();
    const release = () => { worker?.destroy(); port?.terminate(); };
    if (task) void task.destroy().catch(() => {}).finally(release); else release();
  }};
}
