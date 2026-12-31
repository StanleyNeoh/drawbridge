import type { SentQuestion } from "../chat/sent-question";
import { imageExplanationIssue } from "../../shared/model-catalog";
import { Button, Textarea } from "@fluentui/react-components";
import { useLayoutEffect, useRef, useState } from "react";
import { FormActions, FormStatus, TaskForm } from "../components/fluent/form";
import { mountFluentSurface } from "../components/fluent/theme";
import { ipcErrorMessage } from "../ipc-error";
import { element } from "./elements";
import { contextKey, contextMenu, placePopover, type ContextAction } from "./context-menu";
import { automaticTextSelectionMenu } from "./selection-menu";
import { eventElement } from "./selection";
import { notify } from "../components/fluent/toasts";
import "./passage-actions.css";

export interface PassageQuestion {
  text: string;
  signal: AbortSignal;
}

interface PassageActions {
  label?: string;
  signal: AbortSignal;
  openingSignal?: AbortSignal;
  imageAnchor?: boolean;
  addMarkdown?(): void | Promise<void>;
  explain?(question: PassageQuestion): Promise<SentQuestion | false>;
  more?: ContextAction[];
  restoreFocus?: () => void;
  takeFocus?: boolean;
}

// A DOM selection may have focus on the document rather than on the selected text.
export function passageKeyboard(panel: HTMLElement, branch?: () => void, menuRoot = panel) {
  const owner = panel.ownerDocument;
  const releaseAutomatic = automaticTextSelectionMenu(panel, menuRoot);
  function keydown(event: KeyboardEvent) {
    const selection = owner.getSelection();
    if (selection?.isCollapsed || !selection?.rangeCount || !panel.contains(selection.anchorNode) ||
        !panel.contains(selection.focusNode) || panel.closest("[hidden]")) return;
    if (eventElement(event.target)?.closest("input,textarea,dialog,[popover]")) return;
    if (branch && event.ctrlKey && event.shiftKey && event.key === "Enter") {
      event.preventDefault(); branch(); return;
    }
    if (!contextKey(event)) return;
    const start = selection.getRangeAt(0).startContainer;
    const target = eventElement(start) ?? start.parentElement;
    if (!target) return;
    event.preventDefault();
    target.dispatchEvent(new MouseEvent("contextmenu",{bubbles:true,cancelable:true}));
  }
  owner.addEventListener("keydown",keydown);
  return () => { releaseAutomatic(); owner.removeEventListener("keydown",keydown); };
}

export async function passageActions(panel: HTMLElement, x: number, y: number, actions: PassageActions) {
  let imageIssue: string | undefined;
  if (actions.imageAnchor && actions.explain) {
    const model = await window.drawbridge.getModel().catch(() => undefined);
    imageIssue = imageExplanationIssue(model?.model);
  }
  if (actions.signal.aborted || actions.openingSignal?.aborted || !panel.isConnected) return;
  const point = { x, y };
  const prior = panel.ownerDocument.activeElement;
  const restore = actions.restoreFocus ?? (() => {
    if (prior?.isConnected && "focus" in prior && typeof prior.focus === "function") prior.focus({ preventScroll: true });
  });
  const label = actions.label ?? "Selected passage";
  contextMenu(panel, point, label, [
    ...(actions.addMarkdown ? [{ label: "Add Markdown document", run: () => {
      void Promise.resolve().then(actions.addMarkdown).catch(reason => {
        notify(ipcErrorMessage(reason), "error");
      });
    } }] : []),
    ...(actions.explain ? [{ label: "Explain this", disabledReason: imageIssue, run: () => openPassageForm(panel, point, actions.explain!, restore, actions.signal, label) }] : []),
    ...actions.more ?? [],
  ], restore, actions.takeFocus);
}

function openPassageForm(panel: HTMLElement, point: { x: number; y: number },
  action: NonNullable<PassageActions["explain"]>, restoreFocus: () => void, source: AbortSignal, label: string) {
  if (source.aborted || !panel.isConnected) return;
  const box = element("section", "wb-passage-popover");
  box.popover = "auto";
  box.setAttribute("role", "dialog");
  box.setAttribute("aria-label", label);
  const content = element("div");
  box.append(content);
  panel.append(box);

  const lifetime = new AbortController();
  const surface = mountFluentSurface(content);
  function dispose() {
    source.removeEventListener("abort", dispose);
    box.removeEventListener("toggle", onToggle);
    lifetime.abort();
    surface.dispose();
    box.remove();
  }
  function onToggle(event: ToggleEvent) {
    if (event.target === box && event.newState === "closed") dispose();
  }
  source.addEventListener("abort", dispose, { once: true });
  box.addEventListener("beforetoggle", event => {
    if (event.target === box && event.newState === "closed") lifetime.abort();
  }, { signal: lifetime.signal });
  box.addEventListener("toggle", onToggle);
  surface.render(<ExplainPrompt prompt={box} signal={lifetime.signal} action={action} restoreFocus={restoreFocus} show={input => {
    if (!box.isConnected) return;
    box.showPopover();
    placePopover(box, point);
    input.focus({ preventScroll: true });
  }} />);
}

function ExplainPrompt({ prompt, signal, action, restoreFocus, show }: {
  prompt: HTMLElement;
  signal: AbortSignal;
  action: NonNullable<PassageActions["explain"]>;
  restoreFocus(): void;
  show(input: HTMLTextAreaElement): void;
}) {
  const input = useRef<HTMLTextAreaElement>(null);
  const [pending, setPending] = useState(false);
  const [sent, setSent] = useState<SentQuestion>();
  const [error, setError] = useState("");
  useLayoutEffect(() => { if (input.current) show(input.current); }, [show]);
  return <TaskForm pending={pending} onSubmit={async event => {
    event.preventDefault();
    if (!input.current || pending || signal.aborted) return;
    setPending(true);
    setError("");
    let receipt = sent;
    try {
      if (!receipt) {
        const submitted = await action({ text: input.current.value.trim(), signal });
        if (!submitted) { if (!signal.aborted) input.current?.focus({ preventScroll: true }); return; }
        receipt = submitted;
        if (!signal.aborted) setSent(receipt);
      }
      await receipt.open();
      if (!signal.aborted) prompt.hidePopover();
    } catch (reason) {
      if (!signal.aborted) {
        setError((receipt ? "Question sent. Could not open the Conversation. " : "") + ipcErrorMessage(reason));
      }
    } finally {
      if (!signal.aborted) setPending(false);
    }
  }} onKeyDown={event => {
    if (event.key === "Escape" && !event.nativeEvent.isComposing) {
      event.preventDefault();
      prompt.hidePopover();
      restoreFocus();
    }
  }}>
    <Textarea ref={input} aria-label="Markdown content or question" placeholder="Ask a question…" rows={2} readOnly={pending || !!sent}
      onKeyDown={event => {
        if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
        event.preventDefault();
        event.currentTarget.form?.requestSubmit();
      }} />
    <FormActions>
      <Button type="submit" appearance="primary" disabled={pending}>{sent ? "Open sent Conversation" : "Explain this"}</Button>
    </FormActions>
    <FormStatus feedback={error ? { text: error, intent: "error" } : undefined}
      pending={pending ? (sent ? "Question sent. Opening Conversation…" : "Submitting question…") : undefined} />
  </TaskForm>;
}
