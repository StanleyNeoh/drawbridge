const { Parser } = require("commonmark");

// Store precisely the visible text runs. Existing versions remain selectable if
// a later release changes its Markdown renderer. HTML and URLs stay inert.
function answerRuns(markdown) {
  const walker = new Parser().parse(markdown).walker();
  const runs = [];
  const styles = [];
  const containers = new Set(["emph", "strong", "link", "heading", "block_quote"]);
  let paragraphBreak = false;
  function append(text, style = styles.join(" ")) {
    if (!text) return;
    if (paragraphBreak && runs.length) runs.push({ text: "\n\n", style: "" });
    paragraphBreak = false;
    const last = runs.at(-1);
    if (last?.style === style) last.text += text;
    else runs.push({ text, style });
  }
  let event;
  while ((event = walker.next())) {
    const { node, entering } = event;
    if (containers.has(node.type)) {
      if (entering) styles.push(node.type);
      else styles.pop();
    }
    if (node.type === "paragraph" || node.type === "heading") {
      if (!entering) paragraphBreak = true;
    } else if (node.type === "item" && entering) {
      const list = node.parent;
      list.nextNumber ??= list.listStart;
      append(list.listType === "ordered" ? list.nextNumber++ + ". " : "• ");
    } else if (node.type === "code_block" || node.type === "code") {
      append(node.type === "code_block" ? node.literal.replace(/\n$/, "") : node.literal, "code");
      if (node.type === "code_block") paragraphBreak = true;
    } else if (node.type === "softbreak" || node.type === "linebreak") {
      append("\n");
    } else if (node.literal != null) {
      append(node.literal);
    } else if (node.type === "thematic_break") {
      append("—");
      paragraphBreak = true;
    }
  }
  return runs;
}

function visibleAnswer(answer) {
  return answer.runs ? answer.runs.map(run => run.text).join("") : answer.text;
}

function resolveTurn(chats, ref) {
  const chat = chats.find(chat => chat.id === ref.chatId);
  const turn = chat?.turns.find(turn => turn.id === ref.turnId);
  const attempt = turn?.attempts.find(attempt => attempt.status === "Completed" && attempt.answer.id === ref.answerId);
  if (!attempt) throw new Error("The selected answer version is unavailable.");
  return { chat, turn, attempt };
}

function branchParent(chats, selection) {
  const { chatId, turnId, answerId, start, end, quote } = selection;
  const { attempt } = resolveTurn(chats, selection);
  const text = visibleAnswer(attempt.answer);
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end <= start || end > text.length ||
      typeof quote !== "string" || !quote.trim() || text.slice(start, end) !== quote) {
    throw new Error("Select text within one completed answer.");
  }
  return { chatId, turnId, answerId, start, end, quote };
}

function completedRefs(chat, turns) {
  const refs = [];
  for (const turn of turns) {
    const attempt = turn.attempts.at(-1);
    if (attempt.status === "Completed") refs.push({ chatId: chat.id, turnId: turn.id, answerId: attempt.answer.id });
  }
  return refs;
}

function branchLineage(chats, selection) {
  const parent = branchParent(chats, selection);
  const { chat, turn } = resolveTurn(chats, parent);
  const inherited = [...(chat.inherited ?? []), ...completedRefs(chat, chat.turns.slice(0, chat.turns.indexOf(turn))),
    { chatId: chat.id, turnId: turn.id, answerId: parent.answerId }];
  return { parent, inherited, rootId: chat.rootId ?? chat.id, source: chat.source };
}

function historyFor(chats, chat, turnIndex, provider) {
  const refs = [...(chat.inherited ?? []), ...completedRefs(chat, chat.turns.slice(0, turnIndex))];
  const history = [];
  for (let i = refs.length - 1; i >= 0; i--) {
    const { turn, attempt } = resolveTurn(chats, refs[i]);
    if (provider === "deepseek" && (attempt.provider !== "deepseek" || attempt.provenance?.extendedContext)) continue;
    history.unshift({ role: "user", content: turn.question }, { role: "assistant", content: attempt.answer.text });
    if (provider === "deepseek" && history.length === 12) break;
  }
  return history;
}

function sameRef(a, b) {
  return a && b && a.chatId === b.chatId && a.turnId === b.turnId && a.answerId === b.answerId;
}

function validateBranches(chats) {
  for (const chat of chats) {
    if (!chat.parent) {
      if (chat.inherited !== undefined || chat.rootId !== undefined) throw new Error("Invalid conversation ancestry.");
      continue;
    }
    const expected = branchLineage(chats, chat.parent);
    const root = chats.find(root => root.id === chat.rootId);
    if (!root || root.parent || chat.id === chat.parent.chatId || expected.rootId !== root.id ||
        !Array.isArray(chat.inherited) || !sameRef(chat.inherited.at(-1), chat.parent)) throw new Error("Invalid conversation ancestry.");
    // Older failed turns can complete later. A frozen snapshot can omit those
    // turns but can never introduce a sibling, later turn, or different version.
    let index = 0;
    for (const ref of expected.inherited) {
      if (sameRef(ref, chat.inherited[index])) index++;
    }
    if (index !== chat.inherited.length) throw new Error("Invalid inherited conversation history.");
    const seen = new Set([chat.id]);
    let parent = chat.parent;
    while (parent) {
      if (seen.has(parent.chatId)) throw new Error("Invalid conversation cycle.");
      seen.add(parent.chatId);
      parent = chats.find(item => item.id === parent.chatId)?.parent;
    }
  }
}

module.exports = { answerRuns, visibleAnswer, branchParent, branchLineage, historyFor, validateBranches };
