const vscode = require("vscode");
const { randomUUID } = require("node:crypto");
const { isSelection, isSource, localUri, projectFolder, readPdf, samePath } = require("./project.cjs");
const { ProjectStore } = require("./store.cjs");
const { Session } = require("./session.cjs");
const { branchParent } = require("./branches.cjs");
const { childrenOf, titleOf } = require("./conversations.cjs");
const { installLibrary } = require("./chat-library.cjs");
const { referencesIn, resolveReference } = require("./references.cjs");
const { generateWithEvidence } = require("./generation.cjs");
const { createQuestionAccess, editSearchSettings } = require("./settings.cjs");
const { citations, webUrl } = require("./evidence.cjs");
const { renderView } = require("./views.cjs");
const { ChatSidebar } = require("./sidebar.cjs");
const { resolvePdfSource } = require("./project.cjs");
const { savedSources, sameDocument, rebindSources, setBookmark, saveNote, deleteNote } = require("./reading.cjs");
const { saveOcrPage, checkOcrSelection } = require("./ocr.cjs");

const pdfType = "drawbridge.reader";
const chatType = "drawbridge.conversation";
const deepseekKey = "deepseek.apiKey";
const readOnlyMessage = "This window has a read-only snapshot. Close the writing window and reload this window to edit.";
const report = error => { void vscode.window.showErrorMessage("Drawbridge: " + error.message); };
let workbench;

function activate(context) {
  workbench = new Workbench(context);
  workbench.register();
}

function deactivate() { return workbench?.close(); }

class Workbench {
  constructor(context) {
    this.context = context;
    this.readers = new Set();
    this.panels = new Map();
    this.pendingJumps = new Map();
    this.treeChanged = new vscode.EventEmitter();
    this.sidebar = new ChatSidebar(this);
  }

  folder() {
    return projectFolder(vscode.workspace.workspaceFolders, vscode.env.remoteName);
  }

  async setDeepSeekApiKey() {
    const value = await vscode.window.showInputBox({
      title: "Set DeepSeek API Key",
      prompt: "Enter your DeepSeek API key to save it in VS Code Secret Storage.",
      password: true,
      ignoreFocusOut: true,
      validateInput: text => text.trim() && !/\s/.test(text.trim()) ? undefined : "Enter a single API key."
    });
    if (value === undefined) return;
    await this.context.secrets.store(deepseekKey, value.trim());
    void vscode.window.showInformationMessage("DeepSeek API key saved.");
  }

  async *generateAnswer(input, options) {
    if (options.provider === "simulator") {
      options = { ...options, fail: vscode.workspace.getConfiguration("drawbridge").get("simulateAnswerFailure", false) === true };
    }
    const apiKey = options.provider === "deepseek" ? await this.context.secrets.get(deepseekKey) : undefined;
    const access = createQuestionAccess(vscode, this.session.store, options);
    yield* generateWithEvidence(input, options, { root: this.root.fsPath, access, apiKey });
  }

  async project() {
    const folder = this.folder();
    if (this.root && this.root.toString() !== folder.toString()) throw new Error("Reload the window to use the newly selected project.");
    this.root = folder;
    this.opening ??= ProjectStore.open(folder.fsPath).then(store => {
      this.session = new Session(store, {
        generate: (input, options) => this.generateAnswer(input, options),
        delayMs: () => vscode.workspace.getConfiguration("drawbridge").get("simulatedAnswerDelayMs", 3000),
        changed: (id, partial) => this.refresh(id, partial),
        completed: id => {
          void vscode.window.showInformationMessage("Drawbridge answer ready", "Open answer").then(choice => {
            if (choice) this.openChat(id).catch(report);
          });
        },
        report
      });
      this.tree.message = store.writable ? undefined : readOnlyMessage;
      return this.session;
    });
    return this.opening;
  }

