const { dialog, ipcMain, safeStorage } = require("electron");
const fs = require("node:fs");
const path = require("node:path");
const net = require("node:net");
const { createHash, randomUUID } = require("node:crypto");
const { ForestStore, ForestJobs, MockProvider, DiscoveryService, modelSettings, webUrl } = require("../../host-dist/forest-services.cjs");

function registerForestHandlers(profile, getWindow, trusted) {
  const recentFile = path.join(profile, "recent-forest.json");
  const model = modelSettings(profile, new MockProvider(), safeStorage);
  let active;
  let opening = false;
  const handle = (name, action) => ipcMain.handle("forest:" + name, (event, ...args) => {
    if (!trusted(event)) throw new Error("Unknown workspace caller");
    return action(...args);
  });
  const bound = (name, action) => handle(name, (sessionId, ...args) => {
    if (!active || active.sessionId !== sessionId) throw new Error("Forest is no longer active");
    return action(active, ...args);
  });
  const writeProfile = (file, data) => {
    fs.writeFileSync(file + ".tmp", JSON.stringify(data), "utf8");
    fs.renameSync(file + ".tmp", file);
  };
  const describe = async (current) => ({
    ...await current.store.explorerSnapshot(), sessionId: current.sessionId,
    name: path.basename(current.root) || current.root, directory: current.root,
  });
  const stores = new Map();
  async function activate(folder) {
    const root = await fs.promises.realpath(folder);
    const layoutKey = createHash("sha256").update(root).digest("hex");
    let services = stores.get(root);
    if (!services) {
      const lock = net.createServer(socket => socket.destroy());
      const lockKey = createHash("sha256").update(root.toLowerCase()).digest("hex");
      await new Promise((resolve, reject) => {
        lock.once("error", error => reject(error.code === "EADDRINUSE" || error.code === "EACCES"
          ? new Error("This forest is already open in another Drawbridge process.") : error));
        lock.listen("\\\\.\\pipe\\drawbridge-forest-" + lockKey, resolve);
      });
      try {
        const store = await ForestStore.open(root);
        services = { store, jobs: new ForestJobs(store, model.provider), discovery: new DiscoveryService(store), proposals: new Map(), lock };
        await services.jobs.recoverInterrupted();
        stores.set(root, services);
      } catch (error) { lock.close(); throw error; }
    }
    const next = { ...services, root, sessionId: randomUUID(), layout: path.join(profile, layoutKey + ".layout.json") };
    const result = await describe(next);
    writeProfile(recentFile, root);
    if (active) for (const controller of active.proposals.values()) controller.abort();
    active = next;
    for (const [folder, entry] of stores) {
      if (folder !== root && !entry.jobs.activeCount && !entry.proposals.size) {
        entry.lock.close(); stores.delete(folder);
      }
    }
    return result;
  }
  handle("choose", async () => {
    if (opening) return null;
    opening = true;
    try {
      const choice = await dialog.showOpenDialog(getWindow(), { title: "Open forest", properties: ["openDirectory"] });
      return choice.canceled || !choice.filePaths.length ? null : await activate(choice.filePaths[0]);
    } finally { opening = false; }
  });
  async function lastFolder() {
    try {
      const folder = JSON.parse(await fs.promises.readFile(recentFile, "utf8"));
      return typeof folder === "string" && path.isAbsolute(folder) ? folder : null;
    }
    catch (error) { if (error.code === "ENOENT") return null; throw error; }
  }
  handle("recent", async () => {
    const folder = await lastFolder();
    return folder ? path.basename(folder) || folder : null;
  });
  handle("restore", async () => {
    if (active) return describe(active);
    const root = await lastFolder();
    return root ? activate(root) : null;
  });
  handle("example", async () => {
    if (opening) return null;
    opening = true;
    try {
      const root = path.join(profile, "Example forest");
      await fs.promises.mkdir(root, { recursive: true });
      const seed = path.resolve(__dirname, "../../host-dist/example-forest");
      for (const filename of await fs.promises.readdir(seed)) {
        try {
          await fs.promises.copyFile(path.join(seed, filename), path.join(root, filename), fs.constants.COPYFILE_EXCL);
        } catch (error) { if (error.code !== "EEXIST") throw error; }
      }
      const result = await activate(root);
      const guide = result.forest.resources.find(resource => resource.relativePath === "Returning to a source.pdf");
      if (guide && result.availableResourceIds.includes(guide.resourceId)) {
        result.availableResourceIds = [guide.resourceId, ...result.availableResourceIds.filter(id => id !== guide.resourceId)];
      }
      return result;
    } finally { opening = false; }
  });
  bound("refresh", describe);
  handle("get-model", model.status);
  handle("set-model", model.configure);
  bound("complete", (_current, prefix) => model.complete(prefix));
  bound("resource", (current, id) => current.store.readResource(id));
  bound("chat", (current, id) => current.store.readChat(id));
  bound("search", (current, ...args) => current.discovery.search(...args));
  bound("move-entry", (current, ...args) => current.store.moveEntry(...args));
  bound("rename-file", (current, ...args) => current.store.renameFile(...args));
  bound("plan-entry-deletion", (current, ...args) => current.store.planEntryDeletion(...args));
  bound("delete-entry", (current, ...args) => current.store.deleteEntry(...args));
  bound("move-chat", (current, ...args) => current.store.moveChat(...args));
  bound("create-entry", (current, ...args) => current.store.createExplorerItem(...args));
  bound("organize", (current, ...args) => current.discovery.organizeTree(...args));
  bound("links", current => current.discovery.cheatsheetLinks());
  bound("prepare-library", current => current.discovery.prepareLibrary());
  bound("write-markdown", (current, id, revision, text) => current.store.writeMarkdown(id, revision, text));
  bound("recover-markdown", async (current, id, text) => {
    const { forest } = await current.store.snapshot();
    const file = forest.resources.find(item => item.kind === "markdown" && item.resourceId === id);
    if (!file) throw new Error("Unknown Markdown source");
    const stem = file.relativePath.replace(/\.(?:md|markdown)$/i, "");
    return current.store.createMarkdown(stem + ".recovered-" + randomUUID() + ".md", text);
  });
  bound("propose", async (current, id, revision, quote, instruction, requestId) => {
    if (typeof requestId !== "string" || !/^[a-f0-9-]{36}$/.test(requestId) || current.proposals.has(requestId)) throw new Error("Invalid edit request");
    const controller = new AbortController();
    current.proposals.set(requestId, controller);
    try {
      const { resource, content } = await current.store.readResource(id);
      controller.signal.throwIfAborted();
      if (typeof content !== "string" || resource.revision !== revision) throw new Error("File changed. Reopen the current version before requesting edits.");
      const reply = await model.provider.propose({
        document: { revision, text: content }, selection: { quote }, messages: [{ role: "user", text: instruction }],
      }, controller.signal);
      controller.signal.throwIfAborted();
      if (reply.status !== "completed") throw new Error("Edit request failed.");
      return reply.answer;
    } finally { current.proposals.delete(requestId); }
  });
  bound("cancel-proposal", (current, requestId) => current.proposals.get(requestId)?.abort());
  bound("ask", (current, id, question, chatId, scope) => current.jobs.ask(id, question, chatId, scope));
  bound("research-settings", (current, tree, patch, revoke) => {
    if (!patch || typeof patch !== "object" || (tree !== null || Object.keys(patch).some(key => key !== "pageWindow"))) throw new Error("Invalid research settings");
    return current.store.updateResearchSettings(tree, patch, revoke === true);
  });
  bound("open-evidence", async (current, chat, attempt, id) => {
    const record = await current.store.readChat(chat);
    const turn = record.turns.find(turn => turn.attempt.id === attempt);
    const source = turn?.attempt.evidence?.sources?.find(source => source.id === id && source.kind === "web");
    if (!source || !webUrl(source.url)) throw new Error("Original source unavailable");
    await require("electron").shell.openExternal(source.url);
  });
  bound("cancel", (current, id) => current.jobs.cancel(id));
  bound("retry", (current, ...args) => current.jobs.retry(...args));
  bound("save-region", (current, id, bytes) => {
    if (!(bytes instanceof Uint8Array) || bytes.byteLength > 32 * 1024 * 1024) throw new Error("Invalid image");
    return current.store.saveScreenshot(id, bytes);
  });
  bound("save-note", (current, anchor, title, body) =>
    current.store.saveNote({ version: 1, id: randomUUID(), anchor, title, body }));
  bound("update-chat", (current, ...args) => current.store.updateChatDetails(...args));
  bound("update-note", (current, ...args) => current.store.updateNote(...args));
  bound("highlight", (current, anchor) => current.store.addHighlight(anchor));
  bound("plan-deletion", (current, anchor) => current.store.planDeletion(anchor));
  bound("confirm-deletion", (current, ...args) => current.store.confirmDeletion(...args));
  bound("load-layout", (current) => {
    try {
      if (fs.statSync(current.layout).size > 128 * 1024) throw new Error("Invalid layout size");
      return JSON.parse(fs.readFileSync(current.layout, "utf8"));
    } catch (error) { if (error.code === "ENOENT") return null; throw error; }
  });
  bound("save-layout", (current, layout) => {
    if (!layout || typeof layout !== "object" || Buffer.byteLength(JSON.stringify(layout)) > 128 * 1024)
      throw new Error("Invalid workspace layout");
    writeProfile(current.layout, layout);
  });
  return {
    hasActiveJobs: () => Array.from(stores.values()).some(entry => entry.jobs.activeCount || entry.proposals.size),
    cancelAll: () => Promise.all(Array.from(stores.values(), entry => {
      for (const controller of entry.proposals.values()) controller.abort();
      return entry.jobs.cancelAll();
    })),
  };
}
module.exports = { registerForestHandlers };
