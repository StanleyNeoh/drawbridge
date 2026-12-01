import { rangeFor, selectionAnchor } from "./anchor.mjs";

const vscode = acquireVsCodeApi();
const question = document.querySelector("#question");
const excerpt = document.querySelector("#excerpt");
const progress = document.querySelector("#progress");
const answer = document.querySelector("#answer");
const retry = document.querySelector("#retry");
const jump = document.querySelector("#jump");
const branch = document.querySelector("#branch");
const followUp = document.querySelector("#follow-up");
const children = document.querySelector("#children");
let current;
let draftAnchor;

function post(type, fields = {}) {
  vscode.postMessage({ type, id: current?.id, ...fields });
}

function showConversation(record, branches) {
  const changed = current?.id !== record.id;
  current = record;
  vscode.setState({ id: record.id });
  if (changed) {
    draftAnchor = undefined;
    branch.hidden = true;
    followUp.value = "";
  }
  question.textContent = record.question;
  excerpt.textContent = record.anchor.quote;
  progress.textContent = record.status === "pending" ? "Answer running…" : record.status === "interrupted" ? "Interrupted" : "";
  if (answer.textContent !== (record.answer ?? "")) answer.textContent = record.answer ?? "";
  retry.hidden = record.status !== "interrupted";
  jump.hidden = false;
  jump.textContent = record.parentId ? "Back to parent answer" : "Jump to PDF passage";
  children.replaceChildren();
  for (const item of branches) {
    const row = document.createElement("li");
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = item.question;
    button.addEventListener("click", () => post("open", { id: item.id }));
    row.append(button);
    children.append(row);
  }
}

window.addEventListener("message", event => {
  const message = event.data;
  if (message.type !== "record") return;
  showConversation(message.record, message.children);
  if (message.focusAnswer) {
    const range = rangeFor(answer, message.focusAnswer);
    if (!range) return;
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    answer.scrollIntoView({ block: "nearest" });
  }
});
document.addEventListener("selectionchange", () => {
  const anchor = selectionAnchor(answer);
  if (anchor) {
    draftAnchor = anchor;
    branch.hidden = false;
  }
});
branch.addEventListener("submit", event => {
  event.preventDefault();
  if (!draftAnchor || !followUp.value.trim()) return;
  post("branch", { anchor: draftAnchor, question: followUp.value.trim() });
  followUp.value = "";
  draftAnchor = undefined;
  branch.hidden = true;
});
retry.addEventListener("click", () => post("retry"));
jump.addEventListener("click", () => post("jump"));
post("ready");
