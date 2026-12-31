import type { SentQuestion } from "../chat/sent-question";
import { bindShortcuts } from "../workbench/shortcuts";
import type { PDFPageProxy } from "pdfjs-dist/types/src/display/api";
import { createElement } from "react";
import type { ResourceRecord } from "../../shared/forest-contracts";
import { createPdfRegionAnchor, createPdfTextAnchor } from "../../nodes/pdf/anchor";
import type { PdfAnchorContext, PdfPageRange } from "../../nodes/shared";
import { mountFluentSurface } from "../components/fluent/theme";
import { element } from "../workbench/elements";
import { eventElement, selectedQuote } from "../workbench/selection";
import { automaticSelectionMenu, openAutomaticSelectionMenu, selectionMenuTakesFocus } from "../workbench/selection-menu";
import { passageActions, passageKeyboard, type PassageQuestion } from "../workbench/passage-actions";
import type { AnchorJumpOptions } from "../workbench/anchor-navigation";
import { contextKey, showContextMenu } from "../workbench/context-menu";
import { evidencePulseDuration } from "../workbench/evidence-pulse";
import { watchPanelDocument } from "../workbench/panel-document";
import { openPdfDocument } from "./pdf-document";
import { showPdfAnchorContext } from "./pdf-anchor-context";
import { createPdfMarks, type PdfAnchor, type PdfAnchorRequest, type ReaderMark } from "./pdf-marks";
import { PdfToolbar } from "./pdf-toolbar";
import { bindPdfWheel, type PdfWheelMode } from "./pdf-wheel";
import { cropRaster, positionRegion, regionInput, regionInstructions, type Region } from "./region-selection";

