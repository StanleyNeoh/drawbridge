import { isolateHistory } from "@codemirror/commands";
import { Transaction } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import { createMarkdownEditors } from "./editor";
import { mapTaskEdits, type TaskEdit } from "./model";
import { proposalDecorations } from "./proposals";
import "./markdown.css";
import type { QuotedRange } from "../shared/forest-contracts";
import { inlineWriting } from "./inline";
import type { MarkdownAnchorV1 } from "../shared/forest-contracts";
import { previewRange, researchPreview, selectedPreviewQuote } from "./preview";
import { locateQuote, markdownPassages, refreshSavedPassages, type SavedMarkdownPassage } from "./passages";
import { passageHover } from "../workbench/passage-hover";
import { passageActions, passageKeyboard } from "../workbench/passage-actions";

interface OpenDocument {
  removePassage?(anchor: MarkdownAnchorV1): void;
  onPassageContext?(event: MouseEvent, anchor: MarkdownAnchorV1): void;
  savedPassages?(): SavedMarkdownPassage[];
  externalText(): Promise<string | undefined>;
  openLink(href: string): void;
  complete(prefix: string): Promise<string>;
  name: string;
  content: string;
  change(text: string): void;
  ask(selection?: QuotedRange): Promise<void>;
  note(selection: QuotedRange, body: string): Promise<void>;
  explain(selection: QuotedRange, question: string): Promise<void>;
  propose(quote: string, instruction: string, signal: AbortSignal): Promise<TaskEdit[]>;
}

