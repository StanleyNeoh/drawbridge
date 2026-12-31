import { StateEffect, StateField } from "@codemirror/state";
import { Decoration, EditorView, keymap, WidgetType } from "@codemirror/view";
import { markdownWithoutTags } from "../../shared/markdown-anchors";

export function writingContext(document: string, head: number) {
  const { text, links } = markdownWithoutTags(document);
  const previous = links.findLast(link => link.from < head);
  const position = Math.max(head, previous?.to ?? 0);
  const offset = position - (previous ? previous.to - previous.offset : 0);
  return { position, prefix: text.slice(0, offset), suffix: text.slice(offset) };
}

class Completion extends WidgetType {
  constructor(readonly text: string) { super(); }
  toDOM() {
    const span = document.createElement("span");
    span.className = "md-completion";
    span.textContent = this.text;
    return span;
  }
}

export function inlineWriting(suggest: (prefix: string, suffix: string, signal: AbortSignal) => Promise<string>, available: () => boolean,
  announce: (message: string) => void) {
  const show = StateEffect.define<{ text: string; position: number } | undefined>();
  let requestId = 0;
  let pending: AbortController | undefined;
  const value = StateField.define<{ text: string; position: number } | undefined>({
    create: () => undefined,
    update(old, tr) {
      for (const effect of tr.effects) if (effect.is(show)) return effect.value;
      return tr.docChanged || tr.selection || tr.reconfigured ? undefined : old;
    },
    provide: field => EditorView.decorations.compute([field, "selection"], state => {
      const suggestion = state.field(field);
      return suggestion?.text ? Decoration.set([Decoration.widget({
        widget: new Completion(suggestion.text), side: 1,
      }).range(suggestion.position)]) : Decoration.none;
    }),
  });
  async function request(view: EditorView) {
    if (!available() || !view.state.selection.main.empty) return;
    const { doc, selection } = view.state;
    const { position, prefix, suffix } = writingContext(doc.toString(), selection.main.head);
    const id = ++requestId;
    pending?.abort();
    pending = new AbortController();
    try {
      const text = await suggest(prefix, suffix, pending.signal);
      if (id !== requestId || !available() || !view.dom.isConnected || view.state.doc !== doc || !view.state.selection.eq(selection)) return;
      view.dispatch({ effects: show.of({ text, position }) });
      announce("Writing suggestion available. Tab accepts and Escape dismisses.");
    } catch (error) { if (id === requestId) announce(String(error)); }
    finally { if (id === requestId) pending = undefined; }
  }
  return { request, extension: [value, keymap.of([
    { key: "Escape", run: view => {
      if (!pending && !view.state.field(value)) return false;
      requestId++;
      pending?.abort();
      pending = undefined;
      view.dispatch({ effects: show.of(undefined) }); announce("Suggestion dismissed."); return true;
    } },
    { key: "Tab", run: view => {
      const suggestion = view.state.field(value);
      if (!suggestion?.text || !available()) return false;
      const { position, text: insert } = suggestion;
      view.dispatch({ changes: { from: position, insert }, selection: { anchor: position + insert.length }, userEvent: "input" });
      announce("Suggestion inserted."); return true;
    } },
  ])] };
}
