const vscode = require("vscode");
const { createHash, randomUUID } = require("node:crypto");
const fs = require("node:fs/promises");
const path = require("node:path");
const { Store, beginAttempt, settleAttempt } = require("./state.cjs");

const pdfType = "drawbridge.pdf";
const chatType = "drawbridge.chat";
const answerDelay = 25_000;
let controller;

async function activate(context) {
  const root = vscode.workspace.workspaceFolders?.[0]?.uri;
  if (!root || vscode.workspace.workspaceFolders.length !== 1 || root.scheme !== "file") {
    void vscode.window.showInformationMessage("Open one local folder to run the Drawbridge prototype.");
    return;
  }
  const project = new Controller(context, root);
  await project.store.load();
  controller = project;

  context.subscriptions.push(
    project.changed,
    vscode.window.registerCustomEditorProvider(pdfType, {
      openCustomDocument: uri => ({ uri, dispose() {} }),
      resolveCustomEditor: (document, panel) => project.attachPdf(document.uri, panel)
    }, { supportsMultipleEditorsPerDocument: true }),
    vscode.window.createTreeView("drawbridge.branches", { treeDataProvider: project.branchTree() }),
    vscode.window.registerWebviewPanelSerializer(chatType, {
      async deserializeWebviewPanel(panel, state) {
        project.currentId = project.record(state?.id)?.id;
        project.attachChat(panel);
      }
    }),
    vscode.commands.registerCommand("drawbridge.openChat", id => project.openChat(id)),
    vscode.commands.registerCommand("drawbridge.cancel", () => project.cancel())
  );
}

function deactivate() {
  controller?.stopTimers();
}

class Controller {
  constructor(context, root) {
    this.context = context;
    this.root = root;
    this.store = new Store(root.fsPath);
    this.changed = new vscode.EventEmitter();
    this.readers = new Set();
    this.jobs = new Map();
  }

  record(id) {
    return this.store.records.find(item => item.id === id);
  }

  branchTree() {
    return {
      onDidChangeTreeData: this.changed.event,
      getChildren: parent => this.store.records.filter(item => item.parentId === parent?.id),
      getTreeItem: record => {
        const hasChildren = this.store.records.some(item => item.parentId === record.id);
        const item = new vscode.TreeItem(record.question, hasChildren
          ? vscode.TreeItemCollapsibleState.Collapsed
          : vscode.TreeItemCollapsibleState.None);
        item.id = record.id;
        item.description = record.status === "complete" ? "" : record.status;
        item.command = { command: "drawbridge.openChat", title: "Open Conversation", arguments: [record.id] };
        return item;
      }
    };
  }

  handle(webview, receive) {
    return webview.onDidReceiveMessage(message => {
      Promise.resolve().then(() => receive(message)).catch(error => {
        void vscode.window.showErrorMessage("Drawbridge: " + error.message);
      });
    });
  }

  async identity(uri) {
    if (uri.scheme !== "file") throw new Error("Open a PDF in the local project folder");
    const realPath = await fs.realpath(uri.fsPath);
    const root = await fs.realpath(this.root.fsPath);
    const relativePath = path.relative(root, realPath);
    if (!relativePath || relativePath.startsWith(".." + path.sep) || relativePath === ".." || path.isAbsolute(relativePath)) {
      throw new Error("Open a PDF in the project folder");
    }
    const bytes = await fs.readFile(realPath);
    const hash = createHash("sha256").update(bytes).digest("hex");
    return { relativePath: relativePath.split(path.sep).join("/"), bytes, hash };
  }

