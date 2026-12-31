import type { SentQuestion } from "../chat/sent-question";
import { bindShortcuts } from "../workbench/shortcuts";
import { ArrowClockwiseRegular, ChatRegular, CropRegular } from "@fluentui/react-icons";
import { createElement } from "react";
import type { ImageRecord } from "../../shared/image-records";
import type { ImageRegionAnchorV1 } from "../../shared/forest-contracts";
import { mountFluentSurface } from "../components/fluent/theme";
import type { AnchorJumpOptions } from "../workbench/anchor-navigation";
import { automaticSelectionMenu } from "../workbench/selection-menu";
import { contextKey } from "../workbench/context-menu";
import { evidencePulseDuration } from "../workbench/evidence-pulse";
import { element } from "../workbench/elements";
import { passageActions, type PassageQuestion } from "../workbench/passage-actions";
import { watchPanelDocument } from "../workbench/panel-document";
import { createImageMarks } from "./image-marks";
import { createImagePreview, type ImageContent } from "./image-preview";
import { ReaderAction } from "./reader-chrome";
import { cropRaster, regionInput, regionInstructions, type Region } from "./region-selection";
import "./image.css";

export type { ImageContent } from "./image-preview";
export type ImageRegion = Region;
type ImageActions = {
  signal: AbortSignal;
  ask?(): void;
  addMarkdown?(owner: HTMLElement, region: ImageRegion, capture: Blob, revision: ImageRecord["revision"]): Promise<void>;
  explain?(region: ImageRegion, question: PassageQuestion, capture: Blob, revision: ImageRecord["revision"]): Promise<SentQuestion | false>;
  recognize?(region: ImageRegion, capture: Blob, revision: ImageRecord["revision"]): Promise<void>;
  canUseParentAnchor?(): boolean;
  useParentAnchor?(region: ImageRegion, capture: Blob, revision: ImageRecord["revision"]): Promise<void>;
  marks?(): Array<{ anchor: ImageRegionAnchorV1; label: string }>;
  openAnchors?(anchors: readonly ImageRegionAnchorV1[], owner: HTMLElement): boolean;
};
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
  const overlay = createImageMarks(surface, preview, marks, anchors => actions?.openAnchors?.(anchors, panel));
  box.hidden = true;
  surface.append(preview, marks, box);
  viewport.append(surface);
  const bar = element("header", "wb-panel-bar wb-image-toolbar");
  const toolbar = mountFluentSurface(bar, "db-reader-chrome");
  let retry = false;
  let regionMode = false;
  let regionMenu: ReturnType<typeof automaticSelectionMenu> | undefined;
  let selection: ImageRegion | undefined;
  const draftBox = element("span", "wb-region-box");
  draftBox.hidden = true;
  surface.append(draftBox);
  let pendingRegion: ImageRegion | undefined;
  let pulseTimer: ReturnType<typeof setTimeout> | undefined;
  function toggleRegion() {
    input.reset();
    showRegion();
    setRegionMode(!regionMode);
    status.hidden = !regionMode;
    status.textContent = regionMode ? regionInstructions : "";
    surface.focus({ preventScroll: true });
  }
  panel.append(bar, viewport, status);
  let file = initial;
  let disposed = false;
  function renderToolbar() {
    if (disposed) return;
    bar.hidden = !actions && !retry;
    toolbar.render(createElement("div", { className: "db-reader-controls", role: "group", "aria-label": "Image actions" },
      actions && createElement(ReaderAction, {
        label: "Select region", shortcut: "selectRegion", tooltip: regionMode ? "Exit region selection" : "Select region",
        icon: createElement(CropRegular), checked: regionMode, disabled: Boolean(preview.hidden), onClick: toggleRegion,
      }),
      actions?.ask && createElement(ReaderAction, {
        label: "Ask about this image", icon: createElement(ChatRegular), onClick: actions.ask,
      }),
      retry && createElement(ReaderAction, {
        label: "Retry", icon: createElement(ArrowClockwiseRegular), onClick: () => image.reload(), children: "Retry",
      }),
    ));
  }
  const releaseShortcuts = bindShortcuts(panel, { selectRegion: () => {
    if (!actions || preview.hidden) return false;
    toggleRegion();
  } });
  const ownerEvents = watchPanelDocument(panel, owner => {
    toolbar.refresh();
    const automatic = automaticSelectionMenu(panel, owner);
    regionMenu = automatic;
    const Observer = (owner.defaultView as typeof window | null)?.ResizeObserver ?? ResizeObserver;
    const geometry = new Observer(() => { draw(); drawMarks(); });
    geometry.observe(surface);
    geometry.observe(preview);
    return () => { automatic.dispose(); geometry.disconnect(); };
  });

  function setRegionMode(enabled: boolean) {
    regionMode = enabled;
    surface.classList.toggle("wb-image-region-mode", enabled);
    renderToolbar();
  }
  function draw() {
    draftBox.hidden = !pendingRegion || preview.hidden;
    if (pendingRegion && !preview.hidden) overlay.place(draftBox, pendingRegion);
    box.hidden = !selection || preview.hidden;
    if (selection && !box.hidden) overlay.place(box, selection);
  }
  function drawMarks() {
    overlay.draw(preview.hidden ? [] : actions?.marks?.().filter(({ anchor }) => anchor.revision === file.revision) ?? []);
  }
  function showRegion(region?: ImageRegion) {
    clearTimeout(pulseTimer);
    box.classList.remove("wb-image-pulse");
    regionMenu?.cancel();
    selection = region;
    draw();
  }
  const input = regionInput(surface, {
    active: () => regionMode && !preview.hidden,
    target: event => event.target === preview ? preview : undefined,
    current: () => preview,
    surface: image => image,
    preview: (_, region, corner) => {
      pendingRegion = region;
      draftBox.classList.toggle("wb-region-corner", corner);
      draw();
    },
    clear: () => { pendingRegion = undefined; draw(); },
    say: message => { status.textContent = message; status.hidden = false; },
    cancel: toggleRegion,
    finish: (_, region) => {
      if (region.width * preview.naturalWidth < 1 || region.height * preview.naturalHeight < 1) {
        status.textContent = "Select a larger region. " + regionInstructions;
        return;
      }
      setRegionMode(false);
      showRegion(region);
      status.textContent = "Image region selected.";
      status.hidden = false;
      surface.focus({ preventScroll: true });
      regionMenu?.changed(() => {
        const bounds = box.getBoundingClientRect();
        showSelectionMenu(bounds.left + bounds.width / 2, bounds.top + bounds.height / 2, false);
      });
    },
  });
  async function crop(region: ImageRegion) {
    const left = Math.floor(region.x * preview.naturalWidth);
    const top = Math.floor(region.y * preview.naturalHeight);
    const width = Math.ceil((region.x + region.width) * preview.naturalWidth) - left;
    const height = Math.ceil((region.y + region.height) * preview.naturalHeight) - top;
    if (preview.hidden || width < 1 || height < 1) throw new Error("This image region is unavailable.");
    const blob = await cropRaster(preview, { x: left, y: top, width, height }, 2048);
    if (!blob) throw new Error("Could not save the image region.");
    return blob;
  }
  function showSelectionMenu(x: number, y: number, takeFocus = true) {
    const region = selection;
    if (!actions || !region || regionMode) return;
    const useAsAnchor = actions.canUseParentAnchor?.() && actions.useParentAnchor;
    if (!actions.addMarkdown && !actions.explain && !actions.recognize && !useAsAnchor) return;
    const revision = file.revision;
    async function capture() {
      if (file.revision !== revision) throw new Error("The image changed. Select the region again.");
      return crop(region!);
    }
    passageActions(panel, x, y, {
      signal: actions.signal,
      openingSignal: regionMenu?.openingSignal(),
      takeFocus,
      imageAnchor: true,
      addMarkdown: actions.addMarkdown && (async () => { await actions.addMarkdown!(panel, region, await capture(), revision); }),
      explain: actions.explain && (async question => actions.explain!(region, question, await capture(), revision)),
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
    if (!event.defaultPrevented && contextKey(event) && selection && actions) {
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
  const image = createImagePreview(preview, read, {
    reset() {
      input.reset();
      showRegion();
      setRegionMode(false);
      drawMarks();
    },
    loading() {
      retry = false;
      renderToolbar();
      status.textContent = "Loading image…";
      status.hidden = false;
    },
    ready() {
      drawMarks();
      status.hidden = true;
      renderToolbar();
    },
    failed(message) {
      status.textContent = message;
      status.hidden = false;
      retry = true;
      renderToolbar();
    },
  });

  describe();
  image.reload();
  return { element: panel, refreshDocument: ownerEvents.refresh, update(next: ImageRecord) {
    const changed = next.revision !== file.revision;
    file = next;
    describe();
    if (changed) image.reload();
    else drawMarks();
  }, async jump(region: ImageRegion, { pulse = false }: AnchorJumpOptions = {}) {
    const revision = file.revision;
    if (!validRegion(region) || !await image.ready() || disposed || file.revision !== revision) return false;
    if (regionMode) toggleRegion();
    showRegion(region);
    if (pulse) {
      box.classList.add("wb-image-pulse");
      pulseTimer = setTimeout(() => showRegion(), evidencePulseDuration);
    }
    return true;
  }, dispose() { disposed = true; releaseShortcuts(); ownerEvents.dispose(); image.dispose(); toolbar.dispose(); } };
}

function validRegion({ x, y, width, height }: ImageRegion) {
  return [x, y, width, height].every(Number.isFinite) && x >= 0 && y >= 0 && width > 0 && height > 0 &&
    x + width <= 1 + Number.EPSILON && y + height <= 1 + Number.EPSILON;
}
