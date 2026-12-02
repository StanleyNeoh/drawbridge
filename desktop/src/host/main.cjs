const { app, BrowserWindow, ipcMain, Menu, net, protocol, session } = require("electron");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const appUrl = "drawbridge://app/index.html";
const dist = path.resolve(__dirname, "../../dist");
const maxLayoutBytes = 128 * 1024;
let window;

protocol.registerSchemesAsPrivileged([
  { scheme: "drawbridge", privileges: { standard: true, secure: true, supportFetchAPI: true } },
]);

const profile = app.commandLine.getSwitchValue("user-data-dir");
if (profile) app.setPath("userData", path.resolve(profile));

function registerAppProtocol() {
  const assets = new Set(fs.readdirSync(dist, { withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => "/" + entry.name));

  protocol.handle("drawbridge", (request) => {
    const url = new URL(request.url);
    if (request.method !== "GET" || url.host !== "app" || !assets.has(url.pathname)) {
      return new Response(null, { status: 404 });
    }
    return net.fetch(pathToFileURL(path.join(dist, url.pathname.slice(1))).href);
  });
}

function registerLayoutHandlers() {
  const layoutFile = path.join(app.getPath("userData"), "workbench-layout.json");
  const fromWorkbench = (event) =>
    event.sender === window?.webContents &&
    event.senderFrame === event.sender.mainFrame &&
    event.senderFrame.url === appUrl;

  ipcMain.handle("workbench:load-layout", (event) => {
    if (!fromWorkbench(event)) throw new Error("Unknown layout caller");
    try {
      if (fs.statSync(layoutFile).size <= maxLayoutBytes) {
        const layout = JSON.parse(fs.readFileSync(layoutFile, "utf8"));
        if (layout && typeof layout === "object" && !Array.isArray(layout)) {
          return { status: "loaded", layout };
        }
      }
    } catch (error) {
      if (error.code === "ENOENT") return { status: "missing" };
      console.warn("Could not load the workbench layout", error.code ?? error.name);
    }
    return { status: "invalid" };
  });

  ipcMain.handle("workbench:save-layout", (event, layout) => {
    if (!fromWorkbench(event)) throw new Error("Unknown layout caller");
    if (!layout || typeof layout !== "object" || Array.isArray(layout)) {
      throw new Error("Expected a workbench layout object");
    }
    const contents = JSON.stringify(layout);
    if (Buffer.byteLength(contents) > maxLayoutBytes) throw new Error("Layout exceeds size limit");
    fs.mkdirSync(path.dirname(layoutFile), { recursive: true });
    fs.writeFileSync(layoutFile + ".tmp", contents, "utf8");
    fs.renameSync(layoutFile + ".tmp", layoutFile);
  });
}

function createWindow() {
  window = new BrowserWindow({
    width: 1260,
    height: 860,
    minWidth: 480,
    minHeight: 480,
    backgroundColor: "#f3f6fa",
    show: !app.commandLine.hasSwitch("drawbridge-hidden"),
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  window.webContents.on("will-navigate", (event) => event.preventDefault());
  window.on("closed", () => { window = undefined; });
  return window.loadURL(appUrl);
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.whenReady().then(async () => {
    Menu.setApplicationMenu(null);
    session.defaultSession.setPermissionRequestHandler((_contents, _permission, respond) => respond(false));
    session.defaultSession.setPermissionCheckHandler(() => false);
    registerAppProtocol();
    registerLayoutHandlers();
    await createWindow();
  }).catch((error) => {
    console.error("Could not start Drawbridge", error);
    app.exit(1);
  });

  app.on("second-instance", () => {
    if (window?.isMinimized()) window.restore();
    window?.focus();
  });
  app.on("window-all-closed", () => app.quit());
}
