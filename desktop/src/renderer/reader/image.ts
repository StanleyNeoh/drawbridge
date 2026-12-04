import type { ImageRecord } from "../../shared/image-records";
import type { ImageRegionAnchorV1 } from "../../shared/forest-contracts";
import { containsPoint } from "../workbench/selection";
import { contextKey } from "../workbench/context-menu";
import { evidencePulseDuration } from "../workbench/evidence-pulse";
import { button, element, iconButton, labelIconButton } from "../workbench/elements";
import { passageActions } from "../workbench/passage-actions";
import "./image.css";

export type ImageContent = { bytes: Uint8Array; mediaType: string };
export type ImageRegion = { x: number; y: number; width: number; height: number };
type ImageActions = {
  ask?(): void;
  note?(region: ImageRegion, body: string, capture: Blob, revision: ImageRecord["revision"]): Promise<void>;
  explain?(region: ImageRegion, question: string, capture: Blob, revision: ImageRecord["revision"]): Promise<void>;
  recognize?(region: ImageRegion, capture: Blob, revision: ImageRecord["revision"]): Promise<void>;
  canUseParentAnchor?(): boolean;
  useParentAnchor?(region: ImageRegion, capture: Blob, revision: ImageRecord["revision"]): Promise<void>;
  marks?(): Array<{ anchor: ImageRegionAnchorV1; label: string }>;
  openAnchors?(anchors: readonly ImageRegionAnchorV1[], owner: HTMLElement): boolean;
};
const rasterTypes = new Set(["image/png", "image/jpeg", "image/gif", "image/webp"]);

