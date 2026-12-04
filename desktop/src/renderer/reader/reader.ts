import workerAsset from "pdfjs-dist/build/pdf.worker.mjs" with { type: "file" };
import type { PDFDocumentLoadingTask, PDFDocumentProxy, PDFPageProxy, PDFWorker } from "pdfjs-dist/types/src/display/api";
import { parseUuid, type PdfTextAnchorV1, type PdfRegionAnchorV1, type ResourceRecord } from "../../shared/forest-contracts";
import type { PdfAnchorContext, PdfPageRange } from "../../shared/nodes";
import { button, element, iconButton, labelIconButton, setButtonIcon } from "../workbench/elements";
import { exactRange, selectedQuote } from "../workbench/selection";
import { passageHover } from "../workbench/passage-hover";
import { passageActions, passageKeyboard } from "../workbench/passage-actions";
import { contextKey } from "../workbench/context-menu";
import { evidencePulseDuration } from "../workbench/evidence-pulse";
import { watchPanelDocument } from "../workbench/panel-document";
import { containsPoint } from "../workbench/anchor-destinations";

export type PdfAnchor = PdfTextAnchorV1 | PdfRegionAnchorV1;
type WheelMode = "scroll" | "pages";
export type ReaderState = { page: number; zoom: number; bookmarks: number[]; wheelMode?: WheelMode };
export type ReaderMark = { id: string; label: string; anchor: PdfAnchor; unread?:boolean; open(): void };
type Selection = { anchor: PdfAnchor; capture?: Blob };
type Sheet = {
  number: number;
  surface: HTMLDivElement;
  marks: HTMLDivElement;
  source?: PDFPageProxy;
  render?: { canvas: HTMLCanvasElement; layer: HTMLDivElement };
  pending?: { request: Promise<void>; abort: AbortController };
};

interface ReaderOptions {
  file: ResourceRecord;
  load(): Promise<{ resource: ResourceRecord; content: string | Uint8Array }>;
  sourceContext(): PdfAnchorContext | PdfPageRange | undefined;
  saveSourceContext(context: PdfAnchorContext | null): Promise<void>;
  saved?: ReaderState;
  save(state: ReaderState): void;
  ask(selection?: Selection): Promise<void>;
  explain(selection: Selection, question: string): Promise<void>;
  note(selection: Selection, body: string): Promise<void>;
  canUseParentAnchor?(anchor: PdfAnchor): boolean;
  useParentAnchor?(selection: Selection): void;
  recognize?(selection: Selection): void;
  marks(): ReaderMark[];
  openAnchors?(anchors: readonly PdfAnchor[], owner: HTMLElement): boolean;
  previewText?(anchor: PdfAnchor): string;
  removePassage?(anchor:PdfAnchor):void;
}

