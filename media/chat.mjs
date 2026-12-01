import { renderAnswer, revealAnswer, selectedAnswer } from "./answer.mjs";
import { chooseExcerpt } from "./excerpt.mjs";
import { addProvenance, linkCitations, trackReadAnswers } from "./provenance.mjs";
import { requestAccess, setAccessControls, clearRequestAccess } from "./access.mjs";

const vscode = acquireVsCodeApi();
const observeAnswer = trackReadAnswers(message => vscode.postMessage(message));
const find = selector => document.querySelector(selector);
const form = find("form");
const question = find("#question");
const provider = find("#provider");
const disclosure = find("#provider-disclosure");
const setKey = find("#set-deepseek-key");
const send = find("#send");
const turns = find("#turns");
const branch = find("#branch-answer");
const status = find("#status");
const priorState = vscode.getState() ?? {};
const currentId = decodeURIComponent(document.body.dataset.chat);
const drafts = priorState.drafts ?? {};
if (priorState.id && priorState.input) drafts[priorState.id] = { input: priorState.input, provider: priorState.provider };
const saved = priorState.id === currentId ? priorState : drafts[currentId] ?? {};
let chat;
let pendingId = saved.pendingId;
let ready = false;
let selection;
let scopeChanged = false;
const announcedAttempts = new Set();
question.value = saved.input ?? "";
provider.value = saved.provider === "deepseek" ? "deepseek" : "simulator";

function save() {
  if (chat) {
    if (question.value) drafts[chat.id] = { input: question.value, provider: provider.value };
    else delete drafts[chat.id];
    vscode.setState({ id: chat.id, source: chat.source, parent: chat.parent, input: question.value, provider: provider.value, pendingId, drafts });
  }
}

function controls() {
  const running = chat?.turns.some(turn => turn.status === "Running");
  const hosted = provider.value === "deepseek";
  question.disabled = !ready || Boolean(chat?.readOnly);
  question.readOnly = Boolean(pendingId);
  provider.disabled = question.disabled || Boolean(pendingId);
  setAccessControls(provider.value, provider.disabled);
  find("#scope").disabled = provider.disabled || !chat?.source;
  disclosure.hidden = !hosted;
  if (hosted) provider.setAttribute("aria-describedby", disclosure.id);
  else provider.removeAttribute("aria-describedby");
  setKey.hidden = !hosted;
  setKey.disabled = provider.disabled;
  send.textContent = hosted ? "Send to DeepSeek" : "Send question";
  if (hosted) send.setAttribute("aria-describedby", disclosure.id);
  else send.removeAttribute("aria-describedby");
  send.disabled = question.disabled || Boolean(pendingId) || running || !question.value.trim();
}

function providerName(id) {
  return id === "deepseek" ? "DeepSeek" : "Local simulator";
}

function runningStatus(turn) {
  const elapsed = Number.isFinite(turn.startedAt) ? " · " + Math.max(0, Math.floor((Date.now() - turn.startedAt) / 1000)) + " s" : "";
  return providerName(turn.provider) + " · Running · " + (turn.partial ? "Receiving answer" : "Waiting for answer") + elapsed;
}

setInterval(() => {
  for (const turn of chat?.turns ?? []) {
    const progress = document.getElementById("turn-" + turn.id)?.querySelector(".running");
    if (progress && turn.status === "Running") progress.textContent = runningStatus(turn);
  }
}, 1000);

function action(label, type, turn, targetProvider) {
  const button = document.createElement("button");
  button.type = "button";
  button.textContent = label;
  button.onclick = () => {
    const message = { type, turnId: turn.id, attemptId: turn.attemptId };
    if (targetProvider) Object.assign(message, { provider: targetProvider, scope: scopeChanged ? find("#scope").value : turn.scope, requestAccess: requestAccess() });
    vscode.postMessage(message);
  };
  return button;
}