export function createImagePanel(initial: ImageRecord, read: () => Promise<ImageContent>, actions?: ImageActions) {
  const panel = element("section", "wb-panel wb-image-panel");
  const status = element("p", "wb-image-status");
  status.setAttribute("role", "status");
  const viewport = element("div", "wb-image-viewport");
  const surface = element("div", "wb-image-surface");
  surface.tabIndex = 0;
  surface.setAttribute("role", "group");
  surface.setAttribute("aria-label", "Image preview");
  const preview = element("img");
  preview.hidden = true;
  preview.draggable = false;
  const box = element("span", "wb-image-selection");
  const marks = element("div", "wb-image-marks");
  box.hidden = true;
  surface.append(preview, marks, box);
  viewport.append(surface);
  const retry = iconButton("Retry", "retry", startLoad);
  retry.hidden = true;
  let regionMode = false;
  let selection: ImageRegion | undefined;
  let drag: { pointerId: number; x: number; y: number } | undefined;
  let pulseTimer: ReturnType<typeof setTimeout> | undefined;
  const selectRegion = actions && iconButton("Select region", "region", () => {
    setRegionMode(!regionMode);
    if (regionMode) {
      status.hidden = false;
      status.textContent = "Drag across the image to select a region.";
      surface.focus({ preventScroll: true });
    }
  });
  if (selectRegion) {
    selectRegion.disabled = true;
    selectRegion.setAttribute("aria-pressed", "false");
    const toolbar = element("header", "wb-panel-bar wb-image-toolbar");
    toolbar.append(selectRegion);
    if (actions?.ask) toolbar.append(button("Ask about this image", actions.ask));
    panel.append(toolbar);
  }
  panel.append(viewport, status, retry);
  let file = initial;
  let previewUrl: string | undefined;
  let loadVersion = 0;
  let loading: Promise<boolean>;
  const geometry = new ResizeObserver(() => { draw(); drawMarks(); });
  geometry.observe(surface);
  geometry.observe(preview);

  function setRegionMode(enabled: boolean) {
    regionMode = enabled;
    surface.classList.toggle("wb-image-region-mode", enabled);
    if (selectRegion) {
      selectRegion.setAttribute("aria-pressed", String(enabled));
      labelIconButton(selectRegion, "Select region", enabled ? "Exit region selection" : "Select region");
    }
  }
  function placeRegion(node: HTMLElement, region: ImageRegion) {
    const image = preview.getBoundingClientRect();
    const stage = surface.getBoundingClientRect();
    Object.assign(node.style, {
      left: (image.left - stage.left + region.x * image.width) + "px",
      top: (image.top - stage.top + region.y * image.height) + "px",
      width: region.width * image.width + "px",
      height: region.height * image.height + "px",
    });
  }
  function draw() {
    box.hidden = !selection || preview.hidden;
    if (selection && !box.hidden) placeRegion(box, selection);
  }
  function drawMarks() {
    if (preview.hidden) { marks.replaceChildren(); return; }
    const entries = actions?.marks?.().filter(({anchor}) => anchor.revision === file.revision) ?? [];
    const controls = entries.map(({anchor, label}) => {
      const control = element("button", "wb-image-mark");
      control.type = "button";
      control.setAttribute("aria-label", label);
      placeRegion(control, anchor.region);
      return control;
    });
    controls.forEach((control, index) => control.addEventListener("click", event => {
      const rect = control.getBoundingClientRect();
      const x = event.detail ? event.clientX : rect.left + rect.width / 2;
      const y = event.detail ? event.clientY : rect.top + rect.height / 2;
      const matching = entries.filter((_, candidate) => candidate === index ||
        containsPoint(controls[candidate].getBoundingClientRect(), x, y));
      actions?.openAnchors?.(matching.map(({anchor}) => anchor), panel);
    }));
    marks.replaceChildren(...controls);
  }
  function showRegion(region?: ImageRegion) {
    clearTimeout(pulseTimer);
    box.classList.remove("wb-image-pulse");
    selection = region;
    draw();
  }
  function point(event: PointerEvent) {
    const rect = preview.getBoundingClientRect();
    const clamp = (value: number) => Math.max(0, Math.min(1, value));
    return { x: clamp((event.clientX - rect.left) / rect.width), y: clamp((event.clientY - rect.top) / rect.height) };
  }
  function draggedRegion(event: PointerEvent) {
    const current = point(event);
    return {
      x: Math.min(drag!.x, current.x), y: Math.min(drag!.y, current.y),
      width: Math.abs(drag!.x - current.x), height: Math.abs(drag!.y - current.y),
    };
  }
  surface.addEventListener("pointerdown", event => {
    if (!regionMode || preview.hidden || event.button !== 0 || event.target !== preview) return;
    drag = { pointerId: event.pointerId, ...point(event) };
    showRegion();
    surface.setPointerCapture(event.pointerId);
  });
  surface.addEventListener("pointermove", event => {
    if (drag?.pointerId === event.pointerId) showRegion(draggedRegion(event));
  });
  surface.addEventListener("pointerup", event => {
    if (drag?.pointerId !== event.pointerId) return;
    const region = draggedRegion(event);
    drag = undefined;
    setRegionMode(false);
    if (region.width * preview.naturalWidth >= 1 && region.height * preview.naturalHeight >= 1) {
      showRegion(region);
      status.textContent = "Image region selected.";
    } else {
      showRegion();
      status.textContent = "Select region to try again.";
    }
    status.hidden = false;
    surface.focus({ preventScroll: true });
  });
  surface.addEventListener("lostpointercapture", () => {
    if (!drag) return;
    drag = undefined;
    showRegion();
  });
  function crop(region: ImageRegion) {
    const left = Math.floor(region.x * preview.naturalWidth);
    const top = Math.floor(region.y * preview.naturalHeight);
    const width = Math.ceil((region.x + region.width) * preview.naturalWidth) - left;
    const height = Math.ceil((region.y + region.height) * preview.naturalHeight) - top;
    const scale = Math.min(1, 2048 / Math.max(width, height));
    const canvas = panel.ownerDocument.createElement("canvas");
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    const context = canvas.getContext("2d");
    if (!context || !previewUrl || preview.hidden || width < 1 || height < 1) throw new Error("This image region is unavailable.");
    context.drawImage(preview, left, top, width, height, 0, 0, canvas.width, canvas.height);
    return new Promise<Blob>((resolve, reject) => canvas.toBlob(
      value => value ? resolve(value) : reject(new Error("Could not save the image region.")), "image/png",
    ));
  }
  function showSelectionMenu(x: number, y: number) {
    const region = selection;
    if (!actions || !region || drag) return;
    const useAsAnchor = actions.canUseParentAnchor?.() && actions.useParentAnchor;
    if (!actions.note && !actions.explain && !actions.recognize && !useAsAnchor) return;
    const revision = file.revision;
    async function capture() {
      if (file.revision !== revision) throw new Error("The image changed. Select the region again.");
      return crop(region!);
    }
    passageActions(panel, x, y, {
      note: actions.note && (async body => { await actions.note!(region, body, await capture(), revision); }),
      explain: actions.explain && (async question => { await actions.explain!(region, question, await capture(), revision); }),
      more: [
        ...(useAsAnchor ? [{ label: "Use as destination Anchor", run: () => runWithCapture(useAsAnchor) }] : []),
        ...(actions.recognize ? [{ label: "Recognize text with DeepSeek",
          run: () => runWithCapture(actions.recognize!) }] : []),
      ],
      restoreFocus: () => surface.focus({ preventScroll: true }),
    });
    function runWithCapture(action: NonNullable<ImageActions["useParentAnchor"]>) {
      void capture().then(blob => action(region!, blob, revision)).catch(error => {
        status.textContent = String(error);
        status.hidden = false;
      });
    }
  }
  surface.addEventListener("contextmenu", event => {
    if (!selection || !actions) return;
    event.preventDefault();
    showSelectionMenu(event.clientX, event.clientY);
  });
  surface.addEventListener("keydown", event => {
    if (event.key === "Escape" && regionMode) {
      event.preventDefault();
      setRegionMode(false);
      status.hidden = true;
    } else if (contextKey(event) && selection && actions) {
      event.preventDefault();
      const bounds = box.getBoundingClientRect();
      showSelectionMenu(bounds.left, bounds.bottom);
    }
  });

  function describe() {
    const title = file.relativePath.split("/").at(-1)!;
    panel.setAttribute("aria-label", title);
    preview.alt = file.title || title;
  }
  function clearPreview() {
    showRegion();
    setRegionMode(false);
    drag = undefined;
    if (selectRegion) selectRegion.disabled = true;
    preview.hidden = true;
    drawMarks();
    preview.removeAttribute("src");
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    previewUrl = undefined;
  }
  function failed(message: string) {
    clearPreview();
    status.textContent = message;
    status.hidden = false;
    retry.hidden = false;
  }
  async function load() {
    const request = ++loadVersion;
    clearPreview();
    retry.hidden = true;
    status.textContent = "Loading image…";
    status.hidden = false;
    try {
      const { bytes, mediaType } = await read();
      if (request !== loadVersion) return false;
      if (!rasterTypes.has(mediaType)) { failed("This image format cannot be displayed."); return false; }
      previewUrl = URL.createObjectURL(new Blob([Uint8Array.from(bytes)], { type: mediaType }));
      preview.src = previewUrl;
      try { await preview.decode(); }
      catch { if (request === loadVersion) failed("This image could not be decoded."); return false; }
      if (request !== loadVersion) return false;
      preview.hidden = false;
      drawMarks();
      status.hidden = true;
      if (selectRegion) selectRegion.disabled = false;
      return true;
    } catch {
      if (request === loadVersion) failed("This image is unavailable.");
      return false;
    }
  }
  function startLoad() { loading = load(); }

  describe();
  startLoad();
  return { element: panel, update(next: ImageRecord) {
    const changed = next.revision !== file.revision;
    file = next;
    describe();
    if (changed) startLoad();
    else drawMarks();
  }, async jump(region: ImageRegion, pulse = false) {
    const current = loading;
    if (!await current || current !== loading || !validRegion(region)) return false;
    showRegion(region);
    if (pulse) {
      box.classList.add("wb-image-pulse");
      pulseTimer = setTimeout(() => showRegion(), evidencePulseDuration);
    }
    return true;
  }, dispose() { ++loadVersion; geometry.disconnect(); clearPreview(); } };
}

function validRegion({ x, y, width, height }: ImageRegion) {
  return [x, y, width, height].every(Number.isFinite) && x >= 0 && y >= 0 && width > 0 && height > 0 &&
    x + width <= 1 + Number.EPSILON && y + height <= 1 + Number.EPSILON;
}
