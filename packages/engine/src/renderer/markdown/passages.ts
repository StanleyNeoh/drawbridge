import { StateField, type Text } from "@codemirror/state";
import { Decoration, EditorView, WidgetType } from "@codemirror/view";
import { markdownAnchorLinks, markdownAnchorTag } from "../../shared/markdown-anchors";

export function anchorTags(follow: (path: string) => void, open: (href: string) => void) {
  class Tag extends WidgetType {
    constructor(readonly path: string, readonly href?: string) { super(); }
    override eq(other: Tag) { return this.path === other.path && this.href === other.href; }
    toDOM(view: EditorView) {
      const link = view.dom.ownerDocument.createElement("a");
      link.href = "#";
      link.dataset.anchorKey = this.path;
      link.textContent = markdownAnchorTag;
      link.title = "Open anchored branch";
      link.setAttribute("aria-label", link.title);
      link.addEventListener("click", event => {
        event.preventDefault();
        event.stopPropagation();
        if (this.href) open(this.href);
        else follow(this.path);
      });
      return link;
    }
  }
  function decorate(doc: Text) {
    return Decoration.set(markdownAnchorLinks(doc.toString()).map(link =>
      Decoration.replace({ widget: new Tag(link.path, link.href) }).range(link.from, link.to)));
  }
  return StateField.define({
    create: state => decorate(state.doc),
    update: (previous, transaction) => transaction.docChanged ? decorate(transaction.newDoc) : previous,
    provide: field => [EditorView.decorations.from(field), EditorView.atomicRanges.of(view => view.state.field(field))],
  });
}