function displayTurn(turn, first) {
  let article = document.getElementById("turn-" + turn.id);
  if (!article) {
    article = document.createElement("article");
    article.id = "turn-" + turn.id;
    article.dataset.turnId = turn.id;
    turns.append(article);
  }
  const text = turn.answer?.text ?? (turn.status === "Running" ? turn.partial : "") ?? "";
  const children = (chat.children ?? []).filter(child => child.anchor.answerId === turn.answer?.id);
  const key = JSON.stringify([turn.attemptId, turn.status, turn.provider, chat.readOnly, provider.value, first && chat.title, children]);
  if (article.dataset.rendered === key) {
    // Keep keyboard focus on Cancel as new text arrives.
    if (turn.status === "Running") article.querySelector(".answer").textContent = text;
    return;
  }
  article.dataset.rendered = key;
  const heading = document.createElement("h2");
  heading.textContent = first && chat.title === turn.question ? "Answer" : turn.question;
  const progress = document.createElement("p");
  progress.textContent = providerName(turn.provider) + " · " + turn.status + (turn.error ? " · " + turn.error : "");
  if (turn.status === "Running") { progress.className = "running"; progress.textContent = runningStatus(turn); }
  const answer = document.createElement("p");
  answer.className = "answer";
  if (turn.answer) {
    answer.tabIndex = 0;
    renderAnswer(answer, turn.answer, children);
    linkCitations(answer, turn, message => vscode.postMessage(message));
  } else answer.textContent = text;
  article.replaceChildren(heading, progress, answer);
  if (turn.answer && chat.source && (turn.provider === "deepseek" || turn.answer.citesSource)) {
    const label = turn.provider === "deepseek" ? "Selected passage" : "Source";
    article.append(action(label + " · page " + (chat.source.pageIndex + 1), "jump", turn));
  }
  for (const child of children) {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = "Open branch · " + child.title;
    button.title = child.anchor.quote;
    button.onclick = () => vscode.postMessage({ type: "openBranch", id: child.id });
    article.append(button);
  }
  for (const reference of turn.references ?? []) {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = "Open " + (reference.includes("/answer/") ? "referenced answer excerpt" :
      reference.endsWith("/passage") ? "referenced PDF passage" : "referenced conversation");
    button.onclick = () => vscode.postMessage({ type: "openReference", reference });
    article.append(button);
  }
  addProvenance(article, turn, message => vscode.postMessage(message));
  if (chat.readOnly) return;
  observeAnswer(answer, turn);
  if (turn.status === "Running") article.append(action("Cancel answer", "cancel", turn));
  if (["Cancelled", "Interrupted", "Failed"].includes(turn.status)) {
    article.append(action("Retry with " + providerName(provider.value), "retry", turn, provider.value));
  }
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
    scopeChanged = false;
    clearRequestAccess();
    pendingId = undefined;
  } else if (!ready) {
    // Reload before the host accepted Send. Keep the draft available for resubmission.
    pendingId = undefined;
  }
  find("#title").textContent = chat.title;
  document.body.dataset.vscodeContext = JSON.stringify({ drawbridgeReference: chat.turns.length ? "chat" : "", chatId: chat.id });
  find("#source").dataset.vscodeContext = JSON.stringify({ drawbridgeReference: "passage", chatId: chat.id });
  find("#source").hidden = !chat.source;
  find("#branch-source").hidden = !chat.parent;
  find("#answer-quote").textContent = chat.parent?.quote ?? "";
  if (chat.source) {
    find("#location").textContent = chat.source.relativePath + " · page " + (chat.source.pageIndex + 1);
    find("#quote").textContent = chat.source.quote;
  }
  chat.turns.forEach((turn, i) => displayTurn(turn, i === 0));
  for (const turn of chat.turns) {
    if (["Failed", "Interrupted", "Cancelled"].includes(turn.status) && !announcedAttempts.has(turn.attemptId)) {
      announcedAttempts.add(turn.attemptId);
      find("#attempt-announcement").textContent = turn.question + ". " + turn.status + ". " + (turn.error ?? "Retry is available.");
    }
  }
  branch.hidden = Boolean(chat.readOnly) || !chat.turns.some(turn => turn.answer);
  find("#pick-branch").hidden = branch.hidden;
  form.querySelector('label[for="question"]').textContent = chat.turns.length ? "Follow-up question" : "Question";
  status.textContent = chat.readOnly;
  if (chat.turnJump) {
    const { turnId, target } = chat.turnJump;
    const article = turnId && document.getElementById("turn-" + turnId);
    const location = article ? article.querySelector(target === "answer" ? ".answer" : "h2") : document.getElementById(target);
    if (location) {
      location.tabIndex = -1;
      location.focus({ preventScroll: true });
      location.scrollIntoView({ block: "center" });
    }
    vscode.postMessage({ type: "turnJumped" });
  }
  if (chat.answerJump) {
    const anchor = chat.answerJump;
    const element = document.getElementById("turn-" + anchor.turnId)?.querySelector(".answer");
    if (!revealAnswer(element, anchor)) status.textContent = "The saved answer selection is unavailable.";
    vscode.postMessage({ type: "answerJumped", answerId: anchor.answerId });
  }
  const focusComposer = !ready && !chat.turns.length && !chat.readOnly;
  ready = true;
  controls();
  save();
  if (focusComposer) question.focus();
});

