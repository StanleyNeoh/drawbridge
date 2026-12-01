const { titleOf, renameChat, moveChat, saveFolder, removeFolder, matchTypes, buildSearchIndex, searchConversations } = require("./conversations.cjs");
const { projectPdfPaths, resolvePdfSource } = require("./project.cjs");
const { referenceText } = require("./references.cjs");
const { branchParent } = require("./branches.cjs");

function installLibrary(vscode, workbench, command) {
  const window = vscode.window;
  const searchChanged = new vscode.EventEmitter();
  let filters = { types: matchTypes }, query;
  let indexedSnapshot, index;
  const results = window.createTreeView("drawbridge.searchResults", { treeDataProvider: {
    onDidChangeTreeData: searchChanged.event,
    async getChildren(item) {
      if (item) return item.hits ?? [];
      if (query === undefined) return [];
      const session = await workbench.project();
      const unavailable = new Set(), sources = new Map();
      for (const chat of session.conversations.filter(chat => !chat.parent && chat.source)) {
        const key = JSON.stringify([chat.source.relativePath, chat.source.revision]);
        if (!sources.has(key)) sources.set(key, await resolvePdfSource(workbench.folder().fsPath, chat.source).then(() => true, () => false));
        if (!sources.get(key)) unavailable.add(chat.id);
      }
      if (indexedSnapshot !== session.store.snapshot) {
        index = buildSearchIndex(session.store.snapshot);
        indexedSnapshot = session.store.snapshot;
      }
      const groups = searchConversations(index, { ...filters, query }, unavailable);
      results.message = groups.length ? undefined : "No matching conversations.";
      return groups;
    },
    getTreeItem(item) {
      if (item.hits) {
        const group = new vscode.TreeItem(item.title, vscode.TreeItemCollapsibleState.Collapsed);
        group.id = "search-" + item.rootId;
        group.description = item.hits.length + (item.unavailable ? " · Source unavailable" : "");
        return group;
      }
      const hit = new vscode.TreeItem(item.snippet);
      hit.description = item.type;
      hit.command = { command: "drawbridge.openMatch", title: "Open match", arguments: [item] };
      return hit;
    }
  } });
  results.message = "Search this project's conversations.";

  async function pickChat(item, predicate = () => true) {
    const session = await workbench.project();
    const existing = session.chat(item?.id ?? item?.chatId);
    if (existing && predicate(existing)) return existing;
    const choices = session.conversations.filter(predicate).map(chat => ({ label: titleOf(chat), chat,
      description: chat.parent ? "Branch" : chat.source?.relativePath }));
    return (await window.showQuickPick(choices, { placeHolder: "Choose a conversation" }))?.chat;
  }

  async function update(mutate) {
    const session = await workbench.project();
    await session.store.change(mutate);
    workbench.treeChanged.fire();
    for (const entry of workbench.panels.values()) await workbench.sendChat(entry);
    if (workbench.sidebar.entry) await workbench.sendChat(workbench.sidebar.entry);
  }

  async function search() {
    const value = await window.showInputBox({ title: "Search Conversations", prompt: "Search saved conversation text", value: query });
    if (value === undefined) return;
    query = value;
    searchChanged.fire();
    await vscode.commands.executeCommand("drawbridge.searchResults.focus");
  }

  async function editFilters() {
    const session = await workbench.project();
    const paths = new Set(session.conversations.map(chat => chat.source?.relativePath).filter(Boolean));
    for await (const path of projectPdfPaths(workbench.folder().fsPath)) paths.add(path);
    const reader = [...workbench.readers].find(entry => entry.panel.active) ?? [...workbench.readers].find(entry => entry.panel.visible);
    const resources = [{ label: "Entire project" }];
    if (reader) resources.push({ label: "Current PDF", description: reader.document.relativePath, path: reader.document.relativePath });
    resources.push(...[...paths].sort().map(path => ({ label: path, path })));
    const choice = await window.showQuickPick(resources, { placeHolder: "Resource" });
    if (!choice) return;
    const types = await window.showQuickPick(matchTypes.map(label => ({ label, picked: filters.types.includes(label) })),
      { placeHolder: "Match types", canPickMany: true });
    if (!types) return;
    const state = await window.showQuickPick(["All source states", "Unavailable sources only"], { placeHolder: "Source availability" });
    if (!state) return;
    filters = { resource: choice.path, types: types.map(item => item.label), unavailableOnly: state === "Unavailable sources only" };
    if (query === undefined) query = "";
    searchChanged.fire();
    await vscode.commands.executeCommand("drawbridge.searchResults.focus");
  }

  async function chooseFolder(item) {
    const session = await workbench.project();
    const folders = session.store.snapshot.chatFolders ?? [];
    if (item?.kind === "folder") return folders.find(folder => folder.id === item.id);
    return (await window.showQuickPick(folders.map(folder => ({ label: folder.name, folder })), { placeHolder: "Choose a saved chat folder" }))?.folder;
  }

  return [results, searchChanged, workbench.treeChanged.event(() => searchChanged.fire()),
    command("searchConversations", search), command("searchFilters", editFilters),
    command("openMatch", async hit => {
      const session = await workbench.project();
      if (!session.chat(hit?.chatId)) throw new Error("This search result is unavailable.");
      const entry = await workbench.openChat(hit.chatId);
      entry.turnJump = { turnId: hit.turnId, target: hit.target };
      await workbench.sendChat(entry);
    }),
    command("renameConversation", async item => {
      const chat = await pickChat(item);
      if (!chat) return;
      const name = await window.showInputBox({ title: chat.parent ? "Label Branch" : "Rename Conversation", value: titleOf(chat) });
      if (name !== undefined) await update(snapshot => renameChat(snapshot, chat.id, name));
    }),
    command("bookmarkBranch", async item => {
      const chat = await pickChat(item, chat => Boolean(chat.parent));
      if (chat) await update(snapshot => {
        const branch = snapshot.conversations.find(node => node.id === chat.id);
        branch.bookmarked = !branch.bookmarked;
        return true;
      });
    }),
    command("openBookmarkedBranch", async item => {
      const tree = item?.rootId ?? item?.id;
      const chat = await pickChat(undefined, chat => chat.bookmarked && chat.parent && (!tree || chat.rootId === tree));
      if (chat) await workbench.openChat(chat.id);
    }),
    command("createChatFolder", async () => {
      const name = await window.showInputBox({ title: "Create Saved Chat Folder", prompt: "Folder name" });
      if (name !== undefined) await update(snapshot => saveFolder(snapshot, undefined, name));
    }),
    command("renameChatFolder", async item => {
      const folder = await chooseFolder(item);
      if (!folder) return;
      const name = await window.showInputBox({ title: "Rename Saved Chat Folder", value: folder.name });
      if (name !== undefined) await update(snapshot => saveFolder(snapshot, folder.id, name));
    }),
    command("removeChatFolder", async item => {
      const folder = await chooseFolder(item);
      if (folder && await window.showWarningMessage("Remove “" + folder.name + "” and return its conversations to the top level?",
        { modal: true }, "Remove folder") === "Remove folder") await update(snapshot => removeFolder(snapshot, folder.id));
    }),
    command("moveConversation", async item => {
      const chat = await pickChat(item, chat => !chat.parent);
      if (!chat) return;
      const session = await workbench.project();
      const choices = [{ label: "Conversations (top level)" }, ...(session.store.snapshot.chatFolders ?? []).map(f => ({ label: f.name, id: f.id }))];
      const folder = await window.showQuickPick(choices, { placeHolder: "Move this conversation tree to…" });
      if (folder) await update(snapshot => moveChat(snapshot, chat.id, folder.id));
    }),
    command("copyConversationReference", async item => {
      const chat = await pickChat(item);
      if (!chat) return;
      const session = await workbench.project();
      const anchor = item?.selection ? branchParent(session.conversations, { ...item.selection, chatId: chat.id }) : undefined;
      await vscode.env.clipboard.writeText(referenceText(chat, anchor, item?.drawbridgeReference === "passage" && Boolean(chat.source)));
    })
  ];
}

module.exports = { installLibrary };
