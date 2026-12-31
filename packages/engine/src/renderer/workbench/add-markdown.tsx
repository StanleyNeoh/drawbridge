import { Button, Field, Input } from "@fluentui/react-components";
import { useEffect, useRef, useState } from "react";
import type { ForestNodeRef } from "../../shared/forest-contracts";
import type { MarkdownBranchDraft, MarkdownBranchResult } from "../../shared/host-contracts";
import { FormActions, FormStatus, TaskForm, type FormFeedback } from "../components/fluent/form";
import { mountFluentSurface } from "../components/fluent/theme";
import { anchorSelectionLabel } from "./anchor-destinations";
import type { ChooseParentAnchor, ParentAnchorSelection } from "./change-parent";
import { openTaskForm } from "./workbench-panel";
import "./add-markdown.css";

type AddMarkdownOptions = {
  parent: ForestNodeRef;
  parentTitle: string;
  initialSelection?: ParentAnchorSelection;
  save(draft: MarkdownBranchDraft): Promise<MarkdownBranchResult>;
  openSaved(id: string, signal: AbortSignal, close: () => void): Promise<void>;
  chooseAnchor: ChooseParentAnchor;
  errorMessage(reason: unknown): string;
};

type FormOptions = AddMarkdownOptions & { signal: AbortSignal; close(): void; focus(): void; setDirty(dirty: boolean): void };
const requiredTitle = "Enter a document title before saving.";

function AddMarkdownForm({ parent, parentTitle, initialSelection, save, openSaved, chooseAnchor, errorMessage, signal, close, focus, setDirty }: FormOptions) {
  const [title, setTitle] = useState("");
  const [submitted, setSubmitted] = useState(false);
  const [pending, setPending] = useState(false);
  const [choosing, setChoosing] = useState(false);
  const [selection, setSelection] = useState(initialSelection);
  const [availability, setAvailability] = useState<"anchor-unavailable" | "parent-unavailable">();
  const [feedback, setFeedback] = useState<FormFeedback>();
  const cancelPicker = useRef<(() => void) | undefined>(undefined);
  const titleInput = useRef<HTMLInputElement>(null);
  const saveButton = useRef<HTMLButtonElement>(null);
  const restoreSaveFocus = useRef(false);

  useEffect(() => () => cancelPicker.current?.(), []);
  useEffect(() => {
    if (restoreSaveFocus.current && !pending) {
      restoreSaveFocus.current = false;
      saveButton.current?.focus();
    }
  }, [pending, selection]);

  function selectAnchor(origin: HTMLElement) {
    setChoosing(true);
    cancelPicker.current = chooseAnchor(origin, parent, next => {
      cancelPicker.current = undefined;
      setChoosing(false);
      if (next) {
        setSelection(structuredClone(next));
        setAvailability(undefined);
        setFeedback(undefined);
        focus();
        restoreSaveFocus.current = true;
      }
    }, focus);
  }

  async function submit(useAnchor: boolean) {
    if (pending) return;
    setSubmitted(true);
    if (!title.trim()) { titleInput.current?.focus(); return; }
    setPending(true);
    setFeedback(undefined);
    try {
      const result = await save({ parent, title: title.trim(), body: "",
        anchor: useAnchor ? selection?.anchor : undefined,
        capture: useAnchor ? selection?.capture : undefined });
      if (result.status === "saved") {
        await openSaved(result.id, signal, () => { setDirty(false); close(); });
        return;
      }
      if (signal.aborted) return;
      setAvailability(result.status);
    } catch (reason) {
      if (!signal.aborted) setFeedback({ text: errorMessage(reason), intent: "error" });
    } finally {
      if (!signal.aborted) setPending(false);
    }
  }

  const status = availability === "anchor-unavailable"
    ? { text: "The Anchor changed or is unavailable. Select a new Anchor or save under the whole Parent.", intent: "error" as const }
    : availability === "parent-unavailable" ? { text: "The Parent is unavailable.", intent: "error" as const } : undefined;

  return <TaskForm aria-label="Add Markdown document" pending={pending} noValidate
      onKeyDown={event => {
        if (event.key === "Escape" && pending) event.preventDefault();
      }}
      onSubmit={event => { event.preventDefault(); if (availability !== "anchor-unavailable" && !choosing) void submit(true); }}>
      <div className="db-markdown-draft-source" aria-label="Draft source">
        <strong>{parentTitle}</strong>
        <div>{selection ? anchorSelectionLabel(selection.anchor) : "Whole Parent"}</div>
      </div>
      <Field label="Document title" required validationMessage={submitted && !title.trim() ? requiredTitle : undefined}>
        <Input ref={titleInput} value={title} readOnly={pending} onChange={(_, data) => {
          setTitle(data.value);
          setDirty(Boolean(data.value));
        }} />
      </Field>
      <FormStatus feedback={feedback ?? status} pending={pending ? "Saving document…" :
        choosing ? "Choose Use as destination Anchor in the Parent." : undefined} />
      <FormActions>
        {availability === "anchor-unavailable" ? <>
          <Button type="button" appearance="primary" disabled={pending || choosing} onClick={event => selectAnchor(event.currentTarget)}>
            Select new Anchor
          </Button>
          <Button type="button" disabled={pending || choosing} onClick={() => void submit(false)}>Save without Anchor</Button>
        </> : <Button ref={saveButton} appearance="primary" type="submit" disabled={pending || choosing}>Save document</Button>}
        <Button type="button" disabled={pending} onClick={close}>Cancel</Button>
      </FormActions>
    </TaskForm>;
}

export function showAddMarkdown(origin: HTMLElement, options: AddMarkdownOptions) {
  openTaskForm(origin, {
    title: "Add Markdown document",
    mount(content, controls) {
      const lifetime = new AbortController();
      const surface = mountFluentSurface(content, "db-markdown-draft");
      surface.render(<AddMarkdownForm {...options} {...controls} signal={lifetime.signal} />);
      return { refresh: surface.refresh, dispose() { lifetime.abort(); surface.dispose(); } };
    },
  });
}