  register() {
    const command = (id, action) => vscode.commands.registerCommand("drawbridge." + id, (...args) =>
      Promise.resolve().then(() => action(...args)).catch(report));
    this.tree = vscode.window.createTreeView("drawbridge.conversations", { treeDataProvider: {
      onDidChangeTreeData: this.treeChanged.event,
      getChildren: async parent => {
        try { return childrenOf((await this.project()).store.snapshot, parent); }
        catch (error) { this.tree.message = error.message; return []; }
      },
      getTreeItem: chat => {
        if (chat.kind === "folder") {
          const item = new vscode.TreeItem(chat.name, vscode.TreeItemCollapsibleState.Collapsed);
          item.contextValue = "chatFolder";
          item.id = "folder-" + chat.id;
          item.description = "Saved chat folder";
          return item;
        }
        const title = titleOf(chat);
        const hasChildren = this.session.conversations.some(child => child.parent?.chatId === chat.id);
        const item = new vscode.TreeItem(title, hasChildren ? vscode.TreeItemCollapsibleState.Collapsed : vscode.TreeItemCollapsibleState.None);
        item.id = chat.id;
        item.contextValue = chat.parent ? "branch" : "conversation";
        const unread = chat.turns.filter(turn => turn.attempts.at(-1).unread).length;
        item.description = unread ? unread + " unread" : chat.turns.at(-1).attempts.at(-1).status;
        if (chat.bookmarked) item.description += " · Bookmarked";
        item.command = { command: "drawbridge.openConversation", title: "Open conversation", arguments: [chat.id] };
        return item;
      }
    } });
    this.context.subscriptions.push(this.treeChanged, this.tree,
      ...installLibrary(vscode, this, command),
      vscode.window.registerWebviewViewProvider("drawbridge.sidebarChat", this.sidebar, { webviewOptions: { retainContextWhenHidden: true } }),
      command("chatInSidebar", node => this.chooseSurface(node, "sidebar")),
      command("chatInEditor", node => this.chooseSurface(node, "editor")),
      vscode.workspace.onDidChangeWorkspaceFolders(() => this.treeChanged.fire()),
      command("projectSearchSettings", () => editSearchSettings(vscode, this, "project")),
      command("treeSearchSettings", item => editSearchSettings(vscode, this, "tree", item?.id)),
      command("setDeepSeekApiKey", () => this.setDeepSeekApiKey()),
      command("removeDeepSeekApiKey", async () => {
        await this.context.secrets.delete(deepseekKey);
        void vscode.window.showInformationMessage("DeepSeek API key removed.");
      }),
      command("openProject", async () => {
        const folders = await vscode.window.showOpenDialog({
          canSelectFolders: true, canSelectFiles: false, canSelectMany: false, openLabel: "Open Drawbridge project"
        });
        if (!folders?.length) return;
        if (!localUri(folders[0])) throw new Error("Select a local folder in a desktop window.");
        await vscode.commands.executeCommand("vscode.openFolder", folders[0], { forceNewWindow: true });
      }),
      command("newConversation", () => this.openChat(randomUUID())),
      command("openConversation", async id => {
        const session = await this.project();
        if (!session.chat(id)) {
          const choices = session.conversations.map(chat => ({ id: chat.id, label: titleOf(chat) }));
          if (!choices.length) return this.openChat(randomUUID());
          id = (await vscode.window.showQuickPick(choices, { placeHolder: "Open a saved conversation" }))?.id;
        }
        if (id) await this.openChat(id);
      }),
      vscode.window.registerCustomEditorProvider(pdfType, {
        openCustomDocument: async uri => {
          const root = this.folder();
          if (!localUri(uri)) throw new Error("Open a PDF from the local project.");
          return { uri, ...await readPdf(root.fsPath, uri.fsPath), dispose() {} };
        },
        resolveCustomEditor: (document, panel) => this.attachReader(document, panel)
      }, { supportsMultipleEditorsPerDocument: true }),
      vscode.window.registerWebviewPanelSerializer(chatType, {
        deserializeWebviewPanel: async (panel, state) => {
          this.attachChat(panel, typeof state?.id === "string" ? state.id : randomUUID(), isSource(state?.source) ? state.source : null, undefined, state?.parent);
        }
      })
    );
  }

  listen(panel, receive) {
    const listener = panel.webview.onDidReceiveMessage(message => {
      if (!message || typeof message.type !== "string") return;
      return Promise.resolve().then(() => receive(message)).catch(error => {
        void panel.webview.postMessage({ type: "error", message: error.message });
      });
    });
    panel.onDidDispose(() => listener.dispose());
  }

  matches(source, document) {
    return sameDocument(source, document);
  }

  async restoreReaderSources(reader) {
    const { document } = reader;
    const store = this.session.store;
    const previousPaths = new Set(savedSources(store.snapshot)
      .filter(source => source.revision === document.revision && source.relativePath !== document.relativePath)
      .map(source => source.relativePath));
    for (const relativePath of previousPaths) {
      const previous = { relativePath, revision: document.revision };
      const current = await resolvePdfSource(this.folder().fsPath, previous).catch(() => undefined);
      if (!current || !sameDocument(current, document)) continue;
      reader.aliases.add(relativePath);
      await rebindSources(store, previous, current);
    }
  }

