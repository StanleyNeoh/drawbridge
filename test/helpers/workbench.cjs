// Run the production extension entry point against a small VS Code bridge. Each
// webview gets its own real browser page, message channel and saved view state.
const fs = require("node:fs/promises");
const http = require("node:http");
const path = require("node:path");
const Module = require("node:module");

const extensionDir = path.resolve(__dirname, "../..");
const uri = fsPath => ({ scheme: "file", fsPath, toString: () => fsPath });
const disposable = () => ({ dispose() {} });

async function createWorkbench(browser, projectPath, { showInputBox } = {}) {
  const panels = [];
  const commands = new Map();
  const notices = [];
  const errors = [];
  const secrets = new Map();
  const promptResponses = [];
  let clipboard = "", provider, tree, searchTree;
  const server = http.createServer(async (req, res) => {
    try {
      const name = decodeURIComponent(new URL(req.url, "http://localhost").pathname);
      if (/^\/view\/\d+$/.test(name)) {
        res.setHeader("Content-Type", "text/html");
        return res.end(panels[Number(name.split("/").at(-1))].webview.html);
      }
      if (!/^\/(media|node_modules\/pdfjs-dist)\//.test(name) || name.includes("..") || name.includes("\\")) throw new Error();
      const data = await fs.readFile(path.join(extensionDir, name));
      res.setHeader("Content-Type", name.endsWith(".mjs") ? "text/javascript" : name.endsWith(".css") ? "text/css" : "application/octet-stream");
      res.end(data);
    } catch { res.writeHead(404).end(); }
  });
  await new Promise((resolve, reject) => { server.once("error", reject); server.listen(0, "127.0.0.1", resolve); });
  const origin = "http://127.0.0.1:" + server.address().port;

  function newPanel(type) {
    const disposals = [];
    const panel = {
      type, number: panels.length, visible: true, viewColumn: type === "pdf" ? 1 : 2,
      reveal() { this.visible = true; },
      onDidDispose(fn) { disposals.push(fn); return disposable(); },
      async dispose() { this.visible = false; disposals.forEach(fn => fn()); await this.page?.close(); }
    };
    panel.webview = {
      cspSource: origin,
      asWebviewUri: file => origin + "/" + path.relative(extensionDir, file.fsPath).split(path.sep).map(encodeURIComponent).join("/"),
      onDidReceiveMessage(fn) { panel.receive = fn; return disposable(); },
      async postMessage(message) {
        if (!panel.page || panel.page.isClosed()) return false;
        const payload = message.bytes ? { ...message, bytes: Buffer.from(message.bytes).toString("base64") } : message;
        return panel.page.evaluate(data => {
          if (data.bytes) data.bytes = Uint8Array.from(atob(data.bytes), c => c.charCodeAt(0)).buffer;
          return dispatchEvent(new MessageEvent("message", { data }));
        }, payload);
      }
    };
    panels.push(panel);
    return panel;
  }

  const api = {
    env: { clipboard: { async writeText(value) { clipboard = value; } } }, ViewColumn: { One: 1, Beside: -2 }, Uri: { joinPath: (base, ...parts) => uri(path.join(base.fsPath, ...parts)) },
    workspace: {
      workspaceFolders: [{ uri: uri(projectPath) }], onDidChangeWorkspaceFolders: disposable,
      getConfiguration: () => ({ get: () => 1500 })
    },
    commands: {
      registerCommand(id, fn) { commands.set(id, fn); return disposable(); },
      async executeCommand(id, file, editor) {
        if (id === "drawbridge.searchResults.focus") return;
        if (id !== "vscode.openWith" || editor !== "drawbridge.reader") throw new Error("Unexpected workbench command " + id);
        await openPdf(file.fsPath);
      }
    },
    window: {
      showInputBox: options => promptResponses.length ? promptResponses.shift() : showInputBox(options),
      showQuickPick: async items => {
        const response = promptResponses.shift();
        return typeof response === "function" ? response(items) : response;
      },
      showWarningMessage: async () => promptResponses.shift(),
      registerWebviewViewProvider: disposable,
      createTreeView(id, config) {
        if (id === "drawbridge.conversations") tree = config.treeDataProvider;
        if (id === "drawbridge.searchResults") searchTree = config.treeDataProvider;
        return disposable();
      },
      registerCustomEditorProvider(_id, value) { provider = value; return disposable(); },
      registerWebviewPanelSerializer: disposable,
      createWebviewPanel: () => newPanel("chat"),
      async showInformationMessage(message) { notices.push(message); },
      showErrorMessage(message) { errors.push(message); }
    },
    EventEmitter: class { event() {} fire() {} dispose() {} },
    TreeItem: class { constructor(label) { this.label = label; } }, TreeItemCollapsibleState: { None: 0 }
  };
  const load = Module._load;
  let extension;
  try {
    Module._load = function(name, ...args) { return name === "vscode" ? api : load.call(this, name, ...args); };
    extension = require("../../src/extension.cjs");
  } finally { Module._load = load; }
  const activate = () => extension.activate({
    extensionUri: uri(extensionDir), subscriptions: [],
    secrets: {
      get: async name => secrets.get(name),
      store: async (name, value) => { secrets.set(name, value); },
      delete: async name => { secrets.delete(name); }
    }
  });
  activate();

  async function mount(panel) {
    const page = panel.page = await browser.newPage();
    page.setDefaultTimeout(12000);
    page.on("pageerror", error => errors.push(error.message));
    await page.exposeFunction("sendToHost", message => panel.receive(message));
    await page.evaluateOnNewDocument(() => {
      window.acquireVsCodeApi = () => ({
        postMessage: data => { void window.sendToHost(data); },
        setState: state => sessionStorage.setItem("view", JSON.stringify(state)),
        getState: () => JSON.parse(sessionStorage.getItem("view"))
      });
    });
    await page.goto(origin + "/view/" + panel.number);
    return page;
  }
  async function openPdf(file) {
    const doc = await provider.openCustomDocument(uri(file));
    const panel = newPanel("pdf");
    await provider.resolveCustomEditor(doc, panel);
    return mount(panel);
  }
  return {
    panels, notices, errors, mount, commands, openPdf,
    async restart() {
      for (const panel of panels) if (panel.page && !panel.page.isClosed()) await panel.dispose();
      await extension.deactivate();
      activate();
    },
    async history(parent) { return tree.getChildren(parent); },
    async searchResults() { return searchTree.getChildren(); },
    respond(...values) { promptResponses.push(...values); },
    clipboard() { return clipboard; },
    async close() {
      await extension.deactivate();
      await browser.close();
      server.closeAllConnections();
      await new Promise(resolve => server.close(resolve));
    }
  };
}

module.exports = { createWorkbench };
