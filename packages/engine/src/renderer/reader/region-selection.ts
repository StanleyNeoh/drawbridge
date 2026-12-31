type Point = { x: number; y: number };
export type Region = Point & { width: number; height: number };

export function relativePoint(surface: HTMLElement, { clientX, clientY }: MouseEvent): Point {
  const rect = surface.getBoundingClientRect();
  const clamp = (value: number) => Math.max(0, Math.min(1, value));
  return { x: clamp((clientX - rect.left) / rect.width), y: clamp((clientY - rect.top) / rect.height) };
}

export function regionBetween(start: Point, end: Point): Region {
  return { x: Math.min(start.x, end.x), y: Math.min(start.y, end.y),
    width: Math.abs(end.x - start.x), height: Math.abs(end.y - start.y) };
}

export function positionRegion(element: HTMLElement, { x, y, width, height }: Region, unit: "%" | "px" = "%") {
  const scale = unit === "%" ? 100 : 1;
  Object.assign(element.style, { left: x * scale + unit, top: y * scale + unit,
    width: width * scale + unit, height: height * scale + unit });
}

export const regionInstructions = "Drag or click two corners. Use arrows to move, Shift+arrows to resize, Enter to confirm or Escape to cancel.";
const centered: Region = { x: .25, y: .25, width: .5, height: .5 };

export function adjustRegion(region: Region, key: string, resize: boolean): Region | undefined {
  const step = .02;
  const dx = key === "ArrowLeft" ? -step : key === "ArrowRight" ? step : 0;
  const dy = key === "ArrowUp" ? -step : key === "ArrowDown" ? step : 0;
  if (!dx && !dy) return;
  const { x, y, width, height } = region;
  const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
  return resize
    ? { x, y, width: clamp(width + dx, step, 1 - x), height: clamp(height + dy, step, 1 - y) }
    : { x: clamp(x + dx, 0, 1 - width), y: clamp(y + dy, 0, 1 - height), width, height };
}

function describeRegion(region: Region) {
  const percent = (value: number) => Math.round(value * 100) + "%";
  return `Left ${percent(region.x)}, top ${percent(region.y)}, width ${percent(region.width)}, height ${percent(region.height)}. Enter to confirm.`;
}

// A draft never exposes a crop or a passage action. All three input methods
// reach the same capture path only after the user completes a rectangle.
export function regionInput<T>(root: HTMLElement, options: {
  active(): boolean;
  target(event: PointerEvent): T | undefined;
  current(): T | undefined;
  surface(target: T): HTMLElement;
  preview(target: T, region: Region, corner: boolean): void;
  clear(): void;
  cancel(): void;
  say(message: string): void;
  finish(target: T, region: Region): void;
}) {
  let drag: { target: T; start: Point; id: number } | undefined;
  let first: { target: T; point: Point } | undefined;
  let draft: { target: T; region: Region } | undefined;
  function reset() {
    drag = first = draft = undefined;
    options.clear();
  }
  function place(target: T, region: Region) {
    draft = { target, region };
    options.preview(target, region, false);
    options.say(describeRegion(region));
  }
  root.addEventListener("pointerdown", event => {
    if (!options.active() || event.button !== 0 || drag) return;
    const target = options.target(event);
    if (!target) return;
    const surface = options.surface(target);
    event.preventDefault();
    if (first?.target !== target) reset();
    drag = { target, start: first?.point ?? relativePoint(surface, event), id: event.pointerId };
    surface.setPointerCapture(event.pointerId);
    root.focus({ preventScroll: true });
  });
  root.addEventListener("pointermove", event => {
    if (!drag || event.pointerId !== drag.id) return;
    const { start, target } = drag;
    options.preview(target, regionBetween(start, relativePoint(options.surface(target), event)), false);
  });
  root.addEventListener("pointerup", event => {
    if (!drag || event.pointerId !== drag.id) return;
    const { target, start } = drag;
    drag = undefined;
    const surface = options.surface(target);
    const bounds = regionBetween(start, relativePoint(surface, event));
    if (bounds.width * surface.clientWidth < 1 || bounds.height * surface.clientHeight < 1) {
      first = { target, point: start };
      options.preview(target, { ...start, width: 0, height: 0 }, true);
      options.say("First corner set. Click the opposite corner or press Escape to cancel.");
      return;
    }
    reset();
    options.finish(target, bounds);
  });
  function interrupted(event: PointerEvent) {
    if (drag?.id === event.pointerId) { reset(); options.say(regionInstructions); }
  }
  root.addEventListener("pointercancel", interrupted);
  root.addEventListener("lostpointercapture", interrupted);
  root.addEventListener("keydown", event => {
    if (!options.active() || event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return;
    if (event.key === "Escape") {
      event.preventDefault();
      reset();
      options.cancel();
      return;
    }
    if (drag) return;
    const target = options.current();
    if (!target) return;
    const region = draft?.target === target ? draft.region : undefined;
    const adjusted = adjustRegion(region ?? centered, event.key, event.shiftKey);
    if (!adjusted && event.key !== "Enter") return;
    event.preventDefault();
    first = undefined;
    if (adjusted || !region) place(target, adjusted ?? centered);
    else if (!event.repeat) { reset(); options.finish(target, region); }
  });
  return { reset, onTarget: (target: T) => drag?.target === target || first?.target === target || draft?.target === target };
}

export function cropRaster(source: HTMLCanvasElement | HTMLImageElement, pixels: Region, maximumEdge: number) {
  const { x, y, width, height } = pixels;
  const preview = source.ownerDocument.createElement("canvas");
  const scale = Math.min(1, maximumEdge / Math.max(width, height));
  preview.width = Math.max(1, Math.round(width * scale));
  preview.height = Math.max(1, Math.round(height * scale));
  const context = preview.getContext("2d");
  if (!context || width < 1 || height < 1) return Promise.resolve(null);
  context.drawImage(source, x, y, width, height, 0, 0, preview.width, preview.height);
  return new Promise<Blob | null>(resolve => preview.toBlob(resolve, "image/png"));
}
