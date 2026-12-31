import {
  defaultKeymap, history, isolateHistory, redo, undo,
} from "@codemirror/commands";
import { markdown } from "@codemirror/lang-markdown";
import { syntaxHighlighting } from "@codemirror/language";
import { classHighlighter } from "@lezer/highlight";
import { Compartment, EditorState, Transaction, type ChangeDesc, type Extension, type Text } from "@codemirror/state";
import {
  drawSelection, EditorView, highlightActiveLineGutter, keymap, lineNumbers,
} from "@codemirror/view";


interface EditorOptions {
  doc: string;
  primaryHost: HTMLElement;
  secondaryHost: HTMLElement;
  decorations: Extension;
  onChange: (changes: ChangeDesc, doc: Text) => void;
  onContextMenu: (view: EditorView, x: number, y: number, position: number) => boolean;
}

export function createMarkdownEditors(options: EditorOptions) {
  const historyOwner = new Compartment();
  let secondary: EditorView | undefined;
  const primary: EditorView = makeView(options.primaryHost, options.doc, "Markdown editor", true);
  let active = primary;

  function views() {
    return secondary ? [primary, secondary] : [primary];
  }

  function sync(transactions: readonly Transaction[], source: EditorView) {
    const changed = transactions.filter((transaction) => transaction.docChanged);
    source.update(transactions);
    if (changed.length > 0) {
      const changes = changed.slice(1).reduce(
        (combined, transaction) => combined.compose(transaction.changes),
        changed[0].changes,
      );
      const origin = changed[changed.length - 1];
      for (const peer of views()) {
        if (peer === source) continue;
        const event = origin.annotation(Transaction.userEvent);
        const isolation = origin.annotation(isolateHistory);
        const annotations = [];
        if (origin.annotation(Transaction.addToHistory) === false) annotations.push(Transaction.addToHistory.of(false));
        if (event) annotations.push(Transaction.userEvent.of(event));
        if (isolation) annotations.push(isolateHistory.of(isolation));
        // Only the primary editor owns history. Peer selections map through the same change.
        peer.update([peer.state.update({ changes, annotations })]);
      }
      options.onChange(changes, source.state.doc);
    }
  }

  function makeView(parent: HTMLElement, doc: Text | string, label: string, ownsHistory: boolean): EditorView {
    return new EditorView({
      parent,
      state: EditorState.create({
        doc,
        extensions: [
          lineNumbers(),
          highlightActiveLineGutter(),
          drawSelection(),
          EditorView.lineWrapping,
          EditorView.contentAttributes.of({ "aria-label": label, tabindex: "0" }),
          markdown(),
          syntaxHighlighting(classHighlighter),
          ownsHistory ? historyOwner.of(history()) : [],
          options.decorations,
          EditorView.domEventHandlers({
            contextmenu(event, view) {
              if (!options.onContextMenu(view, event.clientX, event.clientY, view.posAtCoords({ x: event.clientX, y: event.clientY }) ?? view.state.selection.main.head)) return false;
              event.preventDefault();
              return true;
            },
            keydown(event, view) {
              if (event.key !== "ContextMenu" && !(event.shiftKey && event.key === "F10")) return false;
              const at = view.coordsAtPos(view.state.selection.main.head);
              if (!at || !options.onContextMenu(view, at.left, at.bottom, view.state.selection.main.head)) return false;
              event.preventDefault();
              return true;
            },
            focus: (_event, view) => {
              active = view;
            },
          }),
          keymap.of([
            {
              key: "Mod-z",
              run: () => undo(primary),
              shift: () => redo(primary),
              preventDefault: true,
            },
            { key: "Mod-y", run: () => redo(primary), preventDefault: true },
            ...defaultKeymap,
          ]),
        ],
      }),
      dispatchTransactions: sync,
    });
  }

  return {
    views,
    // The prior revision's undo and redo stacks cannot safely be replayed
    // against a fully replaced document, even when the peer initiated the reload.
    reload(text: string) {
      primary.dispatch({ effects: historyOwner.reconfigure([]) });
      try {
        primary.dispatch({ changes: { from: 0, to: primary.state.doc.length, insert: text },
          annotations: Transaction.addToHistory.of(false) });
      } finally { primary.dispatch({ effects: historyOwner.reconfigure(history()) }); }
    },
    current: () => active,
    focus(view = active) {
      (views().includes(view) ? view : primary).focus();
    },
    setSplit(split: boolean) {
      if (split && !secondary) {
        secondary = makeView(options.secondaryHost, primary.state.doc, "Second Markdown editor", false);
      } else if (!split && secondary) {
        if (active === secondary) active = primary;
        secondary.destroy();
        secondary = undefined;
      }
    },
  };
}
