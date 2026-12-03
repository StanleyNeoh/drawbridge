import { StateEffect, StateField, type Text } from "@codemirror/state";
import { Decoration, EditorView } from "@codemirror/view";
import type { MarkdownAnchorV1, QuotedRange } from "../../shared/forest-contracts";

export interface SavedMarkdownPassage {
  anchor: MarkdownAnchorV1;
  preview: string;
  sameRevision: boolean;
}

export function locateQuote(text: string, saved: QuotedRange, sameRevision: boolean) {
  if (!saved.quote) return -1;
  if (sameRevision && text.slice(saved.from, saved.to) === saved.quote) return saved.from;
  const first = text.indexOf(saved.quote);
  if (first < 0 || text.indexOf(saved.quote, first + 1) < 0) return first;
  if (!saved.prefix && !saved.suffix) return -1;
  let match = -1;
  for (let index = first; index >= 0; index = text.indexOf(saved.quote, index + 1)) {
    if (text.slice(Math.max(0,index - saved.prefix.length),index) !== saved.prefix ||
        !text.startsWith(saved.suffix,index + saved.quote.length)) continue;
    if (match >= 0) return -1;
    match = index;
  }
  return match;
}

export const refreshSavedPassages = StateEffect.define<void>();

export function markdownPassages(get: () => SavedMarkdownPassage[]) {
  function decorate(doc: Text, changed: boolean) {
    const passages = get();
    if (!passages.length) return Decoration.none;
    const text = doc.toString();
    const ranges = passages.flatMap(({anchor, preview, sameRevision}) => {
      const from = locateQuote(text, anchor.text, sameRevision && !changed);
      return from < 0 ? [] : [Decoration.mark({
        class: "md-saved-passage", attributes: {"data-passage-preview": preview},
      }).range(from, from + anchor.text.quote.length)];
    });
    return Decoration.set(ranges, true);
  }
  return StateField.define({
    create: state => decorate(state.doc, false),
    update: (previous, transaction) => transaction.docChanged || transaction.effects.some(effect => effect.is(refreshSavedPassages))
      ? decorate(transaction.state.doc, transaction.docChanged) : previous,
    provide: field => EditorView.decorations.from(field),
  });
}
