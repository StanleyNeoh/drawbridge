import { button, element } from "./elements";
import { contextKey, contextMenu, placePopover, type ContextAction } from "./context-menu";
import "./passage-actions.css";

interface PassageActions {
  note?(text: string): Promise<void>;
  explain?(question: string): Promise<void>;
  more?: ContextAction[];
  restoreFocus?: () => void;
}

// A DOM selection may have focus on the document rather than on the selected text.
export function passageKeyboard(panel: HTMLElement, branch?: () => void) {
  const owner = panel.ownerDocument;
  function keydown(event: KeyboardEvent) {
    const selection = owner.getSelection();
    if (selection?.isCollapsed || !selection?.rangeCount || !panel.contains(selection.anchorNode) ||
        !panel.contains(selection.focusNode) || panel.closest("[hidden]")) return;
    if (event.target instanceof Element && event.target.closest("input,textarea,dialog,[popover]")) return;
    if (branch && event.ctrlKey && event.shiftKey && event.key === "Enter") {
      event.preventDefault(); branch(); return;
    }
    if (!contextKey(event)) return;
    const start = selection.getRangeAt(0).startContainer;
    const target = start instanceof Element ? start : start.parentElement;
    if (!target) return;
    event.preventDefault();
    target.dispatchEvent(new MouseEvent("contextmenu",{bubbles:true,cancelable:true}));
  }
  owner.addEventListener("keydown",keydown);
  return () => owner.removeEventListener("keydown",keydown);
}

export function passageActions(panel: HTMLElement, x: number, y: number, actions: PassageActions) {
  const point = { x, y };
  const prior = panel.ownerDocument.activeElement;
  const restore = actions.restoreFocus ?? (() => {
    if (prior instanceof HTMLElement) prior.focus({ preventScroll: true });
  });
  contextMenu(panel, point, "Selected passage", [
    ...(actions.note ? [{ label: "Add Markdown document", run: () => openPassageForm(panel, point, "Add Markdown document", actions.note!, restore) }] : []),
    ...(actions.explain ? [{ label: "Explain this", run: () => openPassageForm(panel, point, "Explain this", actions.explain!, restore) }] : []),
    ...actions.more ?? [],
  ], restore);
}

function openPassageForm(panel: HTMLElement, point: { x: number; y: number }, label: string,
  action: (text: string) => Promise<void>, restoreFocus: () => void) {
  const box = element("section", "wb-passage-popover");
  box.popover = "auto";
  box.setAttribute("role","dialog");
  box.setAttribute("aria-label","Selected passage");
  const input = element("textarea");
  input.rows = 2;
  input.setAttribute("aria-label","Markdown content or question");
  const addsMarkdown = label === "Add Markdown document";
  input.placeholder = addsMarkdown ? "Write Markdown…" : "Ask a question…";
  const controls = element("div","wb-passage-buttons");
  const status = element("p");
  status.setAttribute("role","alert");
  const confirm = button(label, () => void submit());
  controls.append(confirm);
  box.append(input, controls, status);
  panel.append(box);
  async function submit() {
    if (confirm.disabled) return;
    const text = input.value.trim();
    if (addsMarkdown && !text) {
      status.textContent = "Enter Markdown content before saving.";
      input.focus();
      return;
    }
    confirm.disabled = true;
    try { await action(text); box.hidePopover(); }
    catch (reason) { status.textContent = reason instanceof Error ? reason.message : String(reason); }
    finally { confirm.disabled = false; }
  }
  box.addEventListener("keydown", event => {
    if (event.target === input && event.key === "Enter" && !event.shiftKey && !event.isComposing) {
      event.preventDefault(); void submit();
    } else if (event.key === "Escape") {
      event.preventDefault(); box.hidePopover(); restoreFocus();
    }
  });
  box.addEventListener("toggle", event => { if (event.newState === "closed") box.remove(); });
  box.showPopover();
  placePopover(box, point);
  input.focus({preventScroll:true});
}
