export type PdfWheelMode = "scroll" | "pages";

interface CurrentPage {
  page: number;
  pageCount: number;
  scale: number;
  mode: PdfWheelMode;
}

export function bindPdfWheel(scroll: HTMLElement, scales: readonly number[], current: () => CurrentPage | undefined,
  turn: (page: number, offset: "start" | "end") => void, zoom: (scale: number) => void) {
  let accumulated = 0;
  let lastWheel = 0;
  let lastZoom = false;
  function reset() { accumulated = 0; }

  function onWheel(event: WheelEvent) {
    const state = current();
    const zooming = event.ctrlKey;
    if (!state || !event.deltaY || (!zooming && (state.mode !== "pages" || event.shiftKey || event.altKey || event.metaKey))) return;
    const delta = event.deltaY * (event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16 :
      event.deltaMode === WheelEvent.DOM_DELTA_PAGE ? scroll.clientHeight : 1);
    const direction = Math.sign(delta);
    if (!zooming) {
      const remaining = direction > 0 ? scroll.scrollHeight - scroll.clientHeight - scroll.scrollTop : scroll.scrollTop;
      if (remaining > 1) { reset(); return; }
    }
    event.preventDefault();
    if (event.timeStamp - lastWheel > 150 || zooming !== lastZoom || direction !== Math.sign(accumulated)) reset();
    lastWheel = event.timeStamp;
    lastZoom = zooming;
    accumulated += delta;
    if (Math.abs(accumulated) < 40) return;
    reset();
    if (zooming) {
      const step = Math.max(0, Math.min(scales.length - 1, scales.indexOf(state.scale) - direction));
      zoom(scales[step]);
    } else if (state.page + direction >= 1 && state.page + direction <= state.pageCount) {
      turn(state.page + direction, direction < 0 ? "end" : "start");
    }
  }
  scroll.addEventListener("wheel", onWheel, { passive: false });
  return { reset, dispose: () => scroll.removeEventListener("wheel", onWheel) };
}
