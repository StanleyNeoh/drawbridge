import { isolateHistory } from "@codemirror/commands";
import { Transaction } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import type { ThreadMessageLike } from "@assistant-ui/react";
import { createMarkdownEditors } from "./editor";
import { mapTaskEdits, type TaskEdit } from "./model";
import type { MarkdownTaskSelection } from "../../shared/provider-contracts";
import { proposalDecorations } from "./proposals";
import "./markdown.css";
import type { QuotedRange } from "../../shared/forest-contracts";
import { inlineWriting } from "./inline";
import type { MarkdownAnchorV1 } from "../../shared/forest-contracts";
import { previewRange, renderResearchPreview, researchPreview, selectedPreviewQuote } from "./preview";
import { markdownAnchorLinks } from "../../shared/markdown-anchors";
import { locateQuote, markdownPassages, refreshSavedPassages, type SavedMarkdownPassage } from "./passages";
import { passageHover } from "../workbench/passage-hover";
import { watchPanelDocument } from "../workbench/panel-document";
import { passageActions, passageKeyboard } from "../workbench/passage-actions";
import { contextMenu, type ContextAction } from "../workbench/context-menu";
import { pulseRange } from "../workbench/evidence-pulse";
import { mountTaskThread } from "./task-thread";
import { iconButton, labelIconButton, setButtonIcon } from "../workbench/elements";

interface OpenDocument {
  canUseParentAnchor?(): boolean;
  useParentAnchor?(text: QuotedRange): Promise<void>;
  removePassage?(anchor: MarkdownAnchorV1): void;
  onPassageContext?(event: MouseEvent, anchor: MarkdownAnchorV1): void;
  savedPassages?(): SavedMarkdownPassage[];
  externalText(): Promise<string | undefined>;
  openLink(href: string): void;
  followAnchor(path: string): void;
  complete(prefix: string, suffix?: string): Promise<string>;
  name: string;
  content: string;
  change(text: string): void;
  ask(selection?: QuotedRange): Promise<void>;
  note(selection: QuotedRange, body: string): Promise<void>;
  explain(selection: QuotedRange, question: string): Promise<void>;
  propose(selection: MarkdownTaskSelection, instruction: string, signal: AbortSignal): Promise<{ edits: TaskEdit[]; extractedFile?: string }>;
}