  async attachPdf(uri, panel) {
    const document = await this.identity(uri);
    const reader = { uri, panel, document };
    this.readers.add(reader);
    const webview = panel.webview;
    const resources = vscode.Uri.joinPath(this.context.extensionUri, "node_modules", "pdfjs-dist");
    const url = (...segments) => webview.asWebviewUri(vscode.Uri.joinPath(resources, ...segments)).toString();
    const listener = this.handle(webview, async message => {
      if (message.type === "ready") {
        await webview.postMessage({
          type: "pdf",
          bytes: document.bytes.buffer.slice(document.bytes.byteOffset, document.bytes.byteOffset + document.bytes.byteLength),
          document: { hash: document.hash }
        });
        this.sendRecords(reader);
        if (this.pendingJump?.uri.toString() === uri.toString()) {
          reader.jump = this.pendingJump.message;
          this.pendingJump = undefined;
        }
        if (reader.jump) void webview.postMessage(reader.jump);
      }
      if (message.type === "jumpReceived" && reader.jump?.id === message.id) reader.jump = undefined;
      if (message.type === "ask" && isAnchor(message.anchor) && Number.isSafeInteger(message.anchor.page) && message.anchor.page >= 1) {
        const question = await vscode.window.showInputBox({ prompt: "Ask about the selected PDF text", ignoreFocusOut: true });
        if (!question?.trim()) return;
        const record = {
          id: randomUUID(),
          question: question.trim(),
          anchor: { ...message.anchor, relativePath: document.relativePath, hash: document.hash }
        };
        await this.create(record);
        await this.openChat(record.id, true);
      }
      if (message.type === "open" && this.record(message.id)?.anchor.hash === document.hash) {
        await this.openChat(message.id);
      }
    });
    panel.onDidDispose(() => {
      listener.dispose();
      this.readers.delete(reader);
    });
    webview.html = this.html(webview, "pdf", "Drawbridge PDF", `
      <div class="toolbar">
        <button id="previous" type="button">Previous</button>
        <label>Page <input id="page-number" type="number" min="1" value="1"></label>
        <span id="page-count"></span>
        <button id="next" type="button">Next</button>
        <label>Zoom <select id="zoom">
          <option value="0.75">75%</option><option value="1" selected>100%</option>
          <option value="1.25">125%</option><option value="1.5">150%</option><option value="2">200%</option>
        </select></label>
        <button id="ask" type="button" disabled>Ask about selection</button>
      </div>
      <p id="status" role="status">Loading PDF…</p>
      <main id="page"><div id="surface"><canvas></canvas><div class="textLayer"></div><div id="highlights"></div></div></main>
    `, {
      roots: [resources],
      extraStyles: [url("web", "pdf_viewer.css")],
      bodyAttributes: `data-worker="${url("build", "pdf.worker.mjs")}" data-cmaps="${url("cmaps")}/" data-fonts="${url("standard_fonts")}/" data-wasm="${url("wasm")}/" data-icc="${url("iccs")}/"`
    });
  }

  sendRecords(reader) {
    void reader.panel.webview.postMessage({
      type: "records",
      records: this.store.records.filter(record => record.anchor.hash === reader.document.hash && record.anchor.page)
    });
  }

  async create(record) {
    const attempt = beginAttempt(record);
    await this.store.change(records => { records.push(record); });
    this.schedule(record, attempt);
    this.publish();
  }

  schedule(record, attempt) {
    const timer = setTimeout(() => {
      this.jobs.delete(record.id);
      const answer = "This is a simulated answer. The prototype preserved the source excerpt and kept the reader available while the answer ran. Select any sentence here to start a branch.";
      this.store.change(records => {
        const current = records.find(item => item.id === record.id);
        return settleAttempt(current, attempt, "complete", answer);
      }).then(completed => {
        this.publish();
        if (completed) void vscode.window.showInformationMessage("Drawbridge answer ready");
      }).catch(error => void vscode.window.showErrorMessage("Drawbridge: " + error.message));
    }, answerDelay);
    this.jobs.set(record.id, timer);
  }

  stopTimers() {
    for (const timer of this.jobs.values()) clearTimeout(timer);
    this.jobs.clear();
  }

  async cancel() {
    this.stopTimers();
    await this.store.change(records => {
      for (const record of records) settleAttempt(record, record.attempt, "interrupted");
    });
    this.publish();
  }

  publish() {
    this.changed.fire();
    this.sendChat();
    for (const reader of this.readers) this.sendRecords(reader);
  }

  async openChat(id, preserveFocus = false) {
    if (!this.record(id)) {
      const choices = this.store.records.map(record => ({ label: record.question, id: record.id }));
      id = (await vscode.window.showQuickPick(choices, { placeHolder: "Open a conversation" }))?.id;
    }
    if (!id) return;
    this.currentId = id;
    if (!this.chat) {
      this.attachChat(vscode.window.createWebviewPanel(
        chatType, "Drawbridge Chat", { viewColumn: vscode.ViewColumn.Beside, preserveFocus }
      ));
    } else {
      this.chat.reveal(this.chat.viewColumn, preserveFocus);
    }
    this.sendChat();
  }

