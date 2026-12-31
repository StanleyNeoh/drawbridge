import type { ImageRegionAnchorV1 } from "../../shared/forest-contracts";
import { containsPoint } from "../workbench/selection";
import { positionRegion, type Region } from "./region-selection";

type SavedRegion = { anchor: ImageRegionAnchorV1; label: string };

export function createImageMarks(surface: HTMLElement, preview: HTMLImageElement, marks: HTMLElement,
  openAnchors: (anchors: readonly ImageRegionAnchorV1[]) => void) {
  function place(node: HTMLElement, region: Region) {
    const image = preview.getBoundingClientRect();
    const parent = surface.getBoundingClientRect();
    positionRegion(node, { x: image.left - parent.left + region.x * image.width,
      y: image.top - parent.top + region.y * image.height, width: region.width * image.width,
      height: region.height * image.height }, "px");
  }

  function draw(entries: readonly SavedRegion[]) {
    const controls = entries.map(({ anchor, label }) => {
      const control = surface.ownerDocument.createElement("button");
      control.className = "wb-image-mark";
      control.type = "button";
      control.setAttribute("aria-label", label);
      place(control, anchor.region);
      return control;
    });
    controls.forEach((control, index) => control.addEventListener("click", event => {
      const rect = control.getBoundingClientRect();
      const x = event.detail ? event.clientX : rect.left + rect.width / 2;
      const y = event.detail ? event.clientY : rect.top + rect.height / 2;
      const matching = entries.filter((_, candidate) => candidate === index ||
        containsPoint(controls[candidate].getBoundingClientRect(), x, y));
      openAnchors(matching.map(({ anchor }) => anchor));
    }));
    marks.replaceChildren(...controls);
  }

  return { draw, place };
}
