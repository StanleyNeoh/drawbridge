const { branchParent, visibleAnswer } = require("./branches.cjs");

const pattern = /drawbridge:\/\/chat\/[A-Za-z0-9_%~-]+(?:\/passage|\/answer\/[A-Za-z0-9_%~-]+\/[A-Za-z0-9_%~-]+\/\d+-\d+)?/g;
const encode = id => encodeURIComponent(id).replace(/[.!'()*]/g, char => "%" + char.charCodeAt(0).toString(16));

function referenceText(chat, selection, passage = false) {
  const base = "drawbridge://chat/" + encode(chat.id);
  if (selection) return base + "/answer/" + encode(selection.turnId) + "/" + encode(selection.answerId) + "/" + selection.start + "-" + selection.end;
  return passage ? base + "/passage" : base;
}

function referencesIn(text) {
  return [...new Set(text.match(pattern) ?? [])];
}

function resolveReference(chats, text) {
  if (!referencesIn(text).includes(text)) throw new Error("The conversation reference is invalid.");
  const [id, kind, turnId, answerId, offsets] = text.slice("drawbridge://chat/".length).split("/").map(decodeURIComponent);
  const chat = chats.find(chat => chat.id === id);
  if (!chat) throw new Error("This conversation reference is unavailable in the current project.");
  if (kind === "passage" && !chat.source) throw new Error("This conversation has no PDF passage.");
  if (kind !== "answer") return { id, kind };
  const answer = chat.turns.find(turn => turn.id === turnId)?.attempts.find(attempt => attempt.answer?.id === answerId)?.answer;
  if (!answer) throw new Error("This answer version is unavailable in the current project.");
  const [start, end] = offsets.split("-").map(Number);
  const quote = visibleAnswer(answer).slice(start, end);
  return { id, kind, anchor: branchParent(chats, { chatId: id, turnId, answerId, start, end, quote }) };
}

function stripReferences(text) { return text.replace(pattern, "(local conversation reference)"); }

module.exports = { referenceText, referencesIn, resolveReference, stripReferences };
