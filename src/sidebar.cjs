const vscode = require("vscode");
const { randomUUID } = require("node:crypto");

// A sidebar has one reusable webview. Dispose the old conversation's listeners
// before binding another one; editor tabs keep their own panel and listeners.
class ChatSidebar {
  constructor(host) { this.host = host; }

  resolveWebviewView(view, context) {
    this.view = view;
    view.onDidDispose(() => {
      if (this.view !== view) return;
      this.release();
      this.view = undefined;
    });
    const state = this.pending ?? context.state ?? {};
    this.bind(typeof state.id === "string" ? state.id : randomUUID(), state.source, state.reader, state.parent);
    this.viewReady?.();
  }

  async revealView() {
    if (this.view) return;
    if (!this.opening) {
      // The focus command can return before VS Code calls resolveWebviewView.
      let timer;
      const ready = new Promise((resolve, reject) => {
        this.viewReady = resolve;
        timer = setTimeout(() => reject(new Error("Open Drawbridge Chat in the Secondary Side Bar.")), 20000);
      });
      this.opening = Promise.all([ready, vscode.commands.executeCommand("drawbridge.sidebarChat.focus")])
        .finally(() => { clearTimeout(timer); this.opening = this.viewReady = undefined; });
    }
    await this.opening;
  }

  release() {
    this.binding?.fire();
    this.binding?.dispose();
    this.binding = this.entry = undefined;
  }

  bind(id, source, reader, parent) {
    if (this.entry?.id === id) return this.entry;
    this.release();
    this.binding = new vscode.EventEmitter();
    const view = this.view;
    const panel = {
      sidebar: true, webview: view.webview, onDidDispose: this.binding.event,
      get visible() { return view.visible; },
      set title(value) { view.title = value; },
      reveal() { view.show(false); }
    };
    this.entry = this.host.attachChat(panel, id, source, reader, parent);
    return this.entry;
  }

  async open(id, source, reader, parent) {
    const pending = this.pending = { id, source, reader, parent };
    try {
      await this.revealView();
      const entry = this.bind(id, source, reader, parent);
      this.view.show(false);
      return entry;
    } finally {
      if (this.pending === pending) this.pending = undefined;
    }
  }
}

module.exports = { ChatSidebar };
