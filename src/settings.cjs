const { projectPdfPaths } = require("./project.cjs");
const { modes, rootConversation, effectiveMode, pdfPermission, recordPdfChoice, pathExcluded } = require("./policy.cjs");
const { searchDeepSeek, validQuery } = require("./web-search.cjs");
const { EventEmitter } = require("node:events");
const { chooseExcludedPaths } = require("./scope-picker.cjs");

const changes = new WeakMap();
function policyChanges(store) {
  if (!changes.has(store)) changes.set(store, new EventEmitter());
  return changes.get(store);
}

const modeNames = { ask: "Ask", allow: "Allow", automatic: "Automatic", deny: "Block" };
const labels = { otherPdfs: "Other project PDFs", web: "Web search" };

function createQuestionAccess(vscode, store, { chatId, turnId, signal }, search = searchDeepSeek) {
  const approvedQueries = new Set();
  const pdfMode = () => pdfPermission(store.snapshot, chatId, turnId);
  const webMode = () => effectiveMode(store.snapshot, chatId, "web");
  const active = () => !signal?.aborted && Boolean(store.snapshot.conversations.find(chat => chat.id === chatId)?.turns.some(turn => turn.id === turnId));
  const canReadPath = relativePath => active() && pdfMode() === "allow" && !pathExcluded(store.snapshot, relativePath);
  const canUsePdf = relativePath => /\.pdf$/i.test(relativePath) && canReadPath(relativePath);
  const canUseWeb = query => active() && webMode() !== "deny" && (webMode() === "automatic" || approvedQueries.has(query));
  return {
    canUsePdf, eligiblePdf: canUsePdf, canUseWeb, canUseDirectory: canReadPath,
    watch(check) {
      const events = policyChanges(store);
      events.on("change", check);
      return () => events.off("change", check);
    },
    async allowOtherPdfs() {
      if (!active()) return false;
      if (pdfMode() !== "ask") return pdfMode() === "allow";
      const picked = await vscode.window.showQuickPick([
        { label: "Decline", choice: "deny" },
        { label: "Allow for this question", choice: "once" },
        { label: "Allow for this question and future questions in this tree", choice: "carry" }
      ], { title: "Search other project PDFs for this answer?", placeHolder: "Project exclusions apply to every search." });
      if (!picked || !active()) return false;
      await store.change(snapshot => signal?.aborted ? undefined : recordPdfChoice(snapshot, chatId, turnId, picked.choice));
      return active() && pdfMode() === "allow";
    },
    async searchWeb(proposedQuery, apiKey) {
      if (!active() || webMode() === "deny") return;
      let query = proposedQuery;
      if (webMode() === "ask") {
        query = await vscode.window.showInputBox({
          title: "Approve DeepSeek web search",
          prompt: "Edit the exact query. Press Enter to send it to DeepSeek Search using your account, or Escape to decline.",
          value: query, ignoreFocusOut: true,
          validateInput: value => validQuery(value) ? undefined : "Enter 1 to 128 characters."
        });
        if (query === undefined) return;
        approvedQueries.add(query);
      }
      if (!validQuery(query)) throw new Error("Enter a web query of 1 to 128 characters.");
      if (!canUseWeb(query)) return;
      const revoked = new AbortController();
      const recheck = () => { if (!canUseWeb(query)) revoked.abort(); };
      const events = policyChanges(store);
      events.on("change", recheck);
      try {
        const combined = signal ? AbortSignal.any([signal, revoked.signal]) : revoked.signal;
        const result = await search(query, { apiKey, signal: combined });
        if (canUseWeb(query)) return result;
      } catch (error) {
        if (!revoked.signal.aborted) throw error;
      } finally { events.off("change", recheck); }
    }
  };
}

