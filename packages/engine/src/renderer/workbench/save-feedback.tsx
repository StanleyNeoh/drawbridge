import { Button } from "@fluentui/react-components";
import { useState } from "react";
import { FormActions, FormStatus, TaskForm } from "../components/fluent/form";
import { loadingIndicator } from "../components/fluent/loading-indicator";
import { makeDialog, showFluentDialog } from "./annotations";
import type { createMarkdownWrites, SaveState } from "./panels/markdown-writes";

export function saveIndicator(state: SaveState) {
  const indicator = loadingIndicator(state.status === "saving" ? "Saving changes" : "Unsaved changes");
  indicator.classList.add("wb-save-indicator");
  if (state.status === "failed") {
    indicator.dataset.failed = "";
    indicator.title = "Unsaved changes. " + state.error + " Retry Save in the document.";
  }
  return indicator;
}

function CloseUnsavedForm({ dialog, ids, writes }: { dialog: HTMLDialogElement; ids: string[];
  writes: ReturnType<typeof createMarkdownWrites> }) {
  const [pending, setPending] = useState(false);
  const errors = () => ids.flatMap(id => {
    const draft = writes.draft(id);
    return draft ? [draft.file.relativePath + ": " + (writes.state(id)?.error ?? "Unsaved changes")] : [];
  }).join("\n");
  const [error, setError] = useState(errors);
  return <TaskForm pending={pending} onSubmit={async event => {
    event.preventDefault();
    if (pending) return;
    setPending(true);
    await writes.retry(ids);
    if (!ids.some(id => writes.draft(id))) dialog.close("saved");
    else { setError(errors()); setPending(false); }
  }}>
    <p>Your latest changes are still in the editor. Retry saving or keep working. Discard Changes closes these tabs without the unsaved edits.</p>
    <FormStatus feedback={error ? { text: error, intent: "error" } : undefined} pending={pending ? "Saving changes…" : undefined} />
    <FormActions>
      <Button type="button" autoFocus disabled={pending} onClick={() => dialog.close()}>Cancel</Button>
      <Button type="button" disabled={pending} onClick={() => dialog.close("discard")}>Discard Changes</Button>
      <Button type="submit" appearance="primary" disabled={pending}>Retry Save</Button>
    </FormActions>
  </TaskForm>;
}

export async function confirmSavedChanges(owner: HTMLElement, ids: string[], writes: ReturnType<typeof createMarkdownWrites>) {
  await writes.settle(ids);
  const unsaved = ids.filter(id => writes.draft(id));
  if (!unsaved.length) return true;
  const dialog = makeDialog(owner, "Unsaved changes");
  const result = new Promise<boolean>(resolve => dialog.addEventListener("close", () => {
    if (dialog.returnValue === "discard") writes.discard(unsaved);
    resolve(dialog.returnValue === "discard" || dialog.returnValue === "saved");
  }, { once: true }));
  showFluentDialog(dialog, <CloseUnsavedForm dialog={dialog} ids={unsaved} writes={writes} />);
  return result;
}
