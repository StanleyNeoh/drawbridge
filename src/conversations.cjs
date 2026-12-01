const { randomUUID } = require("node:crypto");
const { visibleAnswer } = require("./branches.cjs");
const { samePath } = require("./project.cjs");

function titleOf(chat) { return chat.title ?? chat.turns[0].question; }

function childrenOf(snapshot, parent) {
  const chats = snapshot.conversations;
  if (parent?.kind === "folder") return chats.filter(chat => !chat.parent && chat.folderId === parent.id);
  if (parent) return chats.filter(chat => chat.parent?.chatId === parent.id);
  return [...(snapshot.chatFolders ?? []).map(folder => ({ ...folder, kind: "folder" })), ...chats.filter(chat => !chat.parent && !chat.folderId)];
}

function renameChat(snapshot, id, name) {
  const chat = snapshot.conversations.find(chat => chat.id === id);
  if (!chat) throw new Error("This conversation is unavailable.");
  if (!name?.trim()) throw new Error("Enter a name for this conversation.");
  chat.title = name.trim();
  chat.titleOrigin = "manual";
  return true;
}

function saveFolder(snapshot, id, name) {
  const folders = snapshot.chatFolders ??= [];
  const label = name.trim();
  if (!label) throw new Error("Enter a folder name.");
  if (folders.some(folder => folder.id !== id && folder.name.toLowerCase() === label.toLowerCase())) throw new Error("This chat folder already exists.");
  if (id) {
    const folder = folders.find(folder => folder.id === id);
    if (!folder) throw new Error("This chat folder is unavailable.");
    folder.name = label;
  } else folders.push({ id: randomUUID(), name: label });
  return true;
}

function moveChat(snapshot, id, folderId) {
  const chat = snapshot.conversations.find(chat => chat.id === id && !chat.parent);
  if (!chat) throw new Error("Select the root conversation to move its tree.");
  if (folderId && !(snapshot.chatFolders ?? []).some(folder => folder.id === folderId)) throw new Error("This chat folder is unavailable.");
  if (folderId) chat.folderId = folderId;
  else delete chat.folderId;
  return true;
}

function removeFolder(snapshot, id) {
  snapshot.chatFolders = (snapshot.chatFolders ?? []).filter(folder => folder.id !== id);
  for (const chat of snapshot.conversations) if (chat.folderId === id) delete chat.folderId;
  return true;
}

function validateOrganization(snapshot) {
  const folders = snapshot.chatFolders === undefined ? [] : snapshot.chatFolders;
  if (!Array.isArray(folders) || folders.some(folder => typeof folder?.id !== "string" || !folder.id.trim() ||
      typeof folder.name !== "string" || !folder.name.trim())) throw new Error("Invalid saved chat folders.");
  const ids = new Set(folders.map(folder => folder.id));
  const names = new Set(folders.map(folder => folder.name.toLowerCase()));
  if (ids.size !== folders.length || names.size !== folders.length || snapshot.conversations.some(chat =>
    (chat.title !== undefined && (typeof chat.title !== "string" || !chat.title.trim())) ||
    (chat.folderId !== undefined && (chat.parent || !ids.has(chat.folderId))) ||
    (chat.bookmarked !== undefined && typeof chat.bookmarked !== "boolean"))) throw new Error("Invalid conversation organization.");
}

const matchTypes = ["Title", "Opening question", "Source excerpt", "Message"];

function buildSearchIndex(snapshot) {
  const rows = [], trigrams = new Map();
  const roots = new Map(snapshot.conversations.filter(chat => !chat.parent).map(root => [root.id, root]));
  for (const chat of snapshot.conversations) {
    const root = roots.get(chat.rootId ?? chat.id);
    if (!root) continue;
    const add = (type, value, turnId, target) => {
      if (!value) return;
      const lower = value.toLowerCase();
      const row = { root, chatId: chat.id, turnId, type, target, value, lower };
      rows.push(row);
      for (let i = 0; i + 3 <= lower.length; i++) {
        const gram = lower.slice(i, i + 3);
        const posted = trigrams.get(gram);
        if (!posted) trigrams.set(gram, [row]);
        else if (posted.at(-1) !== row) posted.push(row);
      }
    };
    add("Title", titleOf(chat), undefined, "title");
    add("Opening question", chat.turns[0].question, chat.turns[0].id, "question");
    add("Source excerpt", chat.parent?.quote ?? chat.source?.quote, undefined, chat.parent ? "branch-source" : "source");
    for (const turn of chat.turns) {
      add("Message", turn.question, turn.id, "question");
      const answer = turn.attempts.at(-1)?.answer;
      if (answer) add("Message", visibleAnswer(answer), turn.id, "answer");
    }
  }
  return { rows, trigrams };
}

function searchConversations(index, { query, types = matchTypes, resource, unavailableOnly }, unavailable = new Set()) {
  const needle = query.toLowerCase().trim();
  let candidates = index.rows;
  // The rarest trigram bounds the scan while preserving exact substring matches.
  for (let i = 0; i + 3 <= needle.length; i++) {
    const rows = index.trigrams.get(needle.slice(i, i + 3));
    if (!rows) return [];
    if (rows.length < candidates.length) candidates = rows;
  }
  const groups = new Map();
  for (const { root, type, value, lower, turnId, target, chatId } of candidates) {
    if (!types.includes(type) || (resource && (!root.source || !samePath(root.source.relativePath, resource))) ||
        (unavailableOnly && !unavailable.has(root.id))) continue;
    const start = lower.indexOf(needle);
    if (start < 0) continue;
    const from = Math.max(0, start - 30), end = Math.min(value.length, start + Math.max(65, needle.length));
    const snippet = (from ? "…" : "") + value.slice(from, end).replace(/\s+/g, " ") + (end < value.length ? "…" : "");
    if (!groups.has(root.id)) groups.set(root.id, { rootId: root.id, title: titleOf(root), unavailable: unavailable.has(root.id), hits: [] });
    groups.get(root.id).hits.push({ type, snippet, chatId, turnId, target });
  }
  return [...groups.values()];
}

// An initial hosted answer can provide a title in the same response. A model
// that ignores the instruction still streams its reply normally.
async function* readTitle(chunks, setTitle) {
  let prefix = "", checking = true;
  for await (const chunk of chunks) {
    if (!checking) { yield chunk; continue; }
    prefix += chunk;
    const newline = prefix.indexOf("\n");
    if (newline >= 0 && /^Title: [^\r\n]{1,100}\r?$/.test(prefix.slice(0, newline))) {
      if (!prefix.slice(newline + 1).trim()) continue;
      setTitle(prefix.slice(7, newline).trim());
      yield prefix.slice(newline + 1).trimStart();
    } else if (newline === -1 && prefix.length <= 108 && ("Title: ".startsWith(prefix) || prefix.startsWith("Title: "))) {
      continue;
    } else yield prefix;
    checking = false;
  }
  if (checking && prefix) yield prefix;
}

module.exports = { titleOf, childrenOf, renameChat, saveFolder, moveChat, removeFolder, validateOrganization, matchTypes, buildSearchIndex, searchConversations, readTitle };
