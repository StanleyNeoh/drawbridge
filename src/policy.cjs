const modes = { otherPdfs: ["ask", "allow", "deny"], web: ["ask", "automatic", "deny"] };

function rootConversation(snapshot, chatId) {
  const chat = snapshot.conversations.find(item => item.id === chatId);
  return chat?.rootId ? snapshot.conversations.find(item => item.id === chat.rootId) : chat;
}

function effectiveMode(snapshot, chatId, kind) {
  const override = rootConversation(snapshot, chatId)?.searchSettings?.[kind];
  const value = override ?? snapshot.searchSettings?.[kind] ?? "ask";
  // An unrecognised stored setting cannot authorize a request.
  return modes[kind].includes(value) ? value : "deny";
}

function findTurn(snapshot, chatId, turnId) {
  return snapshot.conversations.find(chat => chat.id === chatId)?.turns.find(turn => turn.id === turnId);
}

function pdfPermission(snapshot, chatId, turnId) {
  const turn = findTurn(snapshot, chatId, turnId);
  const mode = effectiveMode(snapshot, chatId, "otherPdfs");
  if (!turn || mode === "deny" || turn.otherPdfChoice === "deny") return "deny";
  if (mode === "allow" || turn.otherPdfChoice === "once" || rootConversation(snapshot, chatId)?.searchSettings?.carried === true) return "allow";
  return "ask";
}

function recordPdfChoice(snapshot, chatId, turnId, choice) {
  const turn = findTurn(snapshot, chatId, turnId);
  if (!turn) return;
  if (choice === "deny") {
    turn.otherPdfChoice = "deny";
    return true;
  }
  if (pdfPermission(snapshot, chatId, turnId) !== "ask") return;
  if (choice === "once") turn.otherPdfChoice = "once";
  else if (choice === "carry") {
    const root = rootConversation(snapshot, chatId);
    root.searchSettings ??= {};
    root.searchSettings.carried = true;
  } else return;
  return true;
}

function validScopePath(value) {
  return typeof value === "string" && value.length > 0 && !/[\\:\0]/.test(value)
    && value.replace(/\/$/, "").split("/").every(part => part && part !== "." && part !== ".." && ![".git", ".drawbridge"].includes(part.toLowerCase()));
}

function pathExcluded(snapshot, relativePath) {
  if (!validScopePath(relativePath)) return true;
  const rules = snapshot.searchSettings?.excluded ?? [];
  if (!Array.isArray(rules)) return true;
  const normalize = value => process.platform === "win32" ? value.toLowerCase() : value;
  const path = normalize(relativePath);
  return rules.some(value => {
    if (!validScopePath(value)) return true;
    const rule = normalize(value);
    return rule.endsWith("/") ? path.startsWith(rule) : path === rule;
  });
}

module.exports = { modes, rootConversation, effectiveMode, pdfPermission, recordPdfChoice, validScopePath, pathExcluded };