  async sendMarks(reader) {
    const matches = source => this.matches(source, reader.document) ||
      (source?.revision === reader.document.revision && reader.aliases.has(source.relativePath));
    const records = (this.session?.conversations ?? []).filter(chat => !chat.parent && matches(chat.source))
      .map(chat => ({ id: chat.id, question: chat.turns[0].question, anchor: chat.source,
        unread: this.session.conversations.filter(item => item.id === chat.id || item.rootId === chat.id)
          .reduce((count, item) => count + item.turns.filter(turn => turn.attempts.at(-1).unread).length, 0) }));
    for (const draft of [...this.panels.values(), this.sidebar.entry]) {
      if (draft && !draft.parent && !this.session?.chat(draft.id) && !records.some(item => item.id === draft.id) && matches(draft.source)) {
        records.push({ id: draft.id, question: draft.source.quote, anchor: draft.source });
      }
    }
    const reading = (this.session?.store.snapshot.reading ?? []).filter(item => matches(item.source));
    return reader.panel.webview.postMessage({ type: "marks", records, reading, writable: Boolean(this.session?.store.writable) });
  }

  refreshMarks() {
    for (const reader of this.readers) {
      this.sendMarks(reader).catch(error => { if (this.readers.has(reader)) report(error); });
    }
  }