export function mountMarkdown(root: HTMLElement, file: OpenDocument) {
  root.innerHTML = `
    <div class="md-workspace">
      <div class="md-filebar">
        <h1></h1>
        <div class="md-file-actions">
          <button id="md-split" class="md-icon" type="button" aria-pressed="false"></button>
        </div>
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
            <button id="md-collapse" class="md-icon" type="button"></button>
          </div>
          <div id="md-task-thread-host"></div>
        </aside>
      </div>
      <div class="md-status" role="status">
        <span id="md-edit-status">Right-click a selection to add a task, or press Ctrl+Shift+Enter.</span>
        <span id="md-preview-status" hidden>Right-click selected text to add a Markdown document or ask a question.</span>
      </div>
    </div>
  `;

  const nodes = new Map(Array.from(root.querySelectorAll<HTMLElement>("[id]"), node => [node.id, node]));
  const get = <T extends HTMLElement = HTMLElement>(id: string) => nodes.get(id)! as T;
  const task = get("md-task");
  const splitAction = get<HTMLButtonElement>("md-split");
  labelIconButton(splitAction, "Split editor");
  setButtonIcon(splitAction, "split");
  const secondaryPane = get("md-secondary-pane");
  const status = get("md-edit-status");
  const previewStatus = get("md-preview-status");
  const editHint = status.textContent;
  const previewHint = previewStatus.textContent;
  const currentStatus = () => rendered ? previewStatus : status;
  const title = root.querySelector("h1")!;
  function setTitle(name: string) {
    title.textContent = name;
    title.title = name;
  }
  setTitle(file.name);
  const ask = iconButton("Ask about this document", "message", () => {
    void file.ask().catch(error => { currentStatus().textContent = String(error); });
  }, "md-icon");
  root.querySelector(".md-file-actions")!.prepend(ask);
  let taskEditor: EditorView | undefined;
  let taskThread: ReturnType<typeof mountTaskThread> | undefined;
  let taskSelection: MarkdownTaskSelection | undefined;
  let taskMessages: ThreadMessageLike[] = [];
  let proposals: TaskEdit[] = [];
  let requesting: AbortController | undefined;
  let hasResponse = false;
  let syncing = false;

  const decoration = proposalDecorations(acceptEdit, discardEdit);
  const inline = inlineWriting(file.complete, () => !requesting && !proposals.length,
    message => { status.textContent = message; });
  const suggest = iconButton("Suggest", "suggest", () => {
    const view = editors.current(); view.focus(); void inline.request(view);
  }, "md-icon");
  labelIconButton(suggest, "Suggest", "Suggest a continuation (Alt+/)");
  root.querySelector(".md-file-actions")!.append(suggest);
  const editors = createMarkdownEditors({
    primaryHost: get("md-primary"),
    secondaryHost: get("md-secondary"),
    doc: file.content,
    decorations: [decoration.extension, inline.extension, markdownPassages(() => file.savedPassages?.() ?? [])],
    onChange(changes, doc) {
      if (!syncing) file.change(doc.toString());
      if (taskSelection) {
        const from = changes.mapPos(taskSelection.from, -1);
        const to = changes.mapPos(taskSelection.to, 1);
        taskSelection = { from, to, quote: doc.sliceString(from, to) };
        renderTask();
      }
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
      const saved = file.savedPassages?.().find(entry => {
        const from = locateQuote(text, entry.anchor.text, entry.sameRevision);
        return from >= 0 && position >= from && position < from + entry.anchor.text.quote.length;
      })?.anchor;
      const {from,to,empty} = view.state.selection.main;
      const more: ContextAction[] = [];
      if (!empty || taskEditor) more.push({ label: taskEditor ? "Open task chat" : "Add task", run: () => { showTask(view); } });
      if (saved && file.removePassage) more.push({ label: "Delete passage", run: () => file.removePassage!(saved) });
      const restoreFocus = () => editors.focus(view);
      if (!empty) {
        const quote = {from, to, quote:text.slice(from,to), prefix:text.slice(Math.max(0,from-32),from), suffix:text.slice(to,to+32)};
        more.push(...parentAnchorActions(quote));
        passageActions(root, x, y, {note:body=>file.note(quote,body), explain:question=>file.explain(quote,question), more, restoreFocus});
        return true;
      }
      contextMenu(root, { x, y }, "Markdown actions", more, restoreFocus);
      return more.length > 0;
    },
  });
  function parentAnchorActions(text: QuotedRange): ContextAction[] {
    return file.canUseParentAnchor?.() && file.useParentAnchor
      ? [{ label: "Use as destination Anchor", run: () => { void file.useParentAnchor!(text); } }]
      : [];
  }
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
  function followLink() {
    const view = editors.current();
    const position = view.state.selection.main.head;
    const anchor = markdownAnchorLinks(view.state.doc.toString()).find(link => position >= link.from && position < link.to);
    if (anchor) { file.followAnchor(anchor.path); return true; }
    const line = view.state.doc.lineAt(position);
    for (const match of line.text.matchAll(/\[(?:\\.|[^\]\\])*\]\(([^)\n]+)\)/g)) {
      if (position >= line.from + match.index && position <= line.from + match.index + match[0].length) {
        file.openLink(match[1]);
        return true;
      }
    }
    return false;
  }
  const preview = iconButton("Preview", "preview", togglePreview, "md-icon");
  preview.setAttribute("aria-pressed", "false");
  const panes = root.querySelector<HTMLElement>(".md-panes")!;
  let rendered: HTMLElement | undefined;
  let releasePreviewKeys: (()=>void) | undefined;
  const previewMarks = new Map<Range, SavedMarkdownPassage>();
  let previewRegistry: HighlightRegistry | undefined;
  function clearPreviewMarks() {
    const highlights = previewRegistry?.get("md-saved-passage");
    for (const range of previewMarks.keys()) highlights?.delete(range);
    previewMarks.clear();
    previewPassage.hide();
  }
  function updatePreviewMarks() {
    clearPreviewMarks();
    if (!rendered) return;
    const text = editors.current().state.doc.toString();
    const view = root.ownerDocument.defaultView as typeof window | null;
    if (!view) return;
    previewRegistry = view.CSS.highlights;
    const highlights = previewRegistry.get("md-saved-passage") ?? new view.Highlight();
    previewRegistry.set("md-saved-passage", highlights);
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
      rendered = researchPreview(editors.current().state.doc.toString(), file.followAnchor);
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
        const range = root.ownerDocument.getSelection()!.getRangeAt(0).getBoundingClientRect();
        passageActions(root, event.clientX || range.left, event.clientY || range.bottom, {
          note: body => file.note(text,body), explain: question => file.explain(text,question),
          more: [
            ...parentAnchorActions(text),
            ...(mark && file.removePassage ? [{label:"Delete passage",run:()=>file.removePassage!(mark.anchor)}] : []),
          ],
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
    labelIconButton(preview, "Preview", inPreview ? "Return to editor" : "Preview");
    setButtonIcon(preview, inPreview ? "edit" : "preview");
  }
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
      taskSelection = { from: selection.from, to: selection.to, quote: view.state.sliceDoc(selection.from, selection.to) };
      taskThread = mountTaskThread(get("md-task-thread-host"), submitRequest, cancelRequest);
      renderTask();
      status.textContent = "Editing available. Send a request to generate suggestions.";
    }
    task.hidden = false;
    taskThread?.focus();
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

  function appendTurn(role: "user" | "assistant", text: string) {
    taskMessages = [...taskMessages, { id: crypto.randomUUID(), role, content: text }];
  }

  function renderTask() {
    taskThread?.render({ excerpt: taskSelection?.quote ?? "", messages: taskMessages, isRunning: !!requesting, refining: hasResponse });
  }

  function setRequest(request?: AbortController) {
    requesting = request;
    editors.setLocked(!!request);
    showProposals();
    renderTask();
  }

  async function submitRequest(prompt: string) {
    if (requesting || !taskSelection) return false;

    const request = new AbortController();
    const refine = hasResponse;
    appendTurn("user", prompt);
    setRequest(request);
    taskThread?.focus();
    status.textContent = `${refine ? "Refining" : "Generating"} edits. The document is read-only in all views.`;

    try {
      const { edits, extractedFile } = await file.propose(taskSelection, prompt, request.signal);
      if (requesting !== request) return;
      proposals = edits;
      hasResponse = true;
      const ready = extractedFile
        ? `Created ${extractedFile}. Review the proposed link.`
        : edits.length > 0
        ? `Suggested edits in ${edits.map((edit) => edit.section).join(" and ")}.`
        : "The document already contains the proposed wording.";
      appendTurn("assistant", ready);
      status.textContent = `${ready} Editing restored.`;
    } catch (error) {
      if (requesting !== request) return;
      const message = error instanceof Error ? error.message : "The request failed. Send it again.";
      appendTurn("assistant", message);
      status.textContent = "Request failed. Editing restored.";
      return false;
    } finally {
      if (requesting === request) {
        const restoreFocus = taskThread?.cancelFocused();
        setRequest();
        if (restoreFocus) taskThread?.focus();
      }
    }
  }

  async function cancelRequest() {
    if (!requesting) return;
    requesting.abort();
    appendTurn("assistant", "Request canceled.");
    setRequest();
    status.textContent = "Request canceled. Editing restored.";
    taskThread?.focus();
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
    labelIconButton(splitAction, split ? "Close second view" : "Split editor");
    setButtonIcon(splitAction, split ? "close" : "split");
    editors.setSplit(split);
    showProposals();
  });
  const collapse = get<HTMLButtonElement>("md-collapse");
  labelIconButton(collapse, "Collapse task chat");
  setButtonIcon(collapse, "collapse");
  collapse.addEventListener("click", collapseTask);
  task.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;
    event.preventDefault();
    collapseTask();
  });

  const suffix = "-" + crypto.randomUUID();
  for (const node of root.querySelectorAll<HTMLElement>("[id]")) {
    node.classList.add(node.id);
    node.id += suffix;
  }
  for (const attr of ["aria-controls", "aria-labelledby", "aria-describedby", "for"]) {
    for (const node of root.querySelectorAll("[" + attr + "]")) node.setAttribute(attr, node.getAttribute(attr)! + suffix);
  }
  const ownerEvents = watchPanelDocument(root, owner => {
    for (const view of editors.views()) view.setRoot(owner);
    if (rendered) releasePreviewKeys = passageKeyboard(rendered);
    owner.addEventListener("pointerdown", clearSelection, true);
    updatePreviewMarks();
    return () => {
      releasePreviewKeys?.();
      releasePreviewKeys = undefined;
      clearPreviewMarks();
      owner.removeEventListener("pointerdown", clearSelection, true);
    };
  });
  async function syncExternalText() {
    const view = editors.current();
    const before = view.state.doc;
    const disk = await file.externalText();
    if (view.state.doc !== before || disk === undefined) return false;
    syncing = true;
    try { view.dispatch({ changes: { from: 0, to: before.length, insert: disk }, annotations: Transaction.addToHistory.of(false) }); }
    finally { syncing = false; }
    if (rendered) {
      renderResearchPreview(rendered, disk, file.followAnchor);
      updatePreviewMarks();
    }
    return true;
  }
  return {
    refreshDocument: ownerEvents.refresh,
    relocate: setTitle,
    focus: () => rendered ? rendered.focus() : editors.focus(),
    refreshPassages() {
      for (const view of editors.views()) if (view.dom.isConnected) view.dispatch({effects: refreshSavedPassages.of()});
      updatePreviewMarks();
    },
    syncExternalText,
    async jump(saved: QuotedRange, sameRevision: boolean, pulse = false, redirectPath?: string) {
      const view = editors.current();
      if (await syncExternalText()) sameRevision = false;
      const text = view.state.doc.toString();
      const link = redirectPath && markdownAnchorLinks(text).find(link => link.path === redirectPath);
      const from = redirectPath ? (link ? link.labelFrom : -1) : pulse && !sameRevision ? -1 : locateQuote(text, saved, sameRevision);
      if (link) saved = { ...saved, from: link.labelFrom, to: link.labelTo, quote: text.slice(link.labelFrom, link.labelTo) };
      if (from < 0) {
        currentStatus().textContent = redirectPath ? "Anchor location unavailable." : "Original location unavailable. Saved excerpt: " + saved.quote;
        return false;
      }
      currentStatus().textContent = rendered ? previewHint : editHint;
      if (rendered) {
        const range = previewRange(rendered, {...saved, from, to:from + saved.quote.length});
        if (range) {
          rendered.focus({preventScroll:true});
          if (pulse) pulseRange(range);
          else {
            const selection = root.ownerDocument.getSelection()!;
            selection.removeAllRanges(); selection.addRange(range);
          }
          const start = range.startContainer;
          (start instanceof Element ? start : start.parentElement)?.scrollIntoView({block:"center"});
          return true;
        }
        togglePreview();
      }
      if (pulse) {
        view.dispatch({ effects: EditorView.scrollIntoView(from, { y: "center" }) });
        view.focus();
        await new Promise(requestAnimationFrame);
        if (view.state.doc.toString().slice(from, from + saved.quote.length) !== saved.quote) return false;
        const start = view.domAtPos(from), end = view.domAtPos(from + saved.quote.length);
        const range = root.ownerDocument.createRange();
        range.setStart(start.node, start.offset); range.setEnd(end.node, end.offset);
        if (range.collapsed) return false;
        pulseRange(range);
        return true;
      }
      view.dispatch({ selection: { anchor: from, head: from + saved.quote.length }, scrollIntoView: true });
      view.focus();
      return true;
    },
    dispose() {
      ownerEvents.dispose();
      requesting?.abort(); requesting = undefined;
      taskThread?.dispose();
      previewPassage.dispose();
      for (const view of editors.views()) view.destroy();
    },
  };
}
