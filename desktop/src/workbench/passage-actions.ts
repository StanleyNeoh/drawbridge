import { button, element } from "./elements";
import "./passage-actions.css";

interface PassageActions {
  note(text: string): Promise<void>;
  explain(question: string): Promise<void>;
  more?: { label: string; run(): void }[];
}

// A DOM selection may have focus on the document rather than on the selected text.
export function passageKeyboard(panel: HTMLElement, branch?: () => void) {
  function keydown(event: KeyboardEvent) {
    const selection = getSelection();
    if (selection?.isCollapsed || !selection?.rangeCount || !panel.contains(selection.anchorNode) ||
        !panel.contains(selection.focusNode) || panel.closest("[hidden]")) return;
    if (event.target instanceof Element && event.target.closest("input,textarea,dialog,[popover]")) return;
    if (branch && event.ctrlKey && event.shiftKey && event.key === "Enter") {
      event.preventDefault(); branch(); return;
    }
    if (event.key !== "ContextMenu" && !(event.shiftKey && event.key === "F10")) return;
    const start = selection.getRangeAt(0).startContainer;
    const target = start instanceof Element ? start : start.parentElement;
    if (!target) return;
    event.preventDefault();
    target.dispatchEvent(new MouseEvent("contextmenu",{bubbles:true,cancelable:true}));
  }
  document.addEventListener("keydown",keydown);
  return () => document.removeEventListener("keydown",keydown);
}

export function passageActions(panel: HTMLElement, x: number, y: number, actions: PassageActions) {
  const box = element("section", "wb-passage-popover");
  box.popover = "auto";
  box.setAttribute("role","dialog");
  box.setAttribute("aria-label","Selected passage");
  const input = element("textarea");
  input.rows = 2;
  input.setAttribute("aria-label","Note or question");
  input.placeholder = "Write a note or ask a question…";
  const controls = element("div","wb-passage-buttons");
  const status = element("p");
  status.setAttribute("role","alert");
  const note = button("Add note", () => void submit(actions.note));
  note.title = "Leave the field empty to save a highlight";
  const explain = button("Explain this", () => void submit(actions.explain));
  controls.append(note,explain);
  box.append(input,controls);
  if (actions.more?.length) {
    const menu = element("div", "wb-passage-more");
    menu.setAttribute("role","menu");
    for (const action of actions.more) {
      const item = button(action.label, () => { box.hidePopover(); action.run(); });
      item.setAttribute("role","menuitem"); menu.append(item);
    }
    box.append(menu);
  }
  box.append(status);
  panel.append(box);
  async function submit(action: (text: string) => Promise<void>) {
    if (note.disabled) return;
    note.disabled = explain.disabled = true;
    try { await action(input.value.trim()); box.hidePopover(); }
    catch (reason) { status.textContent = reason instanceof Error ? reason.message : String(reason); }
    finally { note.disabled = explain.disabled = false; }
  }
  box.addEventListener("keydown", event => {
    if (event.target === input && event.key === "Enter" && !event.shiftKey && !event.isComposing) {
      event.preventDefault(); void submit(actions.explain);
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      if (event.target === input && input.value) return;
      const buttons = Array.from(box.querySelectorAll("button"));
      const idx = buttons.indexOf(document.activeElement as HTMLButtonElement);
      buttons[(idx + (event.key === "ArrowDown" ? 1 : -1) + buttons.length) % buttons.length]?.focus();
      event.preventDefault();
    }
  });
  box.addEventListener("toggle", event => { if (event.newState === "closed") box.remove(); });
  box.showPopover();
  const bounds = box.getBoundingClientRect();
  box.style.left = Math.max(4, Math.min(x + 4, innerWidth - bounds.width - 4)) + "px";
  box.style.top = Math.max(4, Math.min(y + 4, innerHeight - bounds.height - 4)) + "px";
  input.focus({preventScroll:true});
}