export type { PdfAnchor, ReaderMark } from "./pdf-marks";
export type ReaderState = { page: number; zoom: number; bookmarks: number[]; wheelMode?: PdfWheelMode };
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
  signal: AbortSignal;
  file: ResourceRecord;
  load(): Promise<{ resource: ResourceRecord; content: string | Uint8Array }>;
  sourceContext(): PdfAnchorContext | PdfPageRange | undefined;
  saveSourceContext(context: PdfAnchorContext | null): Promise<void>;
  saved?: ReaderState;
  save(state: ReaderState): void;
  ask(selection?: Selection): Promise<void>;
  explain(selection: Selection, question: PassageQuestion): Promise<SentQuestion | false>;
  addMarkdown(owner: HTMLElement, selection?: Selection): Promise<void>;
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
  const marks = createPdfMarks(panel, {
    openAnchors: options.openAnchors,
    previewText: options.previewText,
    missing: () => say("The saved passage could not be located in this revision."),
  });
  panel.setAttribute("aria-label", options.file.relativePath);
  const bar = element("header", "wb-panel-bar wb-reader-bar");
  const toolbar = mountFluentSurface(bar, "db-reader-chrome");
  const scales = [0.5, 0.75, 1, 1.25, 1.5, 2, 3];
  if (options.saved && options.saved.zoom >= 0.1 && options.saved.zoom <= 3 && !scales.includes(options.saved.zoom)) {
    scales.push(options.saved.zoom); scales.sort((a,b) => a - b);
  }
  let page = Math.max(1, Math.trunc(options.saved?.page || 1));
  let scale = scales.includes(options.saved?.zoom ?? 0) ? options.saved!.zoom : 1;
  let wheelMode: PdfWheelMode = options.saved?.wheelMode === "pages" ? "pages" : "scroll";
  const bookmarks = new Set((Array.isArray(options.saved?.bookmarks) ? options.saved.bookmarks : []).filter(Number.isSafeInteger));
  const scroll = element("div", "wb-paper-reader wb-reader-scroll");
  scroll.tabIndex = 0;
  const sheets: Sheet[] = [];
  const liveSheets = new Set<Sheet>();
  let referenceSize: PDFPageProxy | undefined;
  const status = element("p", "wb-reader-status");
  status.setAttribute("role", "status");
  let pdf: Awaited<ReturnType<typeof openPdfDocument>["ready"]>;
  let disposed = false;
  let navigation = 0;
  let placedAt: number | undefined;
  let selected: Selection | undefined;
  let requested: PdfAnchorRequest | undefined;
  let pulseStarted = 0;
  let pulseTimer: ReturnType<typeof setTimeout> | undefined;
  let regionMode = false;
  let regionMenu: ReturnType<typeof automaticSelectionMenu> | undefined;
  let regionBox: HTMLElement | undefined;
  function say(message: string) { status.textContent = message; status.hidden = !message; }
  function save() { options.save({ page, zoom: scale, bookmarks: [...bookmarks], wheelMode }); }
  function renderToolbar() {
    toolbar.render(createElement(PdfToolbar, {
      page, pageCount: sheets.length, scales, scale, wheelMode, bookmarks,
      regionMode, canAsk: Boolean(sheets[page - 1]?.render?.layer),
      changePage, changeScale: setZoom, changeWheelMode: setWheelMode, toggleBookmark, toggleRegion, ask,
      context: showSourceContext,
    }));
  }
  const releaseShortcuts = bindShortcuts(panel, { selectRegion: () => {
    if (!sheets[page - 1]?.render) return false;
    toggleRegion();
  } });
  function changePage(number: number) {
    go(number);
    return page;
  }
  function toggleBookmark() {
    if (bookmarks.has(page)) bookmarks.delete(page); else bookmarks.add(page);
    renderToolbar();
    save();
  }
  function toggleRegion() {
    regionMenu?.cancel();
    input.reset();
    setRegionMode(!regionMode);
    if (regionMode) {
      // The previous text selection must not race the next region's menu.
      const selection = panel.ownerDocument.getSelection();
      if (selection?.anchorNode && scroll.contains(selection.anchorNode)) selection.removeAllRanges();
      selected = requested = undefined;
      draw();
      say(regionInstructions);
    } else updateStatus();
    scroll.focus({ preventScroll: true });
  }
  function setRegionMode(selecting: boolean) {
    regionMode = selecting;
    scroll.classList.toggle("wb-select-region", selecting);
    renderToolbar();
  }
  function run(action: () => Promise<void>) {
    void action().catch(reason => { if (!disposed) say(reason instanceof Error ? reason.message : String(reason)); });
  }
  function ask() {
    if (selected?.anchor.kind !== "pdf-region") listenSelection();
    run(() => options.ask(selected));
  }

  function showSourceContext(origin: HTMLButtonElement) {
    const saved = options.sourceContext();
    showPdfAnchorContext(origin, source.resourceId, {
      path: source.relativePath, saved: saved && "mode" in saved ? saved : undefined,
      save: options.saveSourceContext,
    });
  }
  scroll.addEventListener("contextmenu", event => {
    const sheet = sheetAt(event.target);
    if (event.defaultPrevented || !pdf) return;
    const targetElement = eventElement(event.target);
    const saved = targetElement && marks.anchorAt(targetElement);
    if (selected?.anchor.kind !== "pdf-region") listenSelection();
    const active = Array.from(sheet?.marks.querySelectorAll(".wb-active-mark") ?? []).map(node => node.getBoundingClientRect());
    const keyboard = !event.clientX && !event.clientY;
    const inside = keyboard || active.some(rect => rect.left <= event.clientX && rect.right >= event.clientX &&
      rect.top <= event.clientY && rect.bottom >= event.clientY);
    const target = sheet && selected?.anchor.pageIndex === sheet.number - 1 && inside ? selected : saved ? {anchor:saved} : undefined;
    if (!target) {
      if (!selectionMenuTakesFocus(event)) return;
      showContextMenu(panel, event, "PDF document", [
        { label: "Add Markdown document", run: () => run(() => options.addMarkdown(panel)) },
      ]);
      return;
    }
    event.preventDefault(); marks.hidePreview();
    passageActions(panel, keyboard ? active[0]?.left ?? 0 : event.clientX, keyboard ? active[0]?.bottom ?? 0 : event.clientY, {
      addMarkdown: () => options.addMarkdown(panel, target),
      signal: options.signal,
      // A native right-click can change DOM text selection beneath a region.
      // Region replacement, pointer actions and Escape still cancel opening.
      openingSignal: target.anchor.kind === "pdf-region"
        ? regionMenu?.openingSignal({ cancelOnTextSelectionChange: false }) : undefined,
      takeFocus: selectionMenuTakesFocus(event),
      imageAnchor: target.anchor.kind === "pdf-region",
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
    if (event.defaultPrevented || !contextKey(event)) return;
    if (selected?.anchor.kind === "pdf-text" && !panel.ownerDocument.getSelection()?.isCollapsed) return;
    const surface = selected?.anchor.kind === "pdf-region" ? sheets[selected.anchor.pageIndex]?.surface : sheetAt(event.target)?.surface ?? scroll;
    if (!surface || (event.target !== surface && event.target !== scroll && !eventElement(event.target)?.closest("[data-pdf-region-control]"))) return;
    event.preventDefault();
    surface.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
  });
  panel.append(bar, status, scroll);
  function setWheelMode(mode: PdfWheelMode) {
    wheelMode = mode;
    renderToolbar();
    wheel.reset();
    save();
    if (sheets.length) {
      arrange(page);
      void display(page);
    }
  }
  scroll.addEventListener("scroll", () => {
    if (!sheets.length || wheelMode === "pages") return;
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
  const wheel = bindPdfWheel(scroll, scales, () => pdf ? {
    page, pageCount: pdf.pageCount, scale, mode: wheelMode,
  } : undefined, go, setZoom);
  function setZoom(value: number) {
    if (value === scale) return;
    const sheet = sheets[page - 1];
    const offset = sheet ? Math.max(0, scroll.scrollTop - pageTop(sheet)) * value / scale : 0;
    const left = scroll.scrollLeft * value / scale;
    regionMenu?.cancel();
    scale = value;
    for (const live of liveSheets) clearSheet(live);
    for (const page of sheets) sizePage(page);
    save();
    if (sheet) {
      updateStatus();
      void display(page, offset, left);
    } else renderToolbar();
  }
  function go(number: number, offset: number | "start" | "end" = "start") {
    if (!sheets.length) return;
    regionMenu?.cancel();
    const n = Math.min(sheets.length, Math.max(1, Math.round(number) || 1));
    if (n !== page) { selected = undefined; requested = undefined; draw(); }
    setPage(n); save(); void display(n, offset);
  }
  function draw(scrollToMark = false) {
    marks.draw({ sheets, visible: liveSheets, revision, marks: options.marks(),
      selected: selected?.anchor, requested, pulseStarted, scrollToMark });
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
    selected = { anchor: createPdfTextAnchor({ source, revision, pageIndex: sheet.number - 1 }, text) };
    requested = undefined; draw();
  }
  function clearOnClickAway(event: PointerEvent) {
    if (event.button !== 0 || (!selected && !requested)) return;
    const target = eventElement(event.target);
    if (!target || bar.contains(target) || target.closest("dialog, [popover], .wb-reader-mark")) return;
    selected = requested = undefined;
    if (status.textContent === "Image region selected.") say("");
    const selection = panel.ownerDocument.getSelection();
    if (selection?.anchorNode && scroll.contains(selection.anchorNode)) selection.removeAllRanges();
    draw();
  }
  const ownerEvents = watchPanelDocument(panel, owner => {
    const keys = passageKeyboard(scroll, undefined, panel);
    const automatic = automaticSelectionMenu(panel, owner);
    regionMenu = automatic;
    marks.refreshDocument();
    toolbar.refresh();
    const Observer = (owner.defaultView as typeof window | null)?.ResizeObserver ?? ResizeObserver;
    const resize = new Observer(() => { requestVisible(); draw(); });
    resize.observe(scroll);
    owner.addEventListener("selectionchange", listenSelection);
    owner.addEventListener("pointerdown", clearOnClickAway, true);
    return () => {
      automatic.dispose();
      keys();
      resize.disconnect();
      owner.removeEventListener("selectionchange", listenSelection);
      owner.removeEventListener("pointerdown", clearOnClickAway, true);
    };
  });
  const input = regionInput<Sheet>(scroll, {
    active: () => regionMode,
    target: event => {
      const sheet = sheetAt(event.target);
      return sheet?.render ? sheet : undefined;
    },
    current: () => sheets[page - 1]?.render ? sheets[page - 1] : undefined,
    surface: sheet => sheet.surface,
    preview: (sheet, region, corner) => {
      regionMenu?.cancel();
      regionBox ??= element("span", "wb-region-box");
      if (regionBox.parentElement !== sheet.surface) sheet.surface.append(regionBox);
      regionBox.classList.toggle("wb-region-corner", corner);
      positionRegion(regionBox, region);
    },
    clear: () => { regionBox?.remove(); regionBox = undefined; },
    cancel: toggleRegion,
    say,
    finish: (sheet, bounds) => run(() => finishRegion(sheet, bounds)),
  });
  async function finishRegion(sheet: Sheet, bounds: Region) {
    const rendered = sheet.render;
    if (!rendered) return;
    const { canvas } = rendered;
    const width = bounds.width * canvas.width, height = bounds.height * canvas.height;
    if (width < 2 || height < 2) { say("Select a larger region. " + regionInstructions); return; }
    const started = navigation;
    const preparation = regionMenu?.openingSignal();
    const capture = await cropRaster(canvas, { x: canvas.width * bounds.x, y: canvas.height * bounds.y, width, height }, 1800);
    if (!regionMode || !capture || preparation?.aborted || options.signal.aborted || disposed || started !== navigation || sheet.render !== rendered) return;
    selected = { anchor: createPdfRegionAnchor({ source, revision, pageIndex: sheet.number - 1 }, bounds), capture };
    requested = undefined;
    setRegionMode(false);
    say("Image region selected."); draw();
    sheet.surface.focus({ preventScroll: true });
    regionMenu?.changed(() => {
      const rect = sheet.surface.getBoundingClientRect();
      openAutomaticSelectionMenu(sheet.surface, { x: rect.left + (bounds.x + bounds.width / 2) * rect.width,
        y: rect.top + (bounds.y + bounds.height / 2) * rect.height });
    });
  }

  function setPage(number: number) {
    if (number !== page && regionMode) { regionMenu?.cancel(); input.reset(); }
    page = number;
    updateStatus();
  }
  function updateStatus() {
    const layer = sheets[page - 1]?.render?.layer;
    renderToolbar();
    say(!layer ? "Loading page…" : regionMode ? regionInstructions : layer.textContent.trim() ? "" :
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
    input.reset();
    if (wheelMode === "pages") {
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
    if (input.onTarget(sheet)) input.reset();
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
    if (wheelMode === "scroll") {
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
    if (wheelMode === "pages" && sheet.surface.parentElement !== scroll) arrange(number);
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
    draw(requested?.anchor.pageIndex === number - 1);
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
      const loadedPdf = pdf!;
      const sourcePage = sheet.source ?? await loadedPdf.getPage(sheet.number);
      if (signal.aborted) return;
      sheet.source = sourcePage;
      sizePage(sheet);
      const rendered = await loadedPdf.renderPage(sourcePage, sheet.surface, sheet.marks, renderScale,
        source.relativePath + ", page " + sheet.number, signal);
      if (signal.aborted) return;
      sheet.render = rendered;
      if (sheet.number === page) updateStatus();
      listenSelection();
      draw();
      requestVisible();
    } catch (error) {
      if (!signal.aborted && sheet.number === page) say("Could not render page. " + String(error));
    }
  }

  async function load() {
    say("Opening PDF…");
    renderToolbar();
    try {
      pdf = await documentLoad.ready;
      if (!pdf || disposed) return;
      revision = pdf.revision;
      page = Math.max(1, Math.min(page, pdf.pageCount));
      referenceSize = await pdf.getPage(page);
      if (options.saved?.zoom === undefined && panel.ownerDocument.documentElement.clientWidth <= 640) {
        const available = (scroll.clientWidth || panel.ownerDocument.documentElement.clientWidth) - 26;
        const width = referenceSize.getViewport({ scale: 1 }).width;
        scale = Math.max(0.1, Math.min(1, Math.floor(100 * available / width) / 100));
        if (!scales.includes(scale)) { scales.push(scale); scales.sort((a, b) => a - b); }
      }
      if (disposed) return;
      for (let number = 1; number <= pdf.pageCount; number++) sheets.push(makeSheet(number));
      page = Math.max(1, Math.min(page, sheets.length));
      setPage(page);
      arrange(page);
      await display(page);
    } catch (error) { if (!disposed) say("Could not open PDF. " + String(error)); }
  }
  const documentLoad = openPdfDocument(options.load, document.baseURI);
  const loading = load();
  return { element: panel, draw, refreshDocument: ownerEvents.refresh, relocate(relativePath: typeof source.relativePath) {
    source.relativePath = relativePath;
    panel.setAttribute("aria-label", relativePath);
    for (const sheet of liveSheets) sheet.surface.querySelector("canvas")?.setAttribute("aria-label", relativePath + ", page " + sheet.number);
  }, async jump(anchor: PdfAnchor, { pulse = false, reportFailure = true }: AnchorJumpOptions = {}) {
    regionMenu?.cancel();
    input.reset();
    setRegionMode(false);
    clearTimeout(pulseTimer);
    pulseStarted = 0;
    selected = undefined;
    const request = { anchor, reportFailure };
    requested = request;
    if (sheets.length && !sheets[anchor.pageIndex]) return false;
    if (sheets.length) setPage(anchor.pageIndex + 1);
    else page = anchor.pageIndex + 1;
    save();
    if (sheets.length) await display(page); else await loading;
    const sheet = sheets[anchor.pageIndex];
    if (disposed || requested !== request || !sheet?.marks.querySelector(".wb-active-mark")) return false;
    if (pulse) {
      pulseStarted = performance.now();
      draw(true);
      pulseTimer = setTimeout(() => {
        if (requested === request) requested = undefined;
        pulseStarted = 0;
        if (!disposed) draw();
      }, evidencePulseDuration);
    }
    return true;
  }, dispose() {
    disposed = true;
    clearTimeout(pulseTimer);
    for (const sheet of liveSheets) clearSheet(sheet);
    releaseShortcuts();
    wheel.dispose();
    ownerEvents.dispose();
    toolbar.dispose();
    marks.dispose();
    documentLoad.dispose();
  }};
}
