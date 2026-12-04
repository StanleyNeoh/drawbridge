import { StateEffect, StateField } from "@codemirror/state";
import { Decoration, EditorView, keymap, WidgetType } from "@codemirror/view";

class Completion extends WidgetType {
  constructor(readonly text: string) { super(); }
  toDOM() {
    const span = document.createElement("span");
    span.className = "md-completion";
    span.textContent = this.text;
    return span;
  }
}

export function inlineWriting(suggest: (prefix: string, suffix: string) => Promise<string>, available: () => boolean,
  announce: (message: string) => void) {
  const show = StateEffect.define<string>();
  let requestId = 0;
  let requesting = false;
  const value = StateField.define<string>({
    create: () => "",
    update(old, tr) {
      for (const effect of tr.effects) if (effect.is(show)) return effect.value;
      return tr.docChanged || tr.selection || tr.reconfigured ? "" : old;
    },
    provide: field => EditorView.decorations.compute([field, "selection"], state => {
      const text = state.field(field);
      return text ? Decoration.set([Decoration.widget({ widget: new Completion(text), side: 1 }).range(state.selection.main.head)]) : Decoration.none;
    }),
  });
  async function request(view: EditorView) {
    if (!available() || !view.state.selection.main.empty) return;
    const { doc, selection } = view.state;
    const head = selection.main.head;
    const id = ++requestId;
    requesting = true;
    try {
      const text = await suggest(doc.sliceString(Math.max(0, head - 800), head), doc.sliceString(head, Math.min(doc.length, head + 800)));
      if (id !== requestId || !available() || !view.dom.isConnected || view.state.doc !== doc || !view.state.selection.eq(selection)) return;
      view.dispatch({ effects: show.of(text) });
      announce("Writing suggestion available. Tab accepts and Escape dismisses.");
    } catch (error) { if (id === requestId) announce(String(error)); }
    finally { if (id === requestId) requesting = false; }
  }
  return { request, extension: [value, keymap.of([
    { key: "Alt-/", run: view => { void request(view); return true; } },
    { key: "Escape", run: view => {
      if (!requesting && !view.state.field(value)) return false;
      requestId++;
      requesting = false;
      view.dispatch({ effects: show.of("") }); announce("Suggestion dismissed."); return true;
    } },
    { key: "Tab", run: view => {
      const text = view.state.field(value);
      if (!text || !available()) return false;
      view.dispatch(view.state.replaceSelection(text)); announce("Suggestion inserted."); return true;
    } },
  ])] };
}
