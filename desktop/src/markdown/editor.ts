import {
  defaultKeymap, history, isolateHistory, redo, undo,
} from "@codemirror/commands";
import { markdown } from "@codemirror/lang-markdown";
import { syntaxHighlighting } from "@codemirror/language";
import { classHighlighter } from "@lezer/highlight";
import {
  Compartment, EditorState, Transaction, type ChangeDesc, type Extension, type Text,
} from "@codemirror/state";
import {
  drawSelection, EditorView, highlightActiveLineGutter, keymap, lineNumbers,
} from "@codemirror/view";

interface EditorOptions {
  doc: string;
  primaryHost: HTMLElement;
  secondaryHost: HTMLElement;
  decorations: Extension;
  onSelection: () => void;
  onChange: (changes: ChangeDesc, doc: Text) => void;
  onTask: (view: EditorView) => boolean;
}

export function createMarkdownEditors(options: EditorOptions) {
  const readOnly = new Compartment();
  let locked = false;
  let secondary: EditorView | undefined;
  const primary: EditorView = makeView(options.primaryHost, options.doc, "Markdown editor", true);
  let active = primary;

  function views() {
    return secondary ? [primary, secondary] : [primary];
  }

  function lockExtension(): Extension {
    return [
      EditorState.readOnly.of(locked),
      EditorView.editable.of(!locked),
      EditorView.contentAttributes.of({ "aria-readonly": String(locked) }),
    ];
  }

  function sync(transactions: readonly Transaction[], source: EditorView) {
    const changed = transactions.filter((transaction) => transaction.docChanged);
    if (locked && changed.length > 0) return;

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
        if (event) annotations.push(Transaction.userEvent.of(event));
        if (isolation) annotations.push(isolateHistory.of(isolation));
        // Only the primary editor owns history. Peer selections map through the same change.
        peer.update([peer.state.update({ changes, annotations })]);
      }
      options.onChange(changes, source.state.doc);
    }
    if (source === active && (changed.length > 0 || transactions.some((tr) => tr.selection))) {
      options.onSelection();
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
          readOnly.of(lockExtension()),
          markdown(),
          syntaxHighlighting(classHighlighter),
          ownsHistory ? history() : [],
          options.decorations,
          EditorView.domEventHandlers({
            focus: (_event, view) => {
              active = view;
              options.onSelection();
            },
          }),
          keymap.of([
            { key: "Mod-Shift-Enter", run: options.onTask },
            {
              key: "Mod-z",
              run: () => locked || undo(primary),
              shift: () => locked || redo(primary),
              preventDefault: true,
            },
            { key: "Mod-y", run: () => locked || redo(primary), preventDefault: true },
            ...defaultKeymap,
          ]),
        ],
      }),
      dispatchTransactions: sync,
    });
  }

  return {
    views,
    current: () => active,
    focus(view = active) {
      (views().includes(view) ? view : primary).focus();
    },
    setLocked(value: boolean) {
      locked = value;
      for (const view of views()) view.dispatch({ effects: readOnly.reconfigure(lockExtension()) });
    },
    setSplit(split: boolean) {
      if (split && !secondary) {
        secondary = makeView(options.secondaryHost, primary.state.doc, "Second Markdown editor", false);
      } else if (!split && secondary) {
        if (active === secondary) active = primary;
        secondary.destroy();
        secondary = undefined;
        options.onSelection();
      }
    },
  };
}