  attachReader(document, panel) {
    const reader = { document, panel, aliases: new Set() };
    this.readers.add(reader);
    panel.onDidDispose(() => {
      this.readers.delete(reader);
      reader.recognizing?.abort();
      for (const entry of this.panels.values()) if (entry.reader === reader) entry.reader = undefined;
    });
    this.listen(panel, async message => {
      if (message.type === "ready") {
        // Rendering a PDF remains available if the conversation store cannot be opened.
        const bytes = document.bytes;
        await panel.webview.postMessage({ type: "pdf", revision: document.revision,
          bytes: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) });
        try { await this.project(); await this.restoreReaderSources(reader); } catch (error) { this.tree.message = error.message; }
        await panel.webview.postMessage({ type: "ocrPages", revision: document.revision, available: process.platform === "win32",
          pages: (this.session?.store.snapshot.ocrPages ?? []).filter(page => page.revision === document.revision) });
        await this.sendMarks(reader);
        const key = document.uri.toString();
        const pending = this.pendingJumps.get(key);
        if (pending) {
          if (this.matches(pending.anchor, document)) reader.jump = pending;
          this.pendingJumps.delete(key);
        }
        if (reader.jump) await panel.webview.postMessage(reader.jump);
      }
      if (message.type === "jumped" && reader.jump?.id === message.id) reader.jump = undefined;
      if (message.type === "recognizePage" && !reader.recognizing) {
        const controller = reader.recognizing = new AbortController();
        try {
          const { store } = await this.project();
          const page = await saveOcrPage(store, document.revision, message.pageIndex, message.image, controller.signal);
          await Promise.all([...this.readers].filter(item => item.document.revision === document.revision)
            .map(item => item.panel.webview.postMessage({ type: "ocrPage", page })));
        } catch (error) {
          if (!controller.signal.aborted) await panel.webview.postMessage({ type: "ocrError", pageIndex: message.pageIndex, message: error.message });
        } finally { reader.recognizing = undefined; }
      }
      if (["bookmark", "saveNote", "deleteNote"].includes(message.type)) {
        const { store } = await this.project();
        if (message.type === "bookmark") await setBookmark(store, document, message.pageIndex, message.enabled);
        if (message.type === "saveNote") await saveNote(store, document, message);
        if (message.type === "deleteNote") await deleteNote(store, document, message.id);
        this.refreshMarks();
      }
      if (message.type === "ask" && isSelection(message.selection)) {
        if (message.selection.ocrId) checkOcrSelection((await this.project()).store.snapshot, document, message.selection);
        const { start, end, quote, prefix, suffix, pageIndex } = message.selection;
        await this.openChat(randomUUID(), { start, end, quote, prefix, suffix, pageIndex,
          ...(message.selection.ocrId ? { ocrId: message.selection.ocrId } : {}),
          relativePath: document.relativePath, revision: document.revision }, reader);
      }
      if (message.type !== "open" || typeof message.id !== "string") return;
      const origin = this.session?.chat(message.id)?.source ?? this.panels.get(message.id)?.source ??
        (this.sidebar.entry?.id === message.id ? this.sidebar.entry.source : undefined);
      if (this.matches(origin, document) ||
          (origin?.revision === document.revision && reader.aliases.has(origin.relativePath))) {
        await this.openChat(message.id, null, reader);
      }
    });
    panel.webview.html = renderView(panel.webview, this.context.extensionUri, "reader");
  }

  async chooseSurface(node, placement) {
    const session = await this.project();
    let id = node?.id ?? this.lastChatId;
    if (!id) id = (await vscode.window.showQuickPick(session.conversations.map(chat => ({
      id: chat.id, label: chat.title ?? chat.turns[0].question
    })), { placeHolder: "Choose a conversation" }))?.id;
    if (!id) return;
    const draft = this.panels.get(id) ?? (this.sidebar.entry?.id === id ? this.sidebar.entry : undefined);
    return this.openChat(id, draft?.source, draft?.reader, draft?.parent, placement);
  }

  async openChat(id, source = null, reader, parent = null, placement) {
    const session = await this.project();
    if (!session.chat(id) && !session.store.writable) throw new Error(readOnlyMessage);
    this.lastChatId = id;
    if ((placement ?? vscode.workspace.getConfiguration("drawbridge").get("chatPlacement", "editor")) === "sidebar") {
      return this.sidebar.open(id, source, reader, parent);
    }
    const existing = this.panels.get(id);
    if (existing) {
      if (reader) existing.reader = reader;
      existing.panel.reveal(existing.panel.viewColumn);
      return existing;
    }
    const chat = session.chat(id);
    const title = chat?.title ?? chat?.turns[0].question ?? (parent ? "New branch" : "New conversation");
    return this.attachChat(vscode.window.createWebviewPanel(chatType, title, vscode.ViewColumn.Beside), id, source, reader, parent);
  }

  async jumpToAnswer(parent) {
    const reference = branchParent((await this.project()).conversations, parent);
    const entry = await this.openChat(reference.chatId);
    entry.answerJump = reference;
    await this.sendChat(entry);
  }

  attachChat(panel, id, source, reader, parent = null) {
    const entry = { id, panel, source, reader, parent };
    if (!panel.sidebar) this.panels.set(id, entry);
    if (source) this.refreshMarks();
    panel.onDidDispose(() => {
      if (this.panels.get(id) === entry) this.panels.delete(id);
      if (source && !this.session?.chat(id)) this.refreshMarks();
    });
    this.listen(panel, async message => {
      if (message.type === "setDeepSeekApiKey") return this.setDeepSeekApiKey();
      const session = await this.project();
      const chat = session.chat(id);
      if (message.type === "answerRead" && !session.store.writable) return;
      if (message.type === "answerRead" && panel.visible !== false) {
        const changed = await session.store.change(snapshot => {
          const turn = snapshot.conversations.find(item => item.id === id)?.turns.find(item => item.id === message.turnId);
          const attempt = turn?.attempts.at(-1);
          if (attempt?.unread && attempt.answer?.id === message.answerId) { attempt.unread = false; return true; }
        });
        if (changed) this.refresh(id);
        return;
      }
      if (message.type === "citation") {
        const attempt = chat?.turns.find(turn => turn.id === message.turnId)?.attempts.at(-1);
        const item = attempt?.answer && citations(attempt.answer.text, attempt.evidence ?? []).find(ref => ref.id === message.citationId);
        if (!item) throw new Error("This answer has no verified source for that citation.");
        if (item.kind === "pdf") await this.jump(id + "-" + item.id, item);
        else await vscode.env.openExternal(vscode.Uri.parse(webUrl(item.url)));
        return;
      }
      if (message.type === "branch") {
        const anchor = branchParent(session.conversations, { ...message.selection, chatId: id });
        await this.openChat(randomUUID(), chat.source, entry.reader, anchor);
      }
      if (message.type === "openBranch" && session.chat(message.id)?.parent?.chatId === id) await this.openChat(message.id);
      if (message.type === "openReference" && chat?.turns.some(turn => referencesIn(turn.question).includes(message.reference))) {
        const ref = resolveReference(session.conversations, message.reference);
        if (ref.kind === "answer") await this.jumpToAnswer(ref.anchor);
        else if (ref.kind === "passage") await this.jump(ref.id, session.chat(ref.id).source);
        else await this.openChat(ref.id);
      }
      if (message.type === "turnJumped") delete entry.turnJump;
      if (message.type === "parentAnswer" && (chat?.parent ?? parent)) await this.jumpToAnswer(chat?.parent ?? parent);
      if (message.type === "answerJumped" && entry.answerJump?.answerId === message.answerId) delete entry.answerJump;
      if (message.type === "submit" && typeof message.turnId === "string" && message.turnId) {
        await session.submit(id, chat?.source ?? source, message.question, message.turnId, message.provider,
          chat ? null : parent, message.scope, message.requestAccess);
      }
      if (message.type === "cancel") await session.cancel(id, message.turnId, message.attemptId);
      if (message.type === "retry") await session.retry(id, message.turnId, message.attemptId, message.provider, message.scope, message.requestAccess);
      if (message.type === "jump") await this.jump(id, chat?.source ?? source);
      await this.sendChat(entry);
    });
    panel.webview.html = renderView(panel.webview, this.context.extensionUri, "chat", id, panel.sidebar);
    return entry;
  }

  async sendChat({ panel, id, source, parent, answerJump, turnJump }) {
    const session = this.session;
    const chat = session.chat(id);
    const title = chat?.title ?? chat?.turns[0].question ?? (parent ? "New branch" : "New conversation");
    panel.title = chat?.turns.some(turn => turn.attempts.at(-1).unread) ? "Unread · " + title : title;
    const turns = (chat?.turns ?? []).map(turn => {
      const attempt = turn.attempts.at(-1);
      return { id: turn.id, question: turn.question, attemptId: attempt.id, status: attempt.status, provider: attempt.provider ?? "simulator",
        scope: attempt.scope, startedAt: attempt.startedAt, usage: attempt.usage, evidence: attempt.evidence, provenance: attempt.provenance, unread: attempt.unread,
        references: referencesIn(turn.question),
        answer: attempt.answer, error: attempt.error, partial: session.jobs.get(attempt.id)?.partial };
    });
    const children = session.conversations.filter(child => child.parent?.chatId === id)
      .map(child => ({ id: child.id, title: child.title ?? child.turns[0].question, anchor: child.parent }));
    return panel.webview.postMessage({ type: "chat", id, title, source: chat?.source ?? source,
      parent: chat?.parent ?? parent, answerJump, turnJump, children, turns, readOnly: session.store.writable ? "" : readOnlyMessage });
  }

  refresh(id, partial) {
    const entry = this.panels.get(id);
    if (entry) this.sendChat(entry).catch(error => { if (this.panels.get(id) === entry) report(error); });
    const side = this.sidebar.entry;
    if (side?.id === id) this.sendChat(side).catch(error => { if (this.sidebar.entry === side) report(error); });
    if (partial) return;
    this.treeChanged.fire();
    this.refreshMarks();
  }

  async jump(id, source) {
    if (!isSource(source)) return;
    const root = this.folder();
    const current = await resolvePdfSource(root.fsPath, source);
    await rebindSources((await this.project()).store, source, current);
    source = { ...source, relativePath: current.relativePath };
    const uri = vscode.Uri.joinPath(root, ...source.relativePath.split("/"));
    const message = { type: "jump", id, pageIndex: source.pageIndex, anchor: source };
    const matches = [...this.readers].filter(reader => this.matches(source, reader.document));
    const origin = this.panels.get(id)?.reader;
    const reader = matches.includes(origin) ? origin : matches.find(item => item.panel.active) ?? matches.find(item => item.panel.visible) ?? matches[0];
    if (reader) {
      reader.jump = message;
      reader.panel.reveal(reader.panel.viewColumn);
      await reader.panel.webview.postMessage(message);
    } else {
      const key = uri.toString();
      if ([...this.readers].some(item => item.document.uri.toString() === key)) {
        throw new Error("The open reader shows a different revision. Reopen the PDF to jump to the saved passage.");
      }
      this.pendingJumps.set(key, message);
      try {
        await vscode.commands.executeCommand("vscode.openWith", uri, pdfType, vscode.ViewColumn.One);
      } catch (error) {
        if (this.pendingJumps.get(key) === message) this.pendingJumps.delete(key);
        throw error;
      }
    }
  }

  async close() {
    const session = await this.opening?.catch(() => undefined);
    await session?.close();
  }
}

module.exports = { activate, deactivate };
