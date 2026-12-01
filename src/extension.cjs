const vscode = require("vscode");
const { randomUUID } = require("node:crypto");
const { isSelection, isSource, localUri, projectFolder, readPdf, samePath } = require("./project.cjs");
const { ProjectStore } = require("./store.cjs");
const { Session } = require("./session.cjs");
const { renderView } = require("./views.cjs");

const pdfType = "drawbridge.reader";
const chatType = "drawbridge.conversation";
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
  }

  folder() {
    return projectFolder(vscode.workspace.workspaceFolders, vscode.env.remoteName);
  }

  async project() {
    const folder = this.folder();
    if (this.root && this.root.toString() !== folder.toString()) throw new Error("Reload the window to use the newly selected project.");
    this.root = folder;
    this.opening ??= ProjectStore.open(folder.fsPath).then(store => {
      this.session = new Session(store, {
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
        if (parent) return [];
        try { return (await this.project()).conversations; }
        catch (error) { this.tree.message = error.message; return []; }
      },
      getTreeItem: chat => {
        const title = chat.turns[0].question;
        const item = new vscode.TreeItem(title, vscode.TreeItemCollapsibleState.None);
        item.id = chat.id;
        item.description = chat.turns.at(-1).attempts.at(-1).status;
        item.command = { command: "drawbridge.openConversation", title: "Open conversation", arguments: [chat.id] };
        return item;
      }
    } });
    this.context.subscriptions.push(this.treeChanged, this.tree,
      vscode.workspace.onDidChangeWorkspaceFolders(() => this.treeChanged.fire()),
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
          const choices = session.conversations.map(chat => ({ id: chat.id, label: chat.turns[0].question }));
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
          this.attachChat(panel, typeof state?.id === "string" ? state.id : randomUUID(), isSource(state?.source) ? state.source : null);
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
    return source?.revision === document.revision && samePath(source.relativePath, document.relativePath);
  }

  async sendMarks(reader) {
    const records = (this.session?.conversations ?? []).filter(chat => this.matches(chat.source, reader.document))
      .map(chat => ({ id: chat.id, question: chat.turns[0].question, anchor: chat.source }));
    for (const draft of this.panels.values()) {
      if (!this.session?.chat(draft.id) && this.matches(draft.source, reader.document)) {
        records.push({ id: draft.id, question: draft.source.quote, anchor: draft.source });
      }
    }
    return reader.panel.webview.postMessage({ type: "marks", records });
  }

  refreshMarks() {
    for (const reader of this.readers) {
      this.sendMarks(reader).catch(error => { if (this.readers.has(reader)) report(error); });
    }
  }

  attachReader(document, panel) {
    const reader = { document, panel };
    this.readers.add(reader);
    panel.onDidDispose(() => {
      this.readers.delete(reader);
      for (const entry of this.panels.values()) if (entry.reader === reader) entry.reader = undefined;
    });
    this.listen(panel, async message => {
      if (message.type === "ready") {
        // Rendering a PDF remains available if the conversation store cannot be opened.
        const bytes = document.bytes;
        await panel.webview.postMessage({ type: "pdf", revision: document.revision,
          bytes: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) });
        try { await this.project(); } catch (error) { this.tree.message = error.message; }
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
      if (message.type === "ask" && isSelection(message.selection)) {
        const { start, end, quote, prefix, suffix, pageIndex } = message.selection;
        await this.openChat(randomUUID(), { start, end, quote, prefix, suffix, pageIndex,
          relativePath: document.relativePath, revision: document.revision }, reader);
      }
      const origin = this.session?.chat(message.id)?.source ?? this.panels.get(message.id)?.source;
      if (message.type === "open" && this.matches(origin, document)) {
        await this.openChat(message.id, null, reader);
      }
    });
    panel.webview.html = renderView(panel.webview, this.context.extensionUri, "reader");
  }

  async openChat(id, source = null, reader) {
    const session = await this.project();
    const existing = this.panels.get(id);
    if (existing) {
      if (reader) existing.reader = reader;
      existing.panel.reveal(existing.panel.viewColumn);
      return;
    }
    if (!session.chat(id) && !session.store.writable) throw new Error(readOnlyMessage);
    const title = session.chat(id)?.turns[0].question ?? "New conversation";
    this.attachChat(vscode.window.createWebviewPanel(chatType, title, vscode.ViewColumn.Beside), id, source, reader);
  }

  attachChat(panel, id, source, reader) {
    const entry = { id, panel, source, reader };
    this.panels.set(id, entry);
    if (source) this.refreshMarks();
    panel.onDidDispose(() => {
      if (this.panels.get(id) === entry) this.panels.delete(id);
      if (source && !this.session?.chat(id)) this.refreshMarks();
    });
    this.listen(panel, async message => {
      const session = await this.project();
      const chat = session.chat(id);
      if (message.type === "submit" && typeof message.turnId === "string" && message.turnId) {
        await session.submit(id, chat?.source ?? source, message.question, message.turnId);
      }
      if (message.type === "cancel") await session.cancel(id, message.turnId, message.attemptId);
      if (message.type === "retry") await session.retry(id, message.turnId, message.attemptId);
      if (message.type === "jump") await this.jump(id, chat?.source ?? source);
      await this.sendChat(entry);
    });
    panel.webview.html = renderView(panel.webview, this.context.extensionUri, "chat");
  }

  async sendChat({ panel, id, source }) {
    const session = this.session;
    const chat = session.chat(id);
    const title = chat?.turns[0].question ?? "New conversation";
    panel.title = title;
    const turns = (chat?.turns ?? []).map(turn => {
      const attempt = turn.attempts.at(-1);
      return { id: turn.id, question: turn.question, attemptId: attempt.id, status: attempt.status,
        answer: attempt.answer, error: attempt.error, partial: session.jobs.get(attempt.id)?.partial };
    });
    return panel.webview.postMessage({ type: "chat", id, title, source: chat?.source ?? source,
      turns, readOnly: session.store.writable ? "" : readOnlyMessage });
  }

  refresh(id, partial) {
    const entry = this.panels.get(id);
    if (entry) this.sendChat(entry).catch(error => { if (this.panels.get(id) === entry) report(error); });
    if (partial) return;
    this.treeChanged.fire();
    this.refreshMarks();
  }

  async jump(id, source) {
    if (!isSource(source)) return;
    const root = this.folder();
    const uri = vscode.Uri.joinPath(root, ...source.relativePath.split("/"));
    const current = await readPdf(root.fsPath, uri.fsPath).catch(() => undefined);
    if (!current || !this.matches(source, current)) throw new Error("Source unavailable. The saved PDF is missing or has changed at its original path.");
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