export function mountMarkdown(root: HTMLElement, file: OpenDocument) {
  root.innerHTML = `
    <div class="md-workspace">
      <div class="md-filebar">
        <h1></h1>
        <div class="md-file-actions">
          <button id="md-split" class="md-icon" type="button" aria-label="Split editor" title="Split editor" aria-pressed="false"><span aria-hidden="true"></span></button>
        </div>
      </div>
      <div class="md-context-menu" id="md-menu" popover="auto" role="menu" aria-label="Markdown selection">
        <button id="md-task-action" type="button" role="menuitem" aria-controls="md-task" aria-keyshortcuts="Control+Shift+Enter">Add task</button>
        <button id="md-remove-passage" type="button" role="menuitem" hidden>Delete passage</button>
      </div>
      <div class="md-body">
        <div class="md-panes">
          <div class="md-pane">
            <div class="md-pane-title">Main editor</div>
            <div class="md-editor" id="md-primary"></div>
          </div>
          <div class="md-pane" id="md-secondary-pane" hidden>
            <div class="md-pane-title">Second view</div>
            <div class="md-editor" id="md-secondary"></div>
          </div>
        </div>
        <aside id="md-task" class="md-task" aria-labelledby="md-task-title" hidden>
          <div class="md-task-header">
            <h2 id="md-task-title">Task chat</h2>
            <button id="md-collapse" class="md-icon" type="button" aria-label="Collapse" title="Collapse task chat"><span aria-hidden="true"></span></button>
          </div>
          <div class="md-task-thread">
            <figure class="md-context">
              <figcaption>Selected text</figcaption>
              <blockquote id="md-excerpt"></blockquote>
            </figure>
            <ol class="md-turns" id="md-turns" aria-label="Task conversation"></ol>
          </div>
          <form class="md-composer" id="md-form">
            <label id="md-request-label" for="md-request">Edit request</label>
            <textarea id="md-request" rows="3" required placeholder="Describe edits anywhere in this file" aria-describedby="md-request-hint"></textarea>
            <div class="md-composer-actions">
              <button class="md-send" id="md-send" type="submit">Send</button>
              <button id="md-cancel" type="button" hidden>Cancel request</button>
            </div>
            <div class="md-hint" id="md-request-hint">Ctrl+Enter to send</div>
          </form>
        </aside>
      </div>
      <div class="md-status" role="status">
        <span id="md-edit-status">Right-click a selection to add a task, or press Ctrl+Shift+Enter.</span>
        <span id="md-preview-status" hidden>Right-click selected text to add a note or ask a question.</span>
      </div>
    </div>
  `;

  const nodes = new Map(Array.from(root.querySelectorAll<HTMLElement>("[id]"), node => [node.id, node]));
  const get = <T extends HTMLElement = HTMLElement>(id: string) => nodes.get(id)! as T;
  const task = get("md-task");
  const menu = get("md-menu");
  const taskAction = get<HTMLButtonElement>("md-task-action");
  const deleteAction = get<HTMLButtonElement>("md-remove-passage");
  let menuAnchor: MarkdownAnchorV1 | undefined;
  deleteAction.addEventListener("click", () => { menu.hidePopover(); if (menuAnchor) file.removePassage?.(menuAnchor); });
  const splitAction = get<HTMLButtonElement>("md-split");
  const secondaryPane = get("md-secondary-pane");
  const form = get<HTMLFormElement>("md-form");
  const input = get<HTMLTextAreaElement>("md-request");
  const send = get<HTMLButtonElement>("md-send");
  const cancel = get<HTMLButtonElement>("md-cancel");
  const turns = get<HTMLOListElement>("md-turns");
  const status = get("md-edit-status");
  const previewStatus = get("md-preview-status");
  const editHint = status.textContent;
  const previewHint = previewStatus.textContent;
  const currentStatus = () => rendered ? previewStatus : status;
  const ask = document.createElement("button");
  root.querySelector("h1")!.textContent = file.name;
  ask.type = "button";
  ask.textContent = "Ask about source";
  root.querySelector(".md-file-actions")!.prepend(ask);
  ask.addEventListener("click", () => void file.ask().catch(error => { currentStatus().textContent = String(error); }));
  let taskEditor: EditorView | undefined;
  let proposals: TaskEdit[] = [];
  let requesting: AbortController | undefined;
  let hasResponse = false;
  let syncing = false;

  const decoration = proposalDecorations(acceptEdit, discardEdit);
  const inline = inlineWriting(file.complete, () => !requesting && !proposals.length,
    message => { status.textContent = message; });
  const suggest = document.createElement("button");
  suggest.type = "button";
  suggest.textContent = "Suggest";
  suggest.title = "Suggest a continuation (Alt+/)";
  suggest.addEventListener("click", () => {
    const view = editors.current(); view.focus(); void inline.request(view);
  });
  root.querySelector(".md-file-actions")!.append(suggest);
  const editors = createMarkdownEditors({
    primaryHost: get("md-primary"),
    secondaryHost: get("md-secondary"),
    doc: file.content,
    decorations: [decoration.extension, inline.extension, markdownPassages(() => file.savedPassages?.() ?? [])],
    onChange(changes, doc) {
      if (!syncing) file.change(doc.toString());
      if (proposals.length === 0) return;
      const updated = mapTaskEdits(proposals, changes, doc);
      const changed = updated.filter((edit, index) => edit.stale && !proposals[index].stale);
      proposals = updated;
      if (changed.length) {
        const sections = changed.map((edit) => edit.section).join(" and ");
        status.textContent = `${sections} changed. Refine the task to update the affected suggestions.`;
      }
      showProposals();
    },
    onTask: showTask,
    onContextMenu(view, x, y) {
      const position = view.posAtCoords({x,y}) ?? view.state.selection.main.head;
      const text = view.state.doc.toString();
      menuAnchor = file.savedPassages?.().find(entry => {
        const from = locateQuote(text, entry.anchor.text, entry.sameRevision);
        return from >= 0 && position >= from && position < from + entry.anchor.text.quote.length;
      })?.anchor;
      const {from,to,empty} = view.state.selection.main;
      if (!empty) {
        const quote = {from, to, quote:text.slice(from,to), prefix:text.slice(Math.max(0,from-32),from), suffix:text.slice(to,to+32)};
        const saved = menuAnchor;
        const more = [{label: taskEditor ? "Open task chat" : "Add task", run:() => { showTask(view); }}];
        if (saved && file.removePassage) more.push({label:"Delete passage", run:()=>file.removePassage!(saved)});
        passageActions(root, x, y, {note:body=>file.note(quote,body), explain:question=>file.explain(quote,question), more});
        return true;
      }
      deleteAction.hidden = !menuAnchor || !file.removePassage;
      taskAction.hidden = view.state.selection.main.empty && !taskEditor;
      if (taskAction.hidden && deleteAction.hidden) return false;
      menuView = view;
      menu.style.left = x + "px";
      menu.style.top = y + "px";
      taskAction.textContent = taskEditor ? "Open task chat" : "Add task";
      menu.showPopover();
      const bounds = menu.getBoundingClientRect();
      menu.style.left = Math.max(0, Math.min(x, window.innerWidth - bounds.width)) + "px";
      menu.style.top = Math.max(0, Math.min(y, window.innerHeight - bounds.height)) + "px";
      (taskAction.hidden ? deleteAction : taskAction).focus();
      return true;
    },
  });
  let menuView: EditorView | undefined;
  const previewPassage = passageHover(root);
  root.addEventListener("pointerover", event => {
    const marker = event.target instanceof Element && event.target.closest<HTMLElement>(".md-saved-passage");
    if (marker) previewPassage.show(marker.dataset.passagePreview || "", event.clientX, event.clientY);
    else previewPassage.hide();
  });
  function clearSelection(event: PointerEvent) {
    if (event.button !== 0 || !(event.target instanceof Element) || root.contains(event.target) ||
        event.target.closest("dialog,[popover]") || taskEditor) return;
    for (const view of editors.views()) {
      const selection = view.state.selection.main;
      if (!selection.empty) view.dispatch({selection: {anchor: selection.head}});
    }
  }
  document.addEventListener("pointerdown", clearSelection, true);
  menu.addEventListener("keydown", event => {
    if ((event.key === "ArrowUp" || event.key === "ArrowDown") && !taskAction.hidden && !deleteAction.hidden) {
      event.preventDefault();
      (document.activeElement === taskAction ? deleteAction : taskAction).focus();
      return;
    }
    if (event.key !== "Escape" && event.key !== "Tab") return;
    event.preventDefault();
    menu.hidePopover();
    editors.focus(menuView);
  });
  function followLink() {
    const view = editors.current();
    const position = view.state.selection.main.head;
    const line = view.state.doc.lineAt(position);
    for (const match of line.text.matchAll(/\[[^\]]*\]\(([^)\n]+)\)/g)) {
      if (position >= line.from + match.index && position <= line.from + match.index + match[0].length) {
        file.openLink(match[1]);
        return true;
      }
    }
    return false;
  }
  const preview = document.createElement("button");
  preview.type = "button";
  preview.textContent = "Preview";
  preview.setAttribute("aria-pressed", "false");
  const panes = root.querySelector<HTMLElement>(".md-panes")!;
  let rendered: HTMLElement | undefined;
  let releasePreviewKeys: (()=>void) | undefined;
  const previewMarks = new Map<Range, SavedMarkdownPassage>();
  function clearPreviewMarks() {
    const highlights = CSS.highlights.get("md-saved-passage");
    for (const range of previewMarks.keys()) highlights?.delete(range);
    previewMarks.clear();
    previewPassage.hide();
  }
  function updatePreviewMarks() {
    clearPreviewMarks();
    if (!rendered) return;
    const text = editors.current().state.doc.toString();
    const highlights = CSS.highlights.get("md-saved-passage") ?? new Highlight();
    CSS.highlights.set("md-saved-passage", highlights);
    for (const entry of file.savedPassages?.() ?? []) {
      const saved = entry.anchor.text;
      const from = locateQuote(text, saved, entry.sameRevision);
      if (from < 0) continue;
      const range = previewRange(rendered, {...saved, from, to:from + saved.quote.length});
      if (range) { highlights.add(range); previewMarks.set(range,entry); }
    }
  }
  function previewMarkAt(event: MouseEvent) {
    for (const [range, entry] of previewMarks) {
      if (Array.from(range.getClientRects()).some(rect => event.clientX >= rect.left && event.clientX < rect.right &&
        event.clientY >= rect.top && event.clientY < rect.bottom)) return entry;
    }
  }
  function togglePreview() {
    if (rendered) {
      releasePreviewKeys?.(); releasePreviewKeys = undefined;
      clearPreviewMarks();
      rendered.remove(); rendered = undefined; panes.hidden = false; editors.focus();
    } else {
      rendered = researchPreview(editors.current().state.doc.toString());
      const article = rendered;
      article.tabIndex = -1;
      article.addEventListener("pointermove", event => {
        const mark = previewMarkAt(event);
        if (mark) previewPassage.show(mark.preview,event.clientX,event.clientY);
        else previewPassage.hide();
      });
      article.addEventListener("pointerleave",previewPassage.hide);
      article.addEventListener("contextmenu", event => {
        const mark = previewMarkAt(event);
        const text = selectedPreviewQuote(article);
        if (!text) {
          if (mark) file.onPassageContext?.(event,mark.anchor);
          return;
        }
        event.preventDefault();
        const range = window.getSelection()!.getRangeAt(0).getBoundingClientRect();
        passageActions(root, event.clientX || range.left, event.clientY || range.bottom, {
          note: body => file.note(text,body), explain: question => file.explain(text,question),
          more: mark && file.removePassage ? [{label:"Delete passage",run:()=>file.removePassage!(mark.anchor)}] : [],
        });
      });
      releasePreviewKeys = passageKeyboard(article);
      panes.after(rendered); panes.hidden = true;
      updatePreviewMarks();
    }
    const inPreview = Boolean(rendered);
    splitAction.hidden = inPreview;
    suggest.hidden = inPreview;
    status.hidden = inPreview;
    previewStatus.hidden = !inPreview;
    previewStatus.textContent = previewHint;
    preview.setAttribute("aria-pressed", String(inPreview));
  }
  preview.addEventListener("click", togglePreview);
  root.querySelector(".md-file-actions")!.append(preview);
  root.addEventListener("click", event => { if (!rendered && event.ctrlKey && followLink()) event.preventDefault(); });
  root.addEventListener("keydown", event => {
    if (!rendered && event.altKey && event.key === "Enter" && followLink()) event.preventDefault();
  });


  function showTask(view = editors.current()) {
    if (!taskEditor) {
      const selection = view.state.selection.main;
      if (selection.empty) return false;
      taskEditor = view;
      get("md-excerpt").textContent = view.state.sliceDoc(selection.from, selection.to);
      input.value = "";
      status.textContent = "Editing available. Send a request to generate suggestions.";
    }
    task.hidden = false;
    input.focus();
    return true;
  }

  function collapseTask() {
    task.hidden = true;
    editors.focus(taskEditor);
  }

  function showProposals() {
    for (const view of editors.views()) {
      view.dispatch({ effects: decoration.set.of({ edits: proposals, locked: Boolean(requesting) }) });
    }
  }

  function appendTurn(speaker: string, message: string) {
    const turn = document.createElement("li");
    const label = document.createElement("strong");
    label.textContent = speaker;
    const text = document.createElement("p");
    text.textContent = message;
    turn.append(label, text);
    turns.append(turn);
    turns.parentElement!.scrollTop = turns.parentElement!.scrollHeight;
  }

  function setRequest(request?: AbortController) {
    requesting = request;
    const running = Boolean(request);
    editors.setLocked(running);
    send.disabled = running;
    cancel.hidden = !running;
    showProposals();
  }

  async function submitRequest() {
    const prompt = input.value.trim();
    if (!prompt || requesting) return;

    const request = new AbortController();
    const refine = hasResponse;
    input.value = "";
    input.focus();
    appendTurn("You", prompt);
    setRequest(request);
    status.textContent = `${refine ? "Refining" : "Generating"} edits. The document is read-only in all views.`;

    try {
      const result = await file.propose(get("md-excerpt").textContent ?? "", prompt, request.signal);
      if (requesting !== request) return;
      proposals = result;
      hasResponse = true;
      get("md-request-label").textContent = "Refine the edits";
      send.textContent = "Refine";
      const ready = result.length > 0
        ? `Suggested edits in ${result.map((edit) => edit.section).join(" and ")}.`
        : "The document already contains the proposed wording.";
      appendTurn("Drawbridge", ready);
      status.textContent = `${ready} Editing restored.`;
    } catch (error) {
      if (requesting !== request) return;
      if (!input.value) input.value = prompt;
      const message = error instanceof Error ? error.message : "The request failed. Send it again.";
      appendTurn("Drawbridge", message);
      status.textContent = "Request failed. Editing restored.";
    } finally {
      if (requesting === request) {
        const restoreFocus = document.activeElement === cancel;
        setRequest();
        if (restoreFocus) input.focus();
      }
    }
  }

  async function acceptEdit(edit: TaskEdit, view: EditorView) {
    const before = view.state.doc;
    try {
      const latest = await file.externalText();
      if (latest !== undefined && view.state.doc === before && !requesting) {
        const previous = before.toString();
        let start = 0, oldEnd = previous.length, newEnd = latest.length;
        while (start < oldEnd && start < newEnd && previous[start] === latest[start]) start++;
        while (oldEnd > start && newEnd > start && previous[oldEnd-1] === latest[newEnd-1]) { oldEnd--; newEnd--; }
        syncing = true;
        try { view.dispatch({ changes: { from: start, to: oldEnd, insert: latest.slice(start,newEnd) },
          annotations: Transaction.addToHistory.of(false) }); }
        finally { syncing = false; }
      } else if (view.state.doc !== before) return;
    } catch (error) { status.textContent = String(error); return; }
    const current = proposals.find((proposal) => proposal.section === edit.section);
    if (requesting || !current || current.stale) return;
    if (view.state.sliceDoc(current.from, current.to) !== current.original) {
      current.stale = true;
      status.textContent = `${current.section} changed. Refine the task to update the affected suggestion.`;
      showProposals();
      return;
    }

    proposals = proposals.filter((proposal) => proposal !== current);
    view.dispatch({
      changes: { from: current.from, to: current.to, insert: current.replacement },
      selection: { anchor: current.from + current.replacement.length },
      annotations: [isolateHistory.of("full"), Transaction.userEvent.of("input.apply")],
    });
    showProposals();
    status.textContent = `Accepted the edit to ${current.section}. Ctrl+Z to undo.`;
    view.focus();
  }

  function discardEdit(edit: TaskEdit, view: EditorView) {
    if (requesting) return;
    proposals = proposals.filter((proposal) => proposal.section !== edit.section);
    showProposals();
    status.textContent = `Discarded the edit to ${edit.section}.`;
    view.focus();
  }

  splitAction.addEventListener("click", () => {
    const split = secondaryPane.hidden === true;
    secondaryPane.hidden = !split;
    splitAction.setAttribute("aria-pressed", String(split));
    splitAction.title = split ? "Close second view" : "Split editor";
    splitAction.setAttribute("aria-label", splitAction.title);
    editors.setSplit(split);
    showProposals();
  });
  taskAction.addEventListener("click", () => {
    menu.hidePopover();
    showTask(menuView);
  });
  get("md-collapse").addEventListener("click", collapseTask);
  task.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;
    event.preventDefault();
    collapseTask();
  });
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    void submitRequest();
  });
  input.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && event.ctrlKey) {
      event.preventDefault();
      form.requestSubmit();
    }
  });
  cancel.addEventListener("click", () => {
    const request = requesting;
    if (!request) return;
    request.abort();
    setRequest();
    appendTurn("Drawbridge", "Request canceled.");
    status.textContent = "Request canceled. Editing restored.";
    input.focus();
  });

  const suffix = "-" + crypto.randomUUID();
  for (const node of root.querySelectorAll<HTMLElement>("[id]")) {
    node.classList.add(node.id);
    node.id += suffix;
  }
  for (const attr of ["aria-controls", "aria-labelledby", "aria-describedby", "for"]) {
    for (const node of root.querySelectorAll("[" + attr + "]")) node.setAttribute(attr, node.getAttribute(attr)! + suffix);
  }
  return {
    focus: () => rendered ? rendered.focus() : editors.focus(),
    refreshPassages() {
      for (const view of editors.views()) if (view.dom.isConnected) view.dispatch({effects: refreshSavedPassages.of()});
      updatePreviewMarks();
    },
    async jump(saved: QuotedRange, sameRevision: boolean) {
      const view = editors.current();
      const before = view.state.doc;
      const disk = await file.externalText();
      if (view.state.doc !== before) return;
      if (disk !== undefined) {
        syncing = true;
        try { view.dispatch({changes:{from:0,to:before.length,insert:disk},annotations:Transaction.addToHistory.of(false)}); }
        finally {syncing=false;}
        sameRevision=false;
        if (rendered) { togglePreview(); togglePreview(); }
      }
      const text = view.state.doc.toString();
      const from = locateQuote(text, saved, sameRevision);
      if (from < 0) {
        currentStatus().textContent = "Original location unavailable. Saved excerpt: " + saved.quote;
        return;
      }
      currentStatus().textContent = rendered ? previewHint : editHint;
      if (rendered) {
        const range = previewRange(rendered, {...saved, from, to:from + saved.quote.length});
        if (range) {
          rendered.focus({preventScroll:true});
          const selection = window.getSelection()!;
          selection.removeAllRanges(); selection.addRange(range);
          const start = range.startContainer;
          (start instanceof Element ? start : start.parentElement)?.scrollIntoView({block:"center"});
          return;
        }
        togglePreview();
      }
      view.dispatch({ selection: { anchor: from, head: from + saved.quote.length }, scrollIntoView: true });
      view.focus();
    },
    dispose() {
      releasePreviewKeys?.();
      clearPreviewMarks();
      requesting?.abort(); requesting = undefined;
      previewPassage.dispose();
      document.removeEventListener("pointerdown", clearSelection, true);
      for (const view of editors.views()) view.destroy();
    },
  };
}