export function createReader(options: ReaderOptions) {
  let revision = options.file.revision;
  const source = { kind: "pdf" as const, resourceId: options.file.resourceId, relativePath: options.file.relativePath };
  const panel = element("section", "wb-panel wb-paper-panel wb-pdf-reader");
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
  const sheets: Sheet[] = [];
  const liveSheets = new Set<Sheet>();
  let referenceSize: PDFPageProxy | undefined;
  const markedAnchors = new WeakMap<Element,PdfAnchor>();
  const status = element("p", "wb-reader-status");
  status.setAttribute("role", "status");
  let pdf: PDFDocumentProxy | undefined;
  let task: PDFDocumentLoadingTask | undefined;
  let worker: PDFWorker | undefined;
  let port: Worker | undefined;
  let disposed = false;
  let navigation = 0;
  let placedAt: number | undefined;
  let selected: Selection | undefined;
  let requested: PdfAnchor | undefined;
  let pulseStarted = 0;
  let pulseTimer: ReturnType<typeof setTimeout> | undefined;
  let regionMode = false;
  let draftStart: { x: number; y: number; id: number; sheet: Sheet } | undefined;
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
    scroll.classList.toggle("wb-select-region", selecting);
    region.setAttribute("aria-pressed", String(selecting));
    labelIconButton(region, "Select region", selecting ? "Exit region selection" : "Select region");
  }
  function run(action: () => Promise<void>) {
    void action().catch(reason => { if (!disposed) say(reason instanceof Error ? reason.message : String(reason)); });
  }
  const ask = iconButton("Ask about this document", "message", () => {
    if (selected?.anchor.kind !== "pdf-region") listenSelection();
    run(() => options.ask(selected));
  });
  ask.addEventListener("pointerdown", event => event.preventDefault());
  const rangeSettings = iconButton("PDF Anchor Context", "settings", () => {
    if (pdf) showSourceContext();
  });
  rangeSettings.disabled = true;
  bar.append(prev, current, count, next, zoom, bookmark, list, region, ask, rangeSettings, wheelMode);

  function showSourceContext() {
    const saved = options.sourceContext();
    const context = saved && "mode" in saved ? saved : undefined;
    const dialog = element("dialog", "wb-note-dialog wb-chat-details");
    dialog.setAttribute("aria-label", "PDF Anchor Context");
    const form = element("form");
    const message = element("p");
    message.setAttribute("role", "alert");
    function field(label: string, input: HTMLInputElement) {
      const caption = element("label", undefined, label);
      caption.append(input);
      form.append(caption);
      return input;
    }
    function offset(label: string, value: number) {
      const input = element("input");
      input.type = "number";
      input.required = true;
      input.min = "0";
      input.max = String(Number.MAX_SAFE_INTEGER);
      input.value = String(value);
      return field(label, input);
    }
    const whole = element("input");
    whole.type = "checkbox";
    whole.checked = context?.mode === "all-pages";
    field("Whole PDF", whole);
    const before = offset("Pages before the Anchor", context?.mode === "page-window" ? context.before : 0);
    const after = offset("Pages after the Anchor", context?.mode === "page-window" ? context.after : 0);
    const syncOffsets = () => { before.disabled = after.disabled = whole.checked; };
    whole.addEventListener("change", syncOffsets);
    syncOffsets();
    const saveRange = element("button", "wb-button", "Save Anchor Context");
    saveRange.type = "submit";
    const defaults = button("Reset to Anchor page", () => void apply(null));
    defaults.disabled = !context;
    const cancel = button("Cancel", () => dialog.close());
    async function apply(next: PdfAnchorContext | null) {
      saveRange.disabled = defaults.disabled = cancel.disabled = true;
      message.textContent = "";
      try {
        await options.saveSourceContext(next);
        dialog.close();
      } catch (reason) {
        message.textContent = reason instanceof Error ? reason.message : String(reason);
        saveRange.disabled = cancel.disabled = false;
        defaults.disabled = !context;
      }
    }
    form.addEventListener("submit", event => {
      event.preventDefault();
      if (saveRange.disabled) return;
      void apply(whole.checked ? { kind: "pdf", mode: "all-pages" }
        : { kind: "pdf", mode: "page-window", before: before.valueAsNumber, after: after.valueAsNumber });
    });
    const actions = element("div", "wb-passage-buttons");
    actions.append(saveRange, defaults, cancel);
    form.append(actions, message);
    dialog.append(element("h2", undefined, "PDF Anchor Context"), form);
    dialog.addEventListener("cancel", event => { if (saveRange.disabled) event.preventDefault(); });
    dialog.addEventListener("close", () => dialog.remove(), { once: true });
    panel.append(dialog);
    dialog.showModal();
    whole.focus();
  }
  scroll.addEventListener("contextmenu", event => {
    const sheet = sheetAt(event.target);
    if (event.defaultPrevented || !sheet?.render) return;
    const saved = event.target instanceof Element ? markedAnchors.get(event.target) : undefined;
    if (selected?.anchor.kind !== "pdf-region") listenSelection();
    const active = Array.from(sheet.marks.querySelectorAll(".wb-active-mark")).map(node => node.getBoundingClientRect());
    const keyboard = !event.clientX && !event.clientY;
    const inside = keyboard || active.some(rect => rect.left <= event.clientX && rect.right >= event.clientX &&
      rect.top <= event.clientY && rect.bottom >= event.clientY);
    const target = selected?.anchor.pageIndex === sheet.number - 1 && inside ? selected : saved ? {anchor:saved} : undefined;
    if (!target) return;
    event.preventDefault(); preview.hide();
    passageActions(panel, keyboard ? active[0]?.left ?? 0 : event.clientX, keyboard ? active[0]?.bottom ?? 0 : event.clientY, {
      note: body => options.note(target, body),
      explain: question => options.explain(target, question),
      more: [
        ...(options.canUseParentAnchor?.(target.anchor) && options.useParentAnchor
          ? [{ label: "Use as destination Anchor", run: () => options.useParentAnchor!(target) }] : []),
        ...(target.anchor.kind === "pdf-region" && options.recognize
          ? [{ label: "Recognize text with DeepSeek", run: () => options.recognize!(target) }] : []),
        ...(saved && options.removePassage ? [{label:"Delete passage",run:()=>options.removePassage!(saved)}] : []),
      ],
    });
  });
  panel.addEventListener("keydown", event => {
    if (event.defaultPrevented || !contextKey(event) || selected?.anchor.kind !== "pdf-region") return;
    const surface = sheets[selected.anchor.pageIndex]?.surface;
    if (!surface || (event.target !== surface && event.target !== region)) return;
    event.preventDefault();
    surface.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
  });
  panel.append(bar, status, scroll);
  list.addEventListener("change", () => { if (list.value) go(Number(list.value)); list.value = ""; });
  current.addEventListener("change", () => go(current.valueAsNumber));
  zoom.addEventListener("change", () => setZoom(Number(zoom.value)));
  wheelMode.addEventListener("change", () => {
    wheelDelta = 0;
    save();
    if (sheets.length) {
      arrange(page);
      void display(page);
    }
  });
  scroll.addEventListener("scroll", () => {
    if (!sheets.length || wheelMode.value === "pages") return;
    const moved = placedAt === undefined || Math.abs(scroll.scrollTop - placedAt) > 1;
    placedAt = undefined;
    if (moved && scroll.clientHeight) {
      const at = sheetAtOffset(scroll.scrollTop + scroll.clientHeight / 2);
      const top = scroll.scrollTop <= 1;
      const bottom = scroll.scrollTop >= scroll.scrollHeight - scroll.clientHeight - 1;
      const number = top ? 1 : bottom ? sheets.length : at.number;
      if (number !== page) { setPage(number); save(); }
    }
    requestVisible();
  });
  let wheelDelta = 0;
  let lastWheel = 0;
  let lastWheelZoom = false;
  scroll.addEventListener("wheel", event => {
    const zooming = event.ctrlKey;
    if (!event.deltaY || (!zooming && (wheelMode.value !== "pages" || event.shiftKey || event.altKey || event.metaKey))) return;
    if (!pdf) return;
    const delta = event.deltaY * (event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16 : event.deltaMode === WheelEvent.DOM_DELTA_PAGE ? scroll.clientHeight : 1);
    const direction = Math.sign(delta);
    if (!zooming) {
      const remaining = direction > 0 ? scroll.scrollHeight - scroll.clientHeight - scroll.scrollTop : scroll.scrollTop;
      if (remaining > 1) { wheelDelta = 0; return; }
    }
    event.preventDefault();
    if (event.timeStamp - lastWheel > 150 || zooming !== lastWheelZoom || Math.sign(delta) !== Math.sign(wheelDelta)) wheelDelta = 0;
    lastWheel = event.timeStamp;
    lastWheelZoom = zooming;
    wheelDelta += delta;
    if (Math.abs(wheelDelta) < 40) return;
    wheelDelta = 0;
    if (zooming) {
      const step = Math.max(0, Math.min(scales.length - 1, scales.indexOf(scale) - direction));
      setZoom(scales[step]);
    } else if (page + direction >= 1 && page + direction <= pdf.numPages) {
      go(page + direction, direction < 0 ? "end" : "start");
    }
  }, { passive: false });
  function setZoom(value: number) {
    if (value === scale) return;
    const sheet = sheets[page - 1];
    const offset = sheet ? Math.max(0, scroll.scrollTop - pageTop(sheet)) * value / scale : 0;
    const left = scroll.scrollLeft * value / scale;
    scale = value;
    zoom.value = String(scale);
    for (const live of liveSheets) clearSheet(live);
    for (const page of sheets) sizePage(page);
    save();
    if (sheet) {
      updateStatus();
      void display(page, offset, left);
    }
  }
  function go(number: number, offset: number | "start" | "end" = "start") {
    if (!sheets.length) return;
    const n = Math.min(sheets.length, Math.max(1, Math.round(number) || 1));
    if (n !== page) { selected = undefined; requested = undefined; draw(); }
    setPage(n); save(); void display(n, offset);
  }
  function putMark(sheet: Sheet, rect: { x:number; y:number; width:number; height:number }, entry?: ReaderMark) {
    const node = entry ? element("button", "wb-reader-mark") : element("span", "wb-reader-mark wb-active-mark");
    if (entry) {
      node.setAttribute("type", "button");
      node.addEventListener("click", event => {
        const rect = node.getBoundingClientRect();
        const x = event.detail ? event.clientX : rect.left + rect.width / 2;
        const y = event.detail ? event.clientY : rect.top + rect.height / 2;
        const matches = Array.from(sheet.marks.children).flatMap(mark => {
          const anchor = markedAnchors.get(mark);
          return anchor && containsPoint(mark.getBoundingClientRect(), x, y) ? [anchor] : [];
        });
        if (!options.openAnchors?.(matches, panel)) entry.open();
      });
      node.setAttribute("aria-label", entry.label); node.toggleAttribute("data-unread",!!entry.unread);
      node.addEventListener("pointerenter", event => preview.show(options.previewText?.(entry.anchor) || entry.label, event.clientX, event.clientY));
      node.addEventListener("pointerleave", preview.hide);
      markedAnchors.set(node,entry.anchor);
      if(entry.unread) node.setAttribute("aria-description","Unread answer");
      const position = entry.anchor.kind === "pdf-text" ? entry.anchor.text.from : Math.round(entry.anchor.region.y*100);
      node.style.setProperty("--mark-hue",String((position * 47) % 360));
    }
    Object.assign(node.style,{ left: rect.x + "px", top: rect.y + "px", width: rect.width + "px", height: rect.height + "px" });
    sheet.marks.append(node);
    return node;
  }
  function paint(sheet: Sheet, anchor: PdfAnchor, entry?: ReaderMark) {
    if (anchor.revision !== revision || anchor.pageIndex !== sheet.number - 1 || !sheet.render) return;
    const box = sheet.surface.getBoundingClientRect();
    if (anchor.kind === "pdf-region") {
      const r = anchor.region;
      return putMark(sheet, { x: r.x * box.width, y: r.y * box.height, width: r.width * box.width, height: r.height * box.height }, entry);
    }
    let first: HTMLElement | undefined;
    const range = exactRange(sheet.render.layer, anchor.text);
    for (const rect of range?.getClientRects() ?? []) {
      if (!rect.width || !rect.height) continue;
      const mark = putMark(sheet, { x: rect.left - box.left, y: rect.top - box.top, width: rect.width, height: rect.height }, entry);
      if (entry && first) mark.tabIndex = -1;
      first ??= mark;
    }
    return first;
  }
  function draw(jump = false) {
    for (const sheet of liveSheets) sheet.marks.replaceChildren();
    for (const entry of options.marks()) {
      const sheet = sheets[entry.anchor.pageIndex];
      if (sheet) paint(sheet, entry.anchor, entry);
    }
    if (selected) {
      const sheet = sheets[selected.anchor.pageIndex];
      if (sheet) paint(sheet, selected.anchor);
    }
    const sheet = requested && sheets[requested.pageIndex];
    if (!requested || !sheet?.render) return;
    const start = sheet.marks.childElementCount;
    const highlighted = paint(sheet, requested);
    if (!highlighted) say("The saved passage could not be located in this revision.");
    if (jump) highlighted?.scrollIntoView({ block: "nearest", inline: "center" });
    if (pulseStarted) for (const mark of Array.from(sheet.marks.children).slice(start) as HTMLElement[]) {
      mark.classList.add("wb-region-pulsing");
      mark.style.animationDelay = `-${performance.now() - pulseStarted}ms`;
    }
  }
  function sheetAt(target: Node | EventTarget | null) {
    if (!target || !("nodeType" in target)) return;
    const node = target.nodeType === Node.ELEMENT_NODE ? target as Element : (target as Node).parentElement;
    const surface = node?.closest<HTMLElement>(".wb-reader-page");
    return surface && scroll.contains(surface) ? sheets[Number(surface.dataset.pdfPage) - 1] : undefined;
  }
  function listenSelection() {
    if (disposed || regionMode) return;
    const sheet = sheetAt(panel.ownerDocument.getSelection()?.anchorNode ?? null);
    if (!sheet?.render) return;
    const text = selectedQuote(sheet.render.layer);
    if (!text) return;
    selected = { anchor: { version: 1, kind: "pdf-text", source, revision, pageIndex: sheet.number - 1, extractionVersion: "pdfjs-textlayer-v1", text } };
    requested = undefined; draw();
  }
  function clearOnClickAway(event: PointerEvent) {
    if (event.button !== 0 || (!selected && !requested) || !(event.target instanceof Element)) return;
    if (bar.contains(event.target) || event.target.closest("dialog, [popover], .wb-reader-mark")) return;
    selected = requested = undefined;
    if (status.textContent === "Image region selected.") say("");
    const selection = panel.ownerDocument.getSelection();
    if (selection?.anchorNode && scroll.contains(selection.anchorNode)) selection.removeAllRanges();
    draw();
  }
  const ownerEvents = watchPanelDocument(panel, owner => {
    const keys = passageKeyboard(scroll);
    const resize = new ResizeObserver(() => { requestVisible(); draw(); });
    resize.observe(scroll);
    owner.addEventListener("selectionchange", listenSelection);
    owner.addEventListener("pointerdown", clearOnClickAway, true);
    return () => {
      keys();
      resize.disconnect();
      owner.removeEventListener("selectionchange", listenSelection);
      owner.removeEventListener("pointerdown", clearOnClickAway, true);
    };
  });
  function normalized(surface: HTMLElement, event: PointerEvent) {
    const rect = surface.getBoundingClientRect();
    return { x: Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width)), y: Math.max(0, Math.min(1, (event.clientY - rect.top) / rect.height)) };
  }
  function rectangle(event: PointerEvent) {
    const start = draftStart!, end = normalized(start.sheet.surface, event);
    return { x: Math.min(start.x,end.x), y: Math.min(start.y,end.y), width: Math.abs(end.x - start.x), height: Math.abs(end.y - start.y) };
  }
  scroll.addEventListener("pointerdown", event => {
    const sheet = sheetAt(event.target);
    if (!sheet?.render || !regionMode || event.button !== 0) return;
    event.preventDefault(); sheet.surface.setPointerCapture(event.pointerId);
    draftStart = { ...normalized(sheet.surface, event), id: event.pointerId, sheet };
    regionBox = element("span", "wb-region-box"); sheet.surface.append(regionBox);
  });
  scroll.addEventListener("pointermove", event => {
    if (event.pointerId !== draftStart?.id || !regionBox) return;
    const r = rectangle(event);
    Object.assign(regionBox.style, { left: r.x*100+"%", top:r.y*100+"%", width:r.width*100+"%", height:r.height*100+"%" });
  });
  function stopDrag() { draftStart = undefined; regionBox?.remove(); regionBox = undefined; }
  scroll.addEventListener("pointercancel", stopDrag);
  scroll.addEventListener("pointerup", async event => {
    if (event.pointerId !== draftStart?.id) return;
    const sheet = draftStart.sheet;
    const rendered = sheet.render;
    const bounds = rectangle(event); stopDrag();
    if (!rendered) return;
    const { canvas } = rendered;
    if (bounds.width * canvas.width < 2 || bounds.height * canvas.height < 2) return;
    const started = navigation;
    const clip = element("canvas");
    const width = canvas.width * bounds.width, height = canvas.height * bounds.height;
    const downscale = Math.min(1, 1800/Math.max(width,height));
    clip.width = Math.max(1, Math.round(width*downscale)); clip.height = Math.max(1, Math.round(height*downscale));
    clip.getContext("2d")!.drawImage(canvas, canvas.width*bounds.x, canvas.height*bounds.y, width,height, 0,0,clip.width,clip.height);
    const capture = await new Promise<Blob | null>(resolve => clip.toBlob(resolve,"image/png"));
    if (!capture || disposed || started !== navigation || sheet.render !== rendered) return;
    selected = { anchor: { version: 1, kind: "pdf-region", source, revision, pageIndex: sheet.number - 1, region: bounds, screenshotId: parseUuid(crypto.randomUUID()) }, capture };
    requested = undefined;
    setRegionMode(false);
    say("Image region selected."); draw();
    sheet.surface.focus({ preventScroll: true });
  });

  function setPage(number: number) {
    page = number;
    current.value = String(number);
    prev.disabled = number <= 1;
    next.disabled = number >= sheets.length;
    bookmarkControls();
    updateStatus();
  }
  function updateStatus() {
    const layer = sheets[page - 1]?.render?.layer;
    ask.disabled = !layer;
    say(!layer ? "Loading page…" : layer.textContent.trim() ? "" :
      "This page has no selectable text. Select an image region to ask a question or add a Markdown document.");
  }
  function makeSheet(number: number): Sheet {
    const surface = element("div", "wb-reader-page");
    surface.tabIndex = -1;
    surface.dataset.pdfPage = String(number);
    const sheet = { number, surface, marks: element("div", "wb-reader-marks") };
    sizePage(sheet);
    return sheet;
  }
  function sizePage(sheet: Sheet) {
    const from = sheet.source ?? referenceSize;
    if (!from) return;
    const viewport = from.getViewport({ scale });
    sheet.surface.style.width = viewport.width + "px";
    sheet.surface.style.height = viewport.height + "px";
    sheet.surface.style.setProperty("--total-scale-factor", String(scale * from.userUnit));
  }
  function arrange(number: number) {
    stopDrag();
    if (wheelMode.value === "pages") {
      scroll.replaceChildren(sheets[number - 1].surface);
    } else {
      const fragment = scroll.ownerDocument.createDocumentFragment();
      for (const sheet of sheets) fragment.append(sheet.surface);
      scroll.replaceChildren(fragment);
    }
  }
  function pageTop(sheet: Sheet) {
    return sheet.surface === scroll.firstElementChild ? 0 : sheet.surface.offsetTop;
  }
  function sheetAtOffset(offset: number) {
    let low = 0;
    let high = sheets.length - 1;
    while (low < high) {
      const middle = Math.floor((low + high + 1) / 2);
      if (pageTop(sheets[middle]) <= offset) low = middle;
      else high = middle - 1;
    }
    return sheets[low];
  }
  function clearSheet(sheet: Sheet) {
    if (draftStart?.sheet === sheet) stopDrag();
    sheet.pending?.abort.abort();
    sheet.pending = undefined;
    sheet.render = undefined;
    sheet.surface.replaceChildren();
    liveSheets.delete(sheet);
  }
  function requestVisible() {
    if (!sheets.length || disposed || !scroll.clientHeight) return;
    const keep = new Set<Sheet>();
    keep.add(sheets[page - 1]);
    if (wheelMode.value === "scroll") {
      const buffer = scroll.clientHeight / 2;
      const first = sheetAtOffset(scroll.scrollTop - buffer).number;
      const last = sheetAtOffset(scroll.scrollTop + scroll.clientHeight + buffer).number;
      for (let number = first; number <= last; number++) keep.add(sheets[number - 1]);
    }
    for (const sheet of liveSheets) if (!keep.has(sheet)) clearSheet(sheet);
    for (const sheet of keep) void requestPage(sheet);
  }
  async function display(number: number, offset: number | "start" | "end" = "start", left = 0) {
    const sheet = sheets[number - 1];
    if (!sheet || disposed) return;
    const expected = ++navigation;
    if (wheelMode.value === "pages" && sheet.surface.parentElement !== scroll) arrange(number);
    function place() {
      const top = offset === "end" ? scroll.scrollHeight - scroll.clientHeight : pageTop(sheet) + (offset === "start" ? 0 : offset);
      scroll.scrollTo(left, top);
      placedAt = scroll.scrollTop;
    }
    place();
    const start = scroll.scrollTop;
    requestVisible();
    await requestPage(sheet);
    if (expected !== navigation || disposed || page !== number || Math.abs(scroll.scrollTop - start) > 1) return;
    place();
    draw(requested?.pageIndex === number - 1);
    placedAt = scroll.scrollTop;
  }
  function requestPage(sheet: Sheet) {
    if (sheet.render) return Promise.resolve();
    if (sheet.pending) return sheet.pending.request;
    const abort = new AbortController();
    const request = renderPage(sheet, scale, abort.signal).finally(() => {
      if (sheet.pending?.abort === abort) sheet.pending = undefined;
    });
    liveSheets.add(sheet);
    sheet.pending = { request, abort };
    return request;
  }
  async function renderPage(sheet: Sheet, renderScale: number, signal: AbortSignal) {
    try {
      const [sourcePage, pdfjs] = await Promise.all([sheet.source ?? pdf!.getPage(sheet.number), import("pdfjs-dist")]);
      if (signal.aborted) return;
      sheet.source = sourcePage;
      sizePage(sheet);
      const vp = sourcePage.getViewport({ scale: renderScale });
      const dpr = Math.min(panel.ownerDocument.defaultView?.devicePixelRatio || 1, 4096 / Math.max(vp.width, vp.height));
      const canvas = element("canvas");
      const layer = element("div", "wb-text-layer");
      canvas.setAttribute("role", "img");
      canvas.setAttribute("aria-label", source.relativePath + ", page " + sheet.number);
      canvas.width = Math.ceil(vp.width * dpr);
      canvas.height = Math.ceil(vp.height * dpr);
      sheet.marks.replaceChildren();
      sheet.surface.replaceChildren(canvas, layer, sheet.marks);
      const text = new pdfjs.TextLayer({ textContentSource: sourcePage.streamTextContent(), container: layer, viewport: vp });
      const image = sourcePage.render({ canvas, viewport: vp, transform: [dpr, 0, 0, dpr, 0, 0] });
      signal.addEventListener("abort", () => { image.cancel(); text.cancel(); }, { once: true });
      await Promise.all([image.promise, text.render()]);
      if (signal.aborted) return;
      sheet.render = { canvas, layer };
      if (sheet.number === page) updateStatus();
      listenSelection();
      draw();
      requestVisible();
    } catch (error) {
      if (!signal.aborted && sheet.number === page) say("Could not render page. " + String(error));
    }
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
      page = Math.max(1, Math.min(page, pdf.numPages));
      referenceSize = await pdf.getPage(page);
      if (disposed) return;
      for (let number = 1; number <= pdf.numPages; number++) sheets.push(makeSheet(number));
      page = Math.max(1, Math.min(page, sheets.length));
      current.max = String(pdf.numPages);
      rangeSettings.disabled = false;
      count.textContent = "/ " + pdf.numPages;
      setPage(page);
      arrange(page);
      await display(page);
    } catch (error) { if (!disposed) say("Could not open PDF. " + String(error)); }
  }
  const loading = load();
  return { element: panel, draw, refreshDocument: ownerEvents.refresh, relocate(relativePath: typeof source.relativePath) {
    source.relativePath = relativePath;
    panel.setAttribute("aria-label", relativePath);
    for (const sheet of liveSheets) sheet.surface.querySelector("canvas")?.setAttribute("aria-label", relativePath + ", page " + sheet.number);
  }, async jump(anchor: PdfAnchor, pulse = false) {
    clearTimeout(pulseTimer);
    pulseStarted = 0;
    selected = undefined;
    requested = anchor;
    if (sheets.length && !sheets[anchor.pageIndex]) return false;
    if (sheets.length) setPage(anchor.pageIndex + 1);
    else page = anchor.pageIndex + 1;
    save();
    if (sheets.length) await display(page); else await loading;
    const sheet = sheets[anchor.pageIndex];
    if (disposed || requested !== anchor || !sheet?.marks.querySelector(".wb-active-mark")) return false;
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
    disposed = true;
    clearTimeout(pulseTimer);
    for (const sheet of liveSheets) clearSheet(sheet);
    ownerEvents.dispose();
    preview.dispose();
    const release = () => { worker?.destroy(); port?.terminate(); };
    if (task) void task.destroy().catch(() => {}).finally(release); else release();
  }};
}
