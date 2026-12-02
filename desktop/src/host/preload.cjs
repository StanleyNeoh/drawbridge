const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("drawbridge", {
  loadWorkbenchLayout: () => ipcRenderer.invoke("workbench:load-layout"),
  saveWorkbenchLayout: (layout) => ipcRenderer.invoke("workbench:save-layout", layout),
});