async function editExclusions(vscode, store, rootPath) {
  const original = [...(store.snapshot.searchSettings?.excluded ?? [])];
  const paths = new Set(original);
  for await (const name of projectPdfPaths(rootPath, { includeDirectories: true })) paths.add(name);
  const selected = await chooseExcludedPaths(vscode, paths, original, store.writable);
  if (!selected) return;
  await store.change(snapshot => {
    const settings = snapshot.searchSettings ??= {};
    const next = new Set(settings.excluded ?? []);
    for (const name of original) if (!selected.has(name)) next.delete(name);
    for (const name of selected) if (!original.includes(name)) next.add(name);
    settings.excluded = [...next].sort();
    return true;
  });
  policyChanges(store).emit("change");
}

async function editSearchSettings(vscode, workbench, scope, chatId) {
  const session = await workbench.project();
  const store = session.store;
  const isTree = scope === "tree";
  if (isTree && !chatId) {
    const roots = session.conversations.filter(chat => !chat.parent);
    if (!roots.length) { void vscode.window.showInformationMessage("Send a first question to configure its tree."); return; }
    const choice = await vscode.window.showQuickPick(roots.map(chat => ({
      label: chat.title ?? chat.turns[0].question, id: chat.id
    })), { title: "Choose a conversation tree" });
    if (!choice) return;
    chatId = choice.id;
  }
  const root = rootConversation(store.snapshot, chatId);
  if (isTree && !root) throw new Error("Open an existing conversation tree.");
  const settings = (isTree ? root : store.snapshot).searchSettings ?? {};
  const items = Object.keys(labels).map(kind => ({
    label: labels[kind], kind, description: modeNames[effectiveMode(store.snapshot, chatId, kind)] +
      (isTree ? settings[kind] ? " · tree override" : " · inherited from project" : "") +
      (kind === "otherPdfs" && settings.carried && effectiveMode(store.snapshot, chatId, kind) === "ask" ? " · carried permission allows this tree" : "")
  }));
  if (isTree && settings.carried) items.push({ label: "Revoke carried permission for other PDFs", kind: "revoke" });
  if (!isTree) items.push({ label: "Excluded files and folders", kind: "excluded", description: (settings.excluded?.length ?? 0) + " rules" });
  const selected = await vscode.window.showQuickPick(items, {
    title: isTree ? "Conversation tree search settings" : "Project search settings",
    placeHolder: store.writable ? "Choose a setting to change" : "Read-only project settings"
  });
  if (!selected) return;
  const kind = selected.kind;
  if (kind === "excluded") return editExclusions(vscode, store, workbench.folder().fsPath);
  if (!store.writable) return;
  let value;
  if (kind !== "revoke") {
    const choices = modes[kind].map(mode => ({ label: modeNames[mode], value: mode }));
    if (isTree) choices.unshift({ label: "Inherit project setting", description: modeNames[effectiveMode(store.snapshot, undefined, kind)] });
    const picked = await vscode.window.showQuickPick(choices, { title: labels[kind] });
    if (!picked) return;
    value = picked.value;
  }
  await store.change(snapshot => {
    const target = isTree ? rootConversation(snapshot, chatId) : snapshot;
    if (!target) throw new Error("The conversation tree is unavailable.");
    const values = target.searchSettings ??= {};
    if (kind === "revoke") delete values.carried;
    else if (value === undefined) delete values[kind];
    else values[kind] = value;
    return true;
  });
  policyChanges(store).emit("change");
  const field = kind === "revoke" ? "otherPdfs" : kind;
  const currentMode = effectiveMode(store.snapshot, chatId, field);
  const inherited = isTree && rootConversation(store.snapshot, chatId).searchSettings?.[field] === undefined;
  const carried = field === "otherPdfs" && currentMode === "ask" && rootConversation(store.snapshot, chatId)?.searchSettings?.carried;
  void vscode.window.showInformationMessage(labels[field] + " · " + modeNames[currentMode] +
    (inherited ? " (inherited from project)" : "") + (carried ? " · carried permission allows this tree" : ""));
}

module.exports = { createQuestionAccess, editSearchSettings };
