import { StateEffect, StateField, type Range } from "@codemirror/state";
import { Decoration, EditorView, WidgetType, type DecorationSet } from "@codemirror/view";
import type { TaskEdit } from "./model";

type EditAction = (edit: TaskEdit, view: EditorView) => void;
type ProposalState = { edits: TaskEdit[]; locked: boolean };

export function proposalDecorations(accept: EditAction, discard: EditAction) {
  const set = StateEffect.define<ProposalState>();

  class ProposalWidget extends WidgetType {
    constructor(readonly edit: TaskEdit, readonly locked: boolean) { super(); }

    eq(other: ProposalWidget) {
      // Event handlers retain the edit ranges this widget was created with.
      const left = this.edit;
      const right = other.edit;
      return this.locked === other.locked && left.section === right.section &&
        left.from === right.from && left.to === right.to && left.original === right.original &&
        left.replacement === right.replacement && left.stale === right.stale;
    }

    toDOM(view: EditorView) {
      const edit = this.edit;
      const block = document.createElement("div");
      block.className = "md-proposal-block";
      const card = document.createElement("div");
      card.className = "md-proposal";
      card.setAttribute("role", "group");
      card.setAttribute("aria-label", `Suggested edit in ${edit.section}`);
      const name = document.createElement("div");
      name.className = "md-proposal-title";
      name.textContent = edit.stale ? `Changed since proposal · ${edit.section}` : `Suggested edit · ${edit.section}`;

      const addition = document.createElement("ins");
      addition.className = "md-proposal-addition";
      addition.textContent = edit.replacement;
      addition.setAttribute("aria-label", "Proposed replacement");

      const controls = document.createElement("div");
      controls.className = "md-proposal-actions";
      const apply = document.createElement("button");
      apply.type = "button";
      apply.textContent = "Accept";
      apply.setAttribute("aria-label", `Accept edit to ${edit.section}`);
      apply.disabled = this.locked || edit.stale;
      apply.addEventListener("click", () => accept(edit, view));

      const dismiss = document.createElement("button");
      dismiss.type = "button";
      dismiss.textContent = "Discard";
      dismiss.setAttribute("aria-label", `Discard edit to ${edit.section}`);
      dismiss.disabled = this.locked;
      dismiss.addEventListener("click", () => discard(edit, view));
      controls.append(apply, dismiss);
      card.append(name, addition);
      if (edit.stale) {
        const guidance = document.createElement("div");
        guidance.className = "md-proposal-title";
        guidance.textContent = "Refine the task to update this suggestion.";
        card.append(guidance);
      }
      card.append(controls);
      block.append(card);
      return block;
    }
  }

  const extension = StateField.define<DecorationSet>({
    create: () => Decoration.none,
    update(positions, transaction) {
      for (const effect of transaction.effects) {
        if (!effect.is(set)) continue;
        const ranges: Range<Decoration>[] = [];
        for (const edit of effect.value.edits) {
          if (!edit.stale && edit.from < edit.to) {
            ranges.push(Decoration.mark({ class: "md-proposal-removal" }).range(edit.from, edit.to));
          }
          const doc = transaction.newDoc;
          const lastLine = doc.lineAt(edit.to);
          // Anchor at a line start to preserve line breaks when native input edits the proposal text.
          const anchor = lastLine.number < doc.lines ? lastLine.to + 1 : doc.lineAt(edit.from).from;
          ranges.push(Decoration.widget({
            widget: new ProposalWidget(edit, effect.value.locked),
            block: true,
            side: -1,
          }).range(anchor));
        }
        return Decoration.set(ranges, true);
      }
      return positions.map(transaction.changes);
    },
    provide: (field) => EditorView.decorations.from(field),
  });

  return { extension, set };
}