find("#jump").onclick = () => vscode.postMessage({ type: "jump" });
find("#parent-answer").onclick = () => vscode.postMessage({ type: "parentAnswer" });
document.addEventListener("selectionchange", () => {
  if (document.activeElement === branch) return;
  selection = selectedAnswer(turns);
  for (const element of turns.querySelectorAll(".answer[data-vscode-context]")) delete element.dataset.vscodeContext;
  if (selection) {
    const answer = document.getElementById("turn-" + selection.turnId).querySelector(".answer");
    answer.dataset.vscodeContext = JSON.stringify({ drawbridgeReference: "answer", chatId: chat.id, selection });
  }
  branch.disabled = !selection || Boolean(chat?.readOnly);
});
branch.onmousedown = event => event.preventDefault();
branch.onclick = () => { if (selection) vscode.postMessage({ type: "branch", selection }); };
find("#pick-branch").onclick = async () => {
  const answers = chat.turns.filter(turn => turn.answer).map(turn => ({
    label: turn.question, text: document.getElementById("turn-" + turn.id).querySelector(".answer").textContent,
    turnId: turn.id, answerId: turn.answer.id
  }));
  const picked = await chooseExcerpt(answers, "Choose answer excerpt");
  if (picked) vscode.postMessage({ type: "branch", selection: { turnId: picked.entry.turnId, answerId: picked.entry.answerId,
    start: picked.start, end: picked.end, quote: picked.quote } });
};
turns.addEventListener("click", event => {
  const id = event.target.closest("mark[data-branch]")?.dataset.branch;
  if (id && window.getSelection().isCollapsed) vscode.postMessage({ type: "openBranch", id });
});
setKey.onclick = () => vscode.postMessage({ type: "setDeepSeekApiKey" });
find("#scope").addEventListener("change", () => { scopeChanged = true; });
provider.addEventListener("change", () => {
  chat?.turns.forEach((turn, i) => displayTurn(turn, i === 0));
  controls();
  save();
});
question.addEventListener("input", () => { save(); controls(); });
form.addEventListener("submit", event => {
  event.preventDefault();
  if (send.disabled) return;
  pendingId = crypto.randomUUID();
  save();
  controls();
  vscode.postMessage({ type: "submit", question: question.value, provider: provider.value, turnId: pendingId,
    scope: find("#scope")?.value, requestAccess: requestAccess() });
});
vscode.postMessage({ type: "ready" });
