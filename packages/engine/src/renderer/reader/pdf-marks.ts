import type { DocumentRevision, PdfRegionAnchorV1, PdfTextAnchorV1 } from "../../shared/forest-contracts";
import { containsPoint, exactRange } from "../workbench/selection";
import { passageHover } from "../workbench/passage-hover";
import { positionRegion, type Region } from "./region-selection";

export type PdfAnchor = PdfTextAnchorV1 | PdfRegionAnchorV1;
export type ReaderMark = { id: string; label: string; anchor: PdfAnchor; unread?: boolean; open(): void };
export type PdfAnchorRequest = { anchor: PdfAnchor; reportFailure: boolean };

interface PageMarks {
  number: number;
  surface: HTMLElement;
  marks: HTMLElement;
  render?: { layer: HTMLElement };
}

interface MarkFrame {
  sheets: readonly PageMarks[];
  visible: Iterable<PageMarks>;
  revision: DocumentRevision;
  marks: readonly ReaderMark[];
  selected?: PdfAnchor;
  requested?: PdfAnchorRequest;
  pulseStarted: number;
  scrollToMark: boolean;
}

interface MarkOptions {
  openAnchors?(anchors: readonly PdfAnchor[], owner: HTMLElement): boolean;
  previewText?(anchor: PdfAnchor): string;
  missing(): void;
}

export function createPdfMarks(panel: HTMLElement, options: MarkOptions) {
  const preview = passageHover(panel);
  const anchors = new WeakMap<Element, PdfAnchor>();
  function put(sheet: PageMarks, bounds: Region, mark?: ReaderMark) {
    const node: HTMLElement = sheet.marks.ownerDocument.createElement(mark ? "button" : "span");
    node.className = mark ? "wb-reader-mark" : "wb-reader-mark wb-active-mark";
    if (mark) {
      node.setAttribute("type", "button");
      node.addEventListener("click", event => {
        const rect = node.getBoundingClientRect();
        const x = event.detail ? event.clientX : rect.left + rect.width / 2;
        const y = event.detail ? event.clientY : rect.top + rect.height / 2;
        const matches = Array.from(sheet.marks.children).flatMap(node => {
          const anchor = anchors.get(node);
          return anchor && containsPoint(node.getBoundingClientRect(), x, y) ? [anchor] : [];
        });
        if (!options.openAnchors?.(matches, panel)) mark.open();
      });
      node.setAttribute("aria-label", mark.label);
      node.toggleAttribute("data-unread", !!mark.unread);
      node.addEventListener("pointerenter", event =>
        preview.show(options.previewText?.(mark.anchor) || mark.label, event.clientX, event.clientY));
      node.addEventListener("pointerleave", preview.hide);
      anchors.set(node, mark.anchor);
      if (mark.unread) node.setAttribute("aria-description", "Unread answer");
      const position = mark.anchor.kind === "pdf-text" ? mark.anchor.text.from : Math.round(mark.anchor.region.y * 100);
      node.style.setProperty("--mark-hue", String([249, 215, 169, 280, 34, 324][position % 6]));
    }
    positionRegion(node, bounds, "px");
    sheet.marks.append(node);
    return node;
  }

  function paint(sheet: PageMarks | undefined, revision: DocumentRevision, anchor: PdfAnchor, mark?: ReaderMark) {
    if (!sheet?.render || anchor.revision !== revision) return;
    const box = sheet.surface.getBoundingClientRect();
    if (anchor.kind === "pdf-region") {
      const { x, y, width, height } = anchor.region;
      return put(sheet, { x: x * box.width, y: y * box.height, width: width * box.width, height: height * box.height }, mark);
    }
    let first: HTMLElement | undefined;
    const range = exactRange(sheet.render.layer, anchor.text);
    for (const rect of range?.getClientRects() ?? []) {
      if (!rect.width || !rect.height) continue;
      const element = put(sheet, { x: rect.left - box.left, y: rect.top - box.top, width: rect.width, height: rect.height }, mark);
      if (mark && first) element.tabIndex = -1;
      first ??= element;
    }
    return first;
  }

  return {
    anchorAt: (node: Element) => anchors.get(node),
    hidePreview: preview.hide,
    refreshDocument: preview.refreshDocument,
    dispose: preview.dispose,
    draw(frame: MarkFrame) {
      const { sheets, visible, revision, marks, selected, requested, pulseStarted, scrollToMark } = frame;
      for (const sheet of visible) sheet.marks.replaceChildren();
      for (const mark of marks) paint(sheets[mark.anchor.pageIndex], revision, mark.anchor, mark);
      if (selected) paint(sheets[selected.pageIndex], revision, selected);
      const sheet = requested && sheets[requested.anchor.pageIndex];
      if (!requested || !sheet?.render) return;
      const start = sheet.marks.childElementCount;
      const highlighted = paint(sheet, revision, requested.anchor);
      if (!highlighted && requested.reportFailure) options.missing();
      if (scrollToMark) highlighted?.scrollIntoView({ block: "nearest", inline: "center" });
      if (pulseStarted) for (const mark of Array.from(sheet.marks.children).slice(start) as HTMLElement[]) {
        mark.classList.add("wb-region-pulsing");
        mark.style.animationDelay = `-${performance.now() - pulseStarted}ms`;
      }
    },
  };
}