  attachChat(panel) {
    this.chat = panel;
    const listener = this.handle(panel.webview, async message => {
      if (message.type === "ready") {
        this.sendChat();
        return;
      }
      const record = this.record(message.id);
      if (!record) return;
      if (message.type === "jump") await this.jump(record);
      if (message.type === "open") await this.openChat(record.id);
      if (message.type === "retry") {
        const attempt = await this.store.change(records => beginAttempt(records.find(item => item.id === record.id)));
        if (attempt) this.schedule(record, attempt);
        this.publish();
      }
      if (message.type === "branch" && record.status === "complete" && isAnchor(message.anchor)
          && record.answer.slice(message.anchor.start, message.anchor.end) === message.anchor.quote
          && typeof message.question === "string" && message.question.trim()) {
        await this.create({
          id: randomUUID(),
          parentId: record.id,
          anchor: message.anchor,
          question: message.question.trim()
        });
      }
    });
    panel.onDidDispose(() => {
      listener.dispose();
      if (this.chat === panel) this.chat = undefined;
    });
    panel.webview.html = this.html(panel.webview, "chat", "Drawbridge Chat", `
      <main class="chat">
        <h1 id="question">Conversation</h1>
        <blockquote id="excerpt"></blockquote>
        <button id="jump" type="button" hidden>Jump to source</button>
        <p id="progress" role="status"></p>
        <button id="retry" type="button" hidden>Retry</button>
        <div id="answer"></div>
        <form id="branch" hidden>
          <label for="follow-up">Question about the selected answer text</label>
          <input id="follow-up" required>
          <button type="submit">Start branch</button>
        </form>
        <ul id="children" aria-label="Branches"></ul>
      </main>`);
  }

  sendChat() {
    const record = this.record(this.currentId);
    if (!this.chat || !record) return;
    const children = this.store.records.filter(item => item.parentId === record.id);
    void this.chat.webview.postMessage({
      type: "record",
      record,
      children,
      focusAnswer: this.answerFocus?.id === record.id ? this.answerFocus.anchor : undefined
    }).then(delivered => {
      if (delivered && this.answerFocus?.id === record.id) this.answerFocus = undefined;
    });
  }

  async jump(record) {
    if (record.parentId) {
      this.answerFocus = { id: record.parentId, anchor: record.anchor };
      return this.openChat(record.parentId);
    }
    const uri = vscode.Uri.joinPath(this.root, record.anchor.relativePath);
    const document = await this.identity(uri).catch(() => undefined);
    if (document?.hash !== record.anchor.hash) {
      void vscode.window.showWarningMessage("The original PDF is unavailable at its saved path.");
      return;
    }
    const message = { type: "jump", id: record.id, page: record.anchor.page };
    const readers = [...this.readers].filter(item => item.uri.toString() === uri.toString());
    const existing = readers.find(item => item.panel.active) ?? readers[0];
    if (existing) {
      existing.jump = message;
      existing.panel.reveal(existing.panel.viewColumn);
      await existing.panel.webview.postMessage(message);
      return;
    }
    this.pendingJump = { uri, message };
    await vscode.commands.executeCommand("vscode.openWith", uri, pdfType);
  }

  html(webview, script, title, main, { roots = [], extraStyles = [], bodyAttributes = "" } = {}) {
    const media = vscode.Uri.joinPath(this.context.extensionUri, "media");
    webview.options = { enableScripts: true, localResourceRoots: [media, ...roots] };
    const uri = name => webview.asWebviewUri(vscode.Uri.joinPath(media, name));
    const styles = [...extraStyles, uri(script + ".css")].map(href => `<link rel="stylesheet" href="${href}">`).join("");
    const policy = [
      "default-src 'none'",
      "script-src " + webview.cspSource + " 'wasm-unsafe-eval'",
      "style-src " + webview.cspSource + " 'unsafe-inline'",
      "font-src " + webview.cspSource + " blob: data:",
      "img-src " + webview.cspSource + " blob: data:",
      "connect-src " + webview.cspSource,
      "worker-src blob:"
    ].join("; ");
    return `<!doctype html>
      <html lang="en"><head><meta charset="utf-8">
      <meta name="viewport" content="width=device-width,initial-scale=1">
      <meta http-equiv="Content-Security-Policy" content="${policy}">
      <title>${title}</title>${styles}</head>
      <body ${bodyAttributes}>${main}<script type="module" src="${uri(script + ".mjs")}"></script></body></html>`;
  }
}

function isAnchor(anchor) {
  return anchor && Number.isSafeInteger(anchor.start) && Number.isSafeInteger(anchor.end)
    && anchor.start >= 0 && anchor.end > anchor.start && typeof anchor.quote === "string"
    && anchor.quote.length === anchor.end - anchor.start && anchor.quote.length <= 20_000
    && Boolean(anchor.quote.trim());
}

module.exports = { activate, deactivate };
