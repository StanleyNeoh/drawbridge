import { isolateHistory } from "@codemirror/commands";
import { Transaction } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import { createMarkdownEditors } from "./editor";
import { exampleMarkdown, mapTaskEdits, requestEdits, type TaskEdit } from "./model";
import { proposalDecorations } from "./proposals";
import "./markdown.css";

const initialPrompt = "Clarify the definition and add a calibration caveat.";

export function mountMarkdown(root: HTMLElement) {
  root.innerHTML = `
    <div class="md-workspace">
      <div class="md-filebar">
        <h1>expected-value.md</h1>
        <div class="md-file-actions">
          <button id="md-split" type="button" aria-pressed="false">Split editor</button>
          <button id="md-task-action" type="button" aria-controls="md-task" aria-expanded="false">Add task</button>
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
            <button id="md-collapse" type="button">Collapse</button>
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
            <div class="md-hint" id="md-request-hint">Ctrl+Enter to send. Use /fail to simulate a request failure.</div>
          </form>
        </aside>
      </div>
      <div class="md-status" id="md-status" role="status">Select text, then choose Add task or press Ctrl+Shift+Enter.</div>
    </div>
  `;

  const get = <T extends HTMLElement = HTMLElement>(id: string) => root.querySelector<T>(`#${id}`)!;
  const task = get("md-task");
  const taskAction = get<HTMLButtonElement>("md-task-action");
  const splitAction = get<HTMLButtonElement>("md-split");
  const secondaryPane = get("md-secondary-pane");
  const form = get<HTMLFormElement>("md-form");
  const input = get<HTMLTextAreaElement>("md-request");
  const send = get<HTMLButtonElement>("md-send");
  const cancel = get<HTMLButtonElement>("md-cancel");
  const turns = get<HTMLOListElement>("md-turns");
  const status = get("md-status");
  let taskEditor: EditorView | undefined;
  let proposals: TaskEdit[] = [];
  let requesting: AbortController | undefined;
  let hasResponse = false;

  const decoration = proposalDecorations(acceptEdit, discardEdit);
  const editors = createMarkdownEditors({
    primaryHost: get("md-primary"),
    secondaryHost: get("md-secondary"),
    doc: exampleMarkdown,
    decorations: decoration.extension,
    onSelection: updateTaskAction,
    onChange(changes, doc) {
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
  });

  function updateTaskAction() {
    taskAction.disabled = !taskEditor && editors.current().state.selection.main.empty;
    taskAction.setAttribute("aria-expanded", String(!task.hidden));
    taskAction.textContent = taskEditor && task.hidden ? "Show task chat" : "Add task";
    taskAction.hidden = !task.hidden;
  }

  function showTask(view = editors.current()) {
    if (!taskEditor) {
      const selection = view.state.selection.main;
      if (selection.empty) return false;
      taskEditor = view;
      get("md-excerpt").textContent = view.state.sliceDoc(selection.from, selection.to);
      input.value = initialPrompt;
      status.textContent = "Editing available. Send a request to generate suggestions.";
    }
    task.hidden = false;
    updateTaskAction();
    input.focus();
    if (input.value === initialPrompt && !hasResponse) input.select();
    return true;
  }

  function collapseTask() {
    task.hidden = true;
    updateTaskAction();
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
      const result = await requestEdits(editors.current().state.doc, prompt, refine, request.signal);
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

  function acceptEdit(edit: TaskEdit, view: EditorView) {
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
    splitAction.textContent = split ? "Close second view" : "Split editor";
    editors.setSplit(split);
    showProposals();
  });
  taskAction.addEventListener("click", () => showTask());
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

  updateTaskAction();
  return { focus: () => editors.focus() };
}
