import { Button, Checkbox, Field, Input } from "@fluentui/react-components";
import { useRef, useState } from "react";
import type { PdfAnchorContext } from "../../nodes/shared";
import { FormActions, FormStatus, TaskForm, type FormFeedback } from "../components/fluent/form";
import { mountFluentSurface } from "../components/fluent/theme";
import { openTaskForm } from "../workbench/workbench-panel";
import "./reader-chrome.css";

type ContextForm = {
  path: string;
  saved?: PdfAnchorContext;
  save(context: PdfAnchorContext | null): Promise<void>;
  close(): void;
  setDirty(dirty: boolean): void;
};

const maximumOffset = Number.MAX_SAFE_INTEGER;
const offsetError = "Enter a nonnegative whole number of pages.";

function validOffset(value: string) {
  const number = Number(value);
  return value !== "" && Number.isSafeInteger(number) && number >= 0;
}

function PdfAnchorContextForm({ path, saved, save, close, setDirty }: ContextForm) {
  const initial = {
    whole: saved?.mode === "all-pages",
    before: String(saved?.mode === "page-window" ? saved.before : 0),
    after: String(saved?.mode === "page-window" ? saved.after : 0),
  };
  const [draft, setDraft] = useState(initial);
  const [submitted, setSubmitted] = useState(false);
  const [pending, setPending] = useState(false);
  const [feedback, setFeedback] = useState<FormFeedback>();
  const beforeInput = useRef<HTMLInputElement>(null);
  const afterInput = useRef<HTMLInputElement>(null);
  const invalidBefore = submitted && !draft.whole && !validOffset(draft.before);
  const invalidAfter = submitted && !draft.whole && !validOffset(draft.after);

  function edit(update: Partial<typeof draft>) {
    const next = { ...draft, ...update };
    setDraft(next);
    setFeedback(undefined);
    setDirty(next.whole !== initial.whole ||
      (!next.whole && (next.before !== initial.before || next.after !== initial.after)));
  }

  async function apply(context: PdfAnchorContext | null) {
    if (pending) return;
    setPending(true);
    setFeedback(undefined);
    try {
      await save(context);
    } catch (reason) {
      setFeedback({ intent: "error", text: reason instanceof Error ? reason.message : String(reason) });
      setPending(false);
      return;
    }
    setDirty(false);
    close();
  }

  return <TaskForm pending={pending} noValidate
    onKeyDownCapture={event => { if (pending && event.key === "Escape") event.preventDefault(); }}
    onSubmit={event => {
      event.preventDefault();
      setSubmitted(true);
      if (draft.whole) void apply({ kind: "pdf", mode: "all-pages" });
      else if (validOffset(draft.before) && validOffset(draft.after))
        void apply({ kind: "pdf", mode: "page-window", before: Number(draft.before), after: Number(draft.after) });
      else (validOffset(draft.before) ? afterInput : beforeInput).current?.focus();
    }}>
    <p className="db-pdf-context-source">{path}</p>
    <Checkbox label="Whole PDF" checked={draft.whole} disabled={pending}
      onChange={(_, data) => edit({ whole: data.checked === true })} />
    <div className="db-pdf-context-offsets">
      <Field label="Pages before the Anchor" validationMessage={invalidBefore ? offsetError : undefined}>
        <Input ref={beforeInput} type="number" min={0} max={maximumOffset} step={1} value={draft.before}
          disabled={pending || draft.whole} onChange={(_, data) => edit({ before: data.value })} />
      </Field>
      <Field label="Pages after the Anchor" validationMessage={invalidAfter ? offsetError : undefined}>
        <Input ref={afterInput} type="number" min={0} max={maximumOffset} step={1} value={draft.after}
          disabled={pending || draft.whole} onChange={(_, data) => edit({ after: data.value })} />
      </Field>
    </div>
    <FormStatus feedback={feedback} pending={pending ? "Saving Anchor Context…" : undefined} />
    <FormActions>
      <Button appearance="primary" type="submit" disabled={pending}>Save Anchor Context</Button>
      <Button type="button" disabled={pending || !saved} onClick={() => void apply(null)}>Reset to Anchor page</Button>
      <Button type="button" disabled={pending} onClick={close}>Cancel</Button>
    </FormActions>
  </TaskForm>;
}

export function showPdfAnchorContext(origin: HTMLElement, id: string, options: Omit<ContextForm, "close" | "setDirty">) {
  openTaskForm(origin, {
    title: "PDF Anchor Context",
    key: "pdf-anchor-context:" + id,
    mount(content, controls) {
      const surface = mountFluentSurface(content, "db-pdf-context");
      surface.render(<PdfAnchorContextForm {...options} {...controls} />);
      return surface;
    },
  });
}
