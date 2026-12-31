import type { MessageBoxOptions } from "../ports";
import type { ConfirmPublication } from "../../research/writing/publication";
import { withAbort } from "../../shared/abort";
import type { ActiveForest } from "../services/forest-session";

type WindowHandle = { isDestroyed?(): boolean };
export interface PublicationHost {
  session: { assertCurrent(current: ActiveForest): void };
  dialog: { showMessageBox(window: WindowHandle, options: MessageBoxOptions): Promise<{ response: number }> };
  getWindow(): WindowHandle | undefined;
}

export function confirmPublication({ session, dialog, getWindow }: PublicationHost, current: ActiveForest): ConfirmPublication {
  return async ({ action, target, content }, signal) => {
    signal.throwIfAborted();
    session.assertCurrent(current);
    const window = getWindow();
    if (!window || window.isDestroyed?.()) return false;
    const extraction = action === "extract";
    const preview = content.length > 400 ? content.slice(0, 400) + "…" : content;
    const { response } = await withAbort(dialog.showMessageBox(window, {
      type: "question", title: "Confirm Markdown file creation",
      message: extraction ? "Extract this section into a new Markdown file?"
        : action === "ocr" ? "Save recognized image text as a new Markdown file?" : "Create a Markdown file from this answer?",
      detail: (extraction ? "You can review the proposed link separately. Discarding it will keep the file.\n\n" : "") +
        (extraction ? "File: " : "Title: ") + JSON.stringify(target) + "\n\nPreview:\n" + preview,
      buttons: ["Create file", "Cancel"], defaultId: 1, cancelId: 1, noLink: true, signal,
    }), signal);
    session.assertCurrent(current);
    return response === 0 && !window.isDestroyed?.();
  };
}
