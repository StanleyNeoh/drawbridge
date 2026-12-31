import { EditorView } from "@codemirror/view";
import type { MarkdownAnchorV1 } from "../../shared/forest-contracts";
import { markdownAnchorKey, markdownAnchorLinks, markdownAnchorTag } from "../../shared/markdown-anchors";
import type { AnchorJumpOptions } from "../workbench/anchor-navigation";
import { pulseRange } from "../workbench/evidence-pulse";
import { eventElement } from "../workbench/selection";
import { previewRange } from "./preview";

interface MarkdownNavigation {
  editor(): EditorView;
  syncExternalText(): Promise<boolean>;
  closed(): boolean;
  preview(): HTMLElement | undefined;
  closePreview(): void;
  sameRevision(anchor: MarkdownAnchorV1, text: string): boolean;
  reportLocation(error?: string): void;
}

export function createMarkdownAnchorNavigation(options: MarkdownNavigation) {
  return async (anchor: MarkdownAnchorV1, { pulse = false, reportFailure = true }: AnchorJumpOptions = {}) => {
    if (options.closed()) return false;
    await options.syncExternalText();
    if (options.closed()) return false;
    const view = options.editor();
    const text = view.state.doc.toString();
    const key = markdownAnchorKey(anchor);
    const tag = key && markdownAnchorLinks(text).find(link => link.path === key);
    const cursor = !key && anchor.text.quote === "" && anchor.text.from === anchor.text.to &&
      anchor.text.from >= 0 && anchor.text.from <= text.length && options.sameRevision(anchor, text);
    if (cursor) {
      options.closePreview();
      options.reportLocation();
      view.dispatch({ selection: { anchor: anchor.text.from }, scrollIntoView: true });
      view.focus();
      return true;
    }
    const saved = tag ? { ...anchor.text, from: tag.labelFrom, to: tag.labelTo, quote: markdownAnchorTag }
      : !key && pulse && options.sameRevision(anchor, text) ? anchor.text : undefined;
    if (!saved) {
      if (reportFailure) options.reportLocation(key ? "Anchor location unavailable."
        : "Original location unavailable. Saved excerpt: " + anchor.text.quote);
      return false;
    }
    options.reportLocation();
    const preview = options.preview();
    const { from, to: end } = saved;
    if (preview) {
      const range = previewRange(preview, saved);
      if (range) {
        const start = range.startContainer;
        const element = eventElement(start) ?? start.parentElement;
        if (pulse) preview.focus({ preventScroll: true });
        else element?.closest<HTMLElement>("[data-anchor-key]")?.focus({ preventScroll: true });
        pulseRange(range);
        element?.scrollIntoView({ block: "center" });
        return true;
      }
      options.closePreview();
    }
    if (key) {
      // Keep the editor selection outside the hidden link syntax.
      view.dispatch({ effects: EditorView.scrollIntoView(from, { y: "center" }) });
      await new Promise(resolve => (view.dom.ownerDocument.defaultView ?? window).requestAnimationFrame(resolve));
      if (options.closed()) return false;
      const tag = view.dom.querySelector<HTMLElement>('[data-anchor-key="' + CSS.escape(key) + '"]');
      if (!tag) return false;
      if (!pulse) tag.focus({ preventScroll: true });
      const range = tag.ownerDocument.createRange();
      range.selectNodeContents(tag);
      pulseRange(range);
      return true;
    }
    view.focus();
    const frame = () => new Promise<void>(resolve =>
      (view.dom.ownerDocument.defaultView ?? window).requestAnimationFrame(() => resolve()));
    // A newly opened editor may still be measuring the tab and virtualizing
    // off-screen lines. A range made against a placeholder is empty or misplaced.
    const target = view.state.doc;
    for (let attempt = 0; attempt < 5; attempt++) {
      if (attempt === 0 || from < view.viewport.from || from >= view.viewport.to) {
        view.dispatch({ effects: EditorView.scrollIntoView(from, { y: "center" }) });
      }
      await frame();
      if (options.closed() || view.state.doc !== target || target.sliceString(from, end) !== saved.quote) return false;
      if (from < view.viewport.from || from >= view.viewport.to) continue;
      const start = view.domAtPos(from), finish = view.domAtPos(end);
      const range = view.dom.ownerDocument.createRange();
      range.setStart(start.node, start.offset);
      range.setEnd(finish.node, finish.offset);
      if (range.collapsed || !range.getClientRects().length) continue;
      pulseRange(range);
      return true;
    }
    return false;
  };
}
