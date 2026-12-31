import { Button, Field, Input, Textarea } from "@fluentui/react-components";
import { useRef, useState } from "react";
import type { NoteRecordV1 } from "../../shared/forest-contracts";
import { FormActions, FormStatus, TaskForm } from "../components/fluent/form";
import { makeDialog, showFluentDialog } from "./annotations";

type EditOptions = {
  note: NoteRecordV1;
  openParent(): void;
  save(title: string, body: string): Promise<void>;
};

function LegacyMarkdownForm({ dialog, note, openParent, save }: EditOptions & { dialog: HTMLDialogElement }) {
  const title = useRef<HTMLInputElement>(null);
  const body = useRef<HTMLTextAreaElement>(null);
  const [pending, setPending] = useState(false);
  const [validation, setValidation] = useState<string>();
  const [error, setError] = useState<string>();

  return <TaskForm pending={pending} onSubmit={async event => {
    event.preventDefault();
    if (pending || !title.current || !body.current) return;
    if (!body.current.value.trim()) {
      setValidation("Enter Markdown content before saving.");
      body.current.focus();
      return;
    }
    setPending(true);
    setError(undefined);
    try { await save(title.current.value.trim(), body.current.value); if (dialog.open) dialog.close(); }
    catch (reason) { if (dialog.open) { setPending(false); setError(String(reason)); } }
  }}>
    <Field label="Document title" hint="Optional">
      <Input ref={title} defaultValue={note.title} readOnly={pending} />
    </Field>
    <Field label="Markdown content" required validationMessage={validation}>
      <Textarea ref={body} defaultValue={note.body} readOnly={pending} autoFocus required rows={5} resize="vertical"
        onChange={() => setValidation(undefined)} />
    </Field>
    <FormStatus feedback={error ? { text: error, intent: "error" } : undefined} pending={pending ? "Saving document…" : undefined} />
    <FormActions>
      <Button type="button" onClick={() => { dialog.close(); openParent(); }}>{note.anchor ? "Jump to anchor" : "Open parent"}</Button>
      <Button type="submit" appearance="primary" disabled={pending}>Save document</Button>
      <Button type="button" onClick={() => dialog.close()}>Cancel</Button>
    </FormActions>
  </TaskForm>;
}

export function editLegacyMarkdown(root: HTMLElement, options: EditOptions) {
  const dialog = makeDialog(root, "Edit Markdown document");
  dialog.classList.add("wb-legacy-markdown-editor");
  showFluentDialog(dialog, <LegacyMarkdownForm dialog={dialog} {...options} />);
}
