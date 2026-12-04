const { dialog, ipcMain, safeStorage } = require("electron");
const fs = require("node:fs");
const path = require("node:path");
const net = require("node:net");
const { createHash, randomUUID } = require("node:crypto");
const { ForestStore, ForestJobs, MockProvider, DiscoveryService, modelSettings, ModelCallHistory, WebResearch, webUrl,
  pdfPageCount, enabledTools, proposeMarkdownEdits, markdownSelection, prepareMarkdownTask } = require("../../host-dist/forest-services.cjs");

function registerForestHandlers(profile, getWindow, trusted) {
  const recentFile = path.join(profile, "recent-forest.json");
  const history = new ModelCallHistory(() => {
    const window = getWindow();
    if (window && !window.isDestroyed() && !window.webContents.isDestroyed()) window.webContents.send("model-calls:changed");
  }, profile);
  const model = modelSettings(profile, new MockProvider(), safeStorage, undefined, history);
  let active;
  let opening = false;
  const mediaJobs = new Map();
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
        const recognizeImage = async (bytes, name, signal) => {
          const account = model.filesAccount();
          if (!account.hasKey) throw new Error("Add a DeepSeek API key in Settings.");
          const result = await model.media(account.revision, { kind: "ocr" }, signal, { bytes, name }, root);
          return result.text;
        };
        services = { store, jobs: new ForestJobs(store, model.provider, recognizeImage, root), discovery: new DiscoveryService(store),
          webResearch: new WebResearch(root, model.webResearch(root), () => model.filesAccount().revision), proposals: new Map(), lock };
        await services.jobs.recoverInterrupted();
        await history.recover(root, async () => (await store.snapshot()).chats).catch(() => console.warn("Could not recover Provider traffic"));
        stores.set(root, services);
      } catch (error) { lock.close(); throw error; }
    }
    const next = { ...services, root, sessionId: randomUUID(), layout: path.join(profile, layoutKey + ".layout.json") };
    const result = await describe(next);
    writeProfile(recentFile, root);
    if (active) {
      for (const controller of active.proposals.values()) controller.abort();
      active.webResearch.cancelAll();
    }
    if (active) {
      for (const [key, request] of mediaJobs) if (key.startsWith(active.sessionId + ":")) request.abort();
    }
    active = next;
    for (const [folder, entry] of stores) {
      if (folder !== root && !entry.jobs.activeCount && !entry.proposals.size && !entry.webResearch.activeCount) {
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
  function trafficRoot(sessionId) {
    if (sessionId === undefined) return;
    if (!active || active.sessionId !== sessionId) throw new Error("Forest is no longer active");
    return active.root;
  }
  handle("model-calls", async sessionId => {
    const root = trafficRoot(sessionId);
    const [app, forest] = await Promise.all([history.list(), root ? history.list(root) : []]);
    return [...forest, ...app].sort((a, b) => b.startedAt - a.startedAt);
  });
  handle("model-call", (id, sessionId, scope) => {
    if (typeof id !== "string") return;
    if (scope === "app") return history.read(id);
    const root = trafficRoot(sessionId);
    if (scope === "forest" && root) return history.read(id, root);
  });
  handle("clear-model-calls", (scope, sessionId) => {
    if (scope === "app") return history.clear();
    const root = trafficRoot(sessionId);
    if (scope !== "forest" || !root) throw new Error("Choose the Forest history to clear");
    return history.clear(root);
  });
  function updateModel(change) {
    return (...args) => {
      const { revision } = model.filesAccount();
      const result = change(...args);
      if (revision !== model.filesAccount().revision) {
        const contents = getWindow()?.webContents;
        if (contents && !contents.isDestroyed()) contents.send("model-files:account-changed");
      }
      return result;
    };
  }
  handle("set-model", updateModel(model.configure));
  handle("clear-model-key", updateModel(model.clearKey));
  handle("model-files-account", model.filesAccount);
  handle("deepseek-account-details", sessionId => model.accountDetails(trafficRoot(sessionId)));
  const mediaKey = (forest, id) => {
    if (typeof id !== "string" || !/^[0-9a-f-]{36}$/i.test(id)) throw new Error("Invalid media request");
    return forest.sessionId + ":" + id;
  };
  bound("deepseek-media", async (current, id, request) => {
    const key = mediaKey(current, id);
    if (!request || !["ocr", "transcribe", "speak"].includes(request.kind) || mediaJobs.has(key)) throw new Error("Invalid media request");
    if (request.kind === "speak" && (typeof request.text !== "string" ||
        !["stella", "tide"].includes(request.voice) || !["http", "stream"].includes(request.mode))) throw new Error("Invalid speech request");
    const account = model.filesAccount();
    if (!account.hasKey) throw new Error("Add a DeepSeek API key in Settings.");
    const controller = new AbortController();
    mediaJobs.set(key, controller);
    try {
      let source;
      if (request.kind === "ocr" && request.screenshotId !== undefined) {
        source = { bytes: await current.store.readScreenshot(request.screenshotId), name: "selected-region.png" };
      } else if (request.kind !== "speak") {
        const filters = request.kind === "ocr"
          ? [{ name: "Documents and images", extensions: ["pdf", "doc", "docx", "ppt", "pptx", "png", "jpg", "jpeg", "webp", "gif", "bmp", "tiff"] }]
          : [{ name: "Audio", extensions: ["wav", "ogg", "opus"] }];
        const choice = await dialog.showOpenDialog(getWindow(), {
          title: request.kind === "ocr" ? "Recognize text with DeepSeek" : "Transcribe audio with DeepSeek",
          properties: ["openFile"], filters,
        });
        if (choice.canceled || !choice.filePaths.length) return null;
        source = { path: choice.filePaths[0] };
      }
      if (active !== current) throw new Error("Forest is no longer active");
      controller.signal.throwIfAborted();
      return await model.media(account.revision, request, controller.signal, source, current.root);
    } finally { mediaJobs.delete(key); }
  });
  bound("cancel-deepseek-media", (current, id) => mediaJobs.get(mediaKey(current, id))?.abort());
  bound("save-media-markdown", (current, path, text) => current.store.createMarkdown(path, text));
  handle("model-files", (revision, query, sessionId) => model.files.list(revision, query, trafficRoot(sessionId)));
  bound("conversation-model-files", (current, revision, query) => model.files.listForAttachment(revision, query, current.root));
  handle("model-file", (revision, id, sessionId) => model.files.read(revision, id, trafficRoot(sessionId)));
  handle("delete-model-file", (revision, id, sessionId) => model.files.remove(revision, id, trafficRoot(sessionId)));
  handle("upload-model-file", (revision, options, sessionId) => {
    const root = trafficRoot(sessionId);
    return model.files.upload(revision, options, async () => {
      const choice = await dialog.showOpenDialog(getWindow(), {
        title: "Upload a file to DeepSeek", buttonLabel: "Upload", properties: ["openFile"],
      });
      return choice.canceled ? undefined : choice.filePaths[0];
    }, root);
  });
  bound("complete", (current, prefix, suffix) => model.complete(prefix, suffix, current.root));
  bound("resource", (current, id) => current.store.readResource(id));
  bound("resolve-node-path", (current, path) => current.store.resolveNodePath(path));
  bound("resolve-markdown-redirect", (current, path) => current.store.resolveMarkdownRedirect(path));
  bound("preview-markdown-anchor", (current, anchor) => current.store.previewMarkdownAnchor(anchor));
  bound("image", (current, id) => current.store.readImage(id));
  bound("chat", (current, id) => current.store.readChat(id));
  bound("search", (current, ...args) => current.discovery.search(...args));
  bound("run-web-research", (current, ...args) => current.webResearch.run(...args));
  bound("cancel-web-research", (current, id) => current.webResearch.cancel(id));
  bound("web-research-history", current => current.webResearch.list());
  bound("web-research-record", (current, id) => current.webResearch.read(id));
  bound("open-web-research-source", async (current, id, url) => {
    const source = await current.webResearch.source(id, url);
    if (current.sessionId !== active?.sessionId) throw new Error("Forest is no longer active");
    await require("electron").shell.openExternal(source);
  });
  bound("move-entry", (current, ...args) => current.store.moveEntry(...args));
  bound("rename-file", (current, ...args) => current.store.renameFile(...args));
  bound("plan-entry-deletion", (current, ...args) => current.store.planEntryDeletion(...args));
  bound("delete-entry", (current, ...args) => current.store.deleteEntry(...args));
  bound("move-chat", (current, ...args) => current.store.moveChat(...args));
  bound("preview-parent-change", (current, ...args) => current.store.previewParentChange(...args));
  bound("confirm-parent-change", (current, ...args) => current.store.confirmParentChange(...args));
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
  bound("propose", async (current, id, revision, selection, instruction, requestId) => {
    if (typeof requestId !== "string" || !/^[a-f0-9-]{36}$/.test(requestId) || current.proposals.has(requestId)) throw new Error("Invalid edit request");
    if (typeof instruction !== "string" || !instruction.trim()) throw new Error("Enter a Markdown edit request.");
    const controller = new AbortController();
    current.proposals.set(requestId, controller);
    try {
      const { settings } = await current.store.readManifest();
      if (!enabledTools("markdown", settings.toolPreferences).includes(proposeMarkdownEdits.name))
        throw new Error("Enable Markdown edit proposals in Settings to request edits.");
      const { resource, content } = await current.store.readResource(id);
      controller.signal.throwIfAborted();
      if (typeof content !== "string" || resource.revision !== revision) throw new Error("File changed. Reopen the current version before requesting edits.");
      const reply = await model.propose({
        document: { revision, text: content, relativePath: resource.relativePath },
        selection: markdownSelection(content, selection), messages: [{ role: "user", text: instruction }],
      }, controller.signal, current.root);
      controller.signal.throwIfAborted();
      if (reply.status !== "completed") throw new Error("Edit request failed.");
      return await prepareMarkdownTask(current.store, resource, reply.answer, controller.signal);
    } finally { current.proposals.delete(requestId); }
  });
  bound("review-markdown-edit", (current, ...args) => current.store.reviewMarkdownEdit(...args));
  bound("cancel-proposal", (current, requestId) => current.proposals.get(requestId)?.abort());
  bound("ask", async (current, id, question, chatId, scope, modelFileId, markdownApproval) => {
    const file = modelFileId === undefined ? undefined : await model.attachment(modelFileId, current.root);
    return current.jobs.ask(id, question, chatId, scope, file, markdownApproval);
  });
  bound("research-settings", async (current, tree, patch, revoke) => {
    if (!patch || typeof patch !== "object" || Array.isArray(patch)) throw new Error("Invalid research settings");
    if (tree === null) {
      if (Object.keys(patch).some(key => !["pageWindow", "conversationContextMode", "toolPreferences"].includes(key))) throw new Error("Invalid forest research settings");
    } else {
      const scope = patch.sourceContext;
      if (Object.keys(patch).length !== 1 || !Object.hasOwn(patch, "sourceContext") ||
          (scope !== undefined && (scope?.kind !== "chat" || !["selected-message", "full-history"].includes(scope.mode))))
        throw new Error("Invalid conversation source context");
      const { root } = await current.store.readTree(tree);
      if (root.kind !== "chat") throw new Error("Choose a conversation.");
      await current.store.updateConversationSourceContext(root.chatId, scope?.mode ?? null);
      if (revoke === true) await current.store.updateResearchSettings(tree, {}, true);
      return;
    }
    return current.store.updateResearchSettings(tree, patch, revoke === true);
  });
  bound("conversation-source-context", (current, id, mode) => current.store.updateConversationSourceContext(id, mode));
  async function pdfSource(current, id) {
    const { resource, content } = await current.store.readResource(id);
    if (resource.kind !== "pdf" || typeof content === "string") throw new Error("Choose a PDF document.");
    return { count: await pdfPageCount(content), revision: resource.revision };
  }
  bound("pdf-page-count", async (current, id) => (await pdfSource(current, id)).count);
  bound("pdf-source-context", async (current, id, context) => {
    if (context === null) return current.store.updatePdfSourceContext(id, null);
    const { resource } = await current.store.readResource(id);
    return current.store.updatePdfSourceContext(id, context, resource.revision);
  });
  bound("open-evidence", async (current, chat, attempt, id, kind) => {
    const record = await current.store.readChat(chat);
    const turn = record.turns.find(turn => turn.attempt.id === attempt);
    const evidence = turn?.attempt.evidence;
    const url = kind === "image-result"
      ? evidence?.webActivity?.flatMap(item => item.kind === "search" && item.imageSearch ? item.hits : [])
        .find(hit => hit.imageUrl === id)?.imageUrl
      : evidence?.sources?.find(source => source.id === id && source.kind === "web")?.url;
    if (!webUrl(url)) throw new Error("Original source unavailable");
    await require("electron").shell.openExternal(url);
  });
  bound("cancel", (current, id) => current.jobs.cancel(id));
  bound("retry", (current, ...args) => current.jobs.retry(...args));
  bound("save-region", (current, id, bytes, anchor) => {
    if (!(bytes instanceof Uint8Array) || bytes.byteLength > 32 * 1024 * 1024) throw new Error("Invalid image");
    return current.store.saveScreenshot(id, bytes, anchor);
  });
  async function createNote(current, fields, title, body, markdownApproval) {
    const id = randomUUID();
    await current.store.saveNote({ version: 1, id, ...fields, title, body }, true, markdownApproval);
    return id;
  }
  bound("save-note", (current, anchor, title, body, markdownApproval) => createNote(current, { anchor }, title, body, markdownApproval));
  bound("save-node-note", (current, parent, title, body) => createNote(current, { parent }, title, body));
  bound("update-chat", (current, ...args) => current.store.updateChatDetails(...args));
  bound("update-note", (current, ...args) => current.store.updateNote(...args));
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
    hasActiveJobs: () => history.activeCount > 0 || mediaJobs.size > 0 || Array.from(stores.values()).some(entry => entry.jobs.activeAnswers || entry.proposals.size || entry.webResearch.activeCount),
    cancelAll: () => {
      for (const request of mediaJobs.values()) request.abort();
      const jobs = Array.from(stores.values(), entry => {
        for (const controller of entry.proposals.values()) controller.abort();
        entry.webResearch.cancelAll();
        return entry.jobs.cancelAll();
      });
      return Promise.all([history.cancelAll(), ...jobs]);
    },
  };
}
module.exports = { registerForestHandlers };
