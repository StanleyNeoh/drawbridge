import type { ChangeDesc, Text } from "@codemirror/state";

export interface TaskEdit {
  section: string;
  from: number;
  to: number;
  original: string;
  replacement: string;
  stale: boolean;
}

export function mapTaskEdits(edits: TaskEdit[], changes: ChangeDesc, doc: Text): TaskEdit[] {
  return edits.map((edit) => {
    const from = changes.mapPos(edit.from, 1);
    const to = changes.mapPos(edit.to, -1);
    if (!edit.stale && from <= to && doc.sliceString(from, to) === edit.original) {
      return { ...edit, from, to };
    }
    return {
      ...edit,
      from: changes.mapPos(edit.from, -1),
      to: changes.mapPos(edit.to, 1),
      stale: true,
    };
  });
}
