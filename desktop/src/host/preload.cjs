const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("drawbridgePanels", {
  bounds: name => ipcRenderer.sendSync("workbench:panel-bounds", name),
  changeBounds: (name, { x, y, width, height }) => ipcRenderer.send("workbench:change-panel-bounds", name, x, y, width, height),
  focus: name => ipcRenderer.send("workbench:focus-panel", name),
});

contextBridge.exposeInMainWorld("drawbridge", {
  openDevTools: () => ipcRenderer.invoke("workbench:open-devtools"),
  listModelCalls: () => ipcRenderer.invoke("forest:model-calls"),
  readModelCall: id => ipcRenderer.invoke("forest:model-call", id),
  clearModelCalls: () => ipcRenderer.invoke("forest:clear-model-calls"),
  getModelFilesAccount: () => ipcRenderer.invoke("forest:model-files-account"),
  getDeepSeekAccountDetails: () => ipcRenderer.invoke("forest:deepseek-account-details"),
  runDeepSeekMedia: (session, id, request) => ipcRenderer.invoke("forest:deepseek-media", session, id, request),
  cancelDeepSeekMedia: (session, id) => ipcRenderer.invoke("forest:cancel-deepseek-media", session, id),
  saveMediaMarkdown: (session, path, text) => ipcRenderer.invoke("forest:save-media-markdown", session, path, text),
  onModelFilesAccountChanged: listener => {
    const notify = () => listener();
    ipcRenderer.on("model-files:account-changed", notify);
    return () => ipcRenderer.removeListener("model-files:account-changed", notify);
  },
  listModelFiles: (revision, query) => ipcRenderer.invoke("forest:model-files", revision, query),
  readModelFile: (revision, id) => ipcRenderer.invoke("forest:model-file", revision, id),
  uploadModelFile: (revision, options) => ipcRenderer.invoke("forest:upload-model-file", revision, options),
  deleteModelFile: (revision, id) => ipcRenderer.invoke("forest:delete-model-file", revision, id),
  onModelCallsChanged: listener => {
    const notify = () => listener();
    ipcRenderer.on("model-calls:changed", notify);
    return () => ipcRenderer.removeListener("model-calls:changed", notify);
  },
  getModel: () => ipcRenderer.invoke("forest:get-model"),
  complete: (session, ...args) => ipcRenderer.invoke("forest:complete", session, ...args),
  setModel: (...args) => ipcRenderer.invoke("forest:set-model", ...args),
  clearModelKey: provider => ipcRenderer.invoke("forest:clear-model-key", provider),
  chooseForest: () => ipcRenderer.invoke("forest:choose"),
  openExample: () => ipcRenderer.invoke("forest:example"),
  moveEntry: (session, ...args) => ipcRenderer.invoke("forest:move-entry", session, ...args),
  renameFile: (session, ...args) => ipcRenderer.invoke("forest:rename-file", session, ...args),
  planEntryDeletion: (session, ...args) => ipcRenderer.invoke("forest:plan-entry-deletion", session, ...args),
  deleteEntry: (session, ...args) => ipcRenderer.invoke("forest:delete-entry", session, ...args),
  moveChat: (session, ...args) => ipcRenderer.invoke("forest:move-chat", session, ...args),
  previewParentChange: (session, ...args) => ipcRenderer.invoke("forest:preview-parent-change", session, ...args),
  confirmParentChange: (session, ...args) => ipcRenderer.invoke("forest:confirm-parent-change", session, ...args),
  createEntry: (session, ...args) => ipcRenderer.invoke("forest:create-entry", session, ...args),
  readChat: (session, ...args) => ipcRenderer.invoke("forest:chat", session, ...args),
  search: (session, ...args) => ipcRenderer.invoke("forest:search", session, ...args),
  runWebResearch: (session, revision, id, request) => ipcRenderer.invoke("forest:run-web-research", session, revision, id, request),
  cancelWebResearch: (session, id) => ipcRenderer.invoke("forest:cancel-web-research", session, id),
  listWebResearch: session => ipcRenderer.invoke("forest:web-research-history", session),
  readWebResearch: (session, id) => ipcRenderer.invoke("forest:web-research-record", session, id),
  openWebResearchSource: (session, id, url) => ipcRenderer.invoke("forest:open-web-research-source", session, id, url),
  organizeTree: (session, ...args) => ipcRenderer.invoke("forest:organize", session, ...args),
  cheatsheetLinks: (session) => ipcRenderer.invoke("forest:links", session),
  prepareLibrary: (session) => ipcRenderer.invoke("forest:prepare-library", session),
  restoreForest: () => ipcRenderer.invoke("forest:restore"),
  recentForest: () => ipcRenderer.invoke("forest:recent"),
  refreshForest: (session) => ipcRenderer.invoke("forest:refresh", session),
  readResource: (session, id) => ipcRenderer.invoke("forest:resource", session, id),
  resolveNodePath: (session, path) => ipcRenderer.invoke("forest:resolve-node-path", session, path),
  resolveMarkdownRedirect: (session, path) => ipcRenderer.invoke("forest:resolve-markdown-redirect", session, path),
  previewMarkdownAnchor: (session, anchor) => ipcRenderer.invoke("forest:preview-markdown-anchor", session, anchor),
  readForestImage: (session, id) => ipcRenderer.invoke("forest:image", session, id),
  saveNodeNote: (session, ...args) => ipcRenderer.invoke("forest:save-node-note", session, ...args),
  ask: (session, id, question, chat, scope, modelFileId) => ipcRenderer.invoke("forest:ask", session, id, question, chat, scope, modelFileId),
  askTarget: (session, target, question, scope, modelFileId, markdownApproval) =>
    ipcRenderer.invoke("forest:ask", session, target, question, undefined, scope, modelFileId, markdownApproval),
  researchSettings: (session, tree, patch, revoke) => ipcRenderer.invoke("forest:research-settings", session, tree, patch, revoke),
  pdfPageCount: (session, resource) => ipcRenderer.invoke("forest:pdf-page-count", session, resource),
  setPdfSourceContext: (session, resource, range) => ipcRenderer.invoke("forest:pdf-source-context", session, resource, range),
  setConversationSourceContext: (session, conversation, mode) => ipcRenderer.invoke("forest:conversation-source-context", session, conversation, mode),
  openWebEvidence: (session, chat, attempt, source, kind) => ipcRenderer.invoke("forest:open-evidence", session, chat, attempt, source, kind),
  writeMarkdown: (session, ...args) => ipcRenderer.invoke("forest:write-markdown", session, ...args),
  recoverMarkdown: (session, id, text) => ipcRenderer.invoke("forest:recover-markdown", session, id, text),
  onFlush: handler => ipcRenderer.on("workspace:flush", (_event, id) => {
    Promise.resolve().then(handler).then(() => ipcRenderer.send("workspace:flushed", id, true),
      () => ipcRenderer.send("workspace:flushed", id, false));
  }),
  proposeMarkdown: (session, ...args) => ipcRenderer.invoke("forest:propose", session, ...args),
  cancelProposal: (session, id) => ipcRenderer.invoke("forest:cancel-proposal", session, id),
  cancel: (session, id) => ipcRenderer.invoke("forest:cancel", session, id),
  retry: (session, chat, question, attempt) => ipcRenderer.invoke("forest:retry", session, chat, question, attempt),
  saveRegion: (session, id, bytes, anchor) => ipcRenderer.invoke("forest:save-region", session, id, bytes, anchor),
  saveNote: (session, anchor, title, body, markdownApproval) => ipcRenderer.invoke("forest:save-note", session, anchor, title, body, markdownApproval),
  updateChat: (session, ...args) => ipcRenderer.invoke("forest:update-chat", session, ...args),
  updateNote: (session, ...args) => ipcRenderer.invoke("forest:update-note", session, ...args),
  planDeletion: (session, anchor) => ipcRenderer.invoke("forest:plan-deletion", session, anchor),
  confirmDeletion: (session, ...args) => ipcRenderer.invoke("forest:confirm-deletion", session, ...args),
  loadForestLayout: (session) => ipcRenderer.invoke("forest:load-layout", session),
  saveForestLayout: (session, layout) => ipcRenderer.invoke("forest:save-layout", session, layout),
  loadWorkbenchLayout: () => ipcRenderer.invoke("workbench:load-layout"),
  saveWorkbenchLayout: (layout) => ipcRenderer.invoke("workbench:save-layout", layout),
});
