const vscode = acquireVsCodeApi();
const find = selector => document.querySelector(selector);
const form = find("form");
const question = find("#question");
const send = find("#send");
const turns = find("#turns");
const status = find("#status");
const saved = vscode.getState() ?? {};
let chat;
let pendingId = saved.pendingId;
let ready = false;
question.value = saved.input ?? "";

function save() {
  if (chat) vscode.setState({ id: chat.id, source: chat.source, input: question.value, pendingId });
}

function controls() {
  const running = chat?.turns.some(turn => turn.status === "Running");
  question.disabled = !ready || Boolean(chat?.readOnly);
  question.readOnly = Boolean(pendingId);
  send.disabled = question.disabled || Boolean(pendingId) || running || !question.value.trim();
}

function action(label, type, turn) {
  const button = document.createElement("button");
  button.type = "button";
  button.textContent = label;
  button.onclick = () => vscode.postMessage({ type, turnId: turn.id, attemptId: turn.attemptId });
  return button;
}

function displayTurn(turn, first) {
  let article = document.getElementById("turn-" + turn.id);
  if (!article) {
    article = document.createElement("article");
    article.id = "turn-" + turn.id;
    turns.append(article);
  }
  const text = turn.answer?.text ?? (turn.status === "Running" ? turn.partial : "") ?? "";
  const key = JSON.stringify([turn.attemptId, turn.status, text.length, chat.readOnly]);
  if (article.dataset.rendered === key) return;
  article.dataset.rendered = key;
  const heading = document.createElement("h2");
  heading.textContent = first ? "Simulated answer" : turn.question;
  const progress = document.createElement("p");
  progress.textContent = turn.error ? turn.status + " · " + turn.error : turn.status;
  const answer = document.createElement("p");
  answer.className = "answer";
  answer.textContent = text;
  article.replaceChildren(heading, progress, answer);
  if (turn.answer?.citesSource && chat.source) article.append(action("Source · page " + (chat.source.pageIndex + 1), "jump", turn));
  if (chat.readOnly) return;
  if (turn.status === "Running") article.append(action("Cancel answer", "cancel", turn));
  if (["Cancelled", "Interrupted", "Failed"].includes(turn.status)) article.append(action("Retry", "retry", turn));
}

window.addEventListener("message", ({ data }) => {
  if (data.type === "error") {
    status.textContent = data.message;
    pendingId = undefined;
    controls();
    save();
    return;
  }
  if (data.type !== "chat") return;
  chat = data;
  if (pendingId && chat.turns.some(turn => turn.id === pendingId)) {
    question.value = "";
    pendingId = undefined;
  } else if (!ready) {
    // Reload before the host accepted Send. Keep the draft available for resubmission.
    pendingId = undefined;
  }
  find("#title").textContent = chat.title;
  find("#source").hidden = !chat.source;
  if (chat.source) {
    find("#location").textContent = chat.source.relativePath + " · page " + (chat.source.pageIndex + 1);
    find("#quote").textContent = chat.source.quote;
  }
  chat.turns.forEach((turn, i) => displayTurn(turn, i === 0));
  form.querySelector("label").textContent = chat.turns.length ? "Follow-up question" : "Question";
  status.textContent = chat.readOnly;
  const focusComposer = !ready && !chat.turns.length && !chat.readOnly;
  ready = true;
  controls();
  save();
  if (focusComposer) question.focus();
});

find("#jump").onclick = () => vscode.postMessage({ type: "jump" });
question.addEventListener("input", () => { save(); controls(); });
form.addEventListener("submit", event => {
  event.preventDefault();
  if (send.disabled) return;
  pendingId = crypto.randomUUID();
  save();
  controls();
  vscode.postMessage({ type: "submit", question: question.value, turnId: pendingId });
});
vscode.postMessage({ type: "ready" });
