const { app, BrowserWindow, dialog, ipcMain, Menu, net, protocol, session } = require("electron");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const appUrl = "drawbridge://app/index.html";
const popoutUrl = "drawbridge://app/popout.html";
const dist = path.resolve(__dirname, "../../dist");
const maxLayoutBytes = 128 * 1024;
let window;
let forests;
const panelContents = new WeakSet();
const panelWindows = new Map();

protocol.registerSchemesAsPrivileged([
  { scheme: "drawbridge", privileges: { standard: true, secure: true, supportFetchAPI: true } },
]);

const profile = app.commandLine.getSwitchValue("user-data-dir");
if (profile) app.setPath("userData", path.resolve(profile));

function registerAppProtocol() {
  const fonts = path.join(path.dirname(require.resolve("pdfjs-dist/package.json")), "standard_fonts");
  const standardFonts = new Set(fs.readdirSync(fonts).filter(name => /\.(?:pfb|ttf)$/.test(name)));
  const assets = new Set(fs.readdirSync(dist, { withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => "/" + entry.name));
  for (const name of fs.readdirSync(path.join(dist, "fonts"))) {
    if (/\.(?:woff2?|ttf)$/.test(name)) assets.add("/fonts/" + name);
  }

  protocol.handle("drawbridge", (request) => {
    const url = new URL(request.url);
    const font = url.pathname.slice("/standard_fonts/".length);
    if (request.method === "GET" && url.host === "app" && url.pathname.startsWith("/standard_fonts/") && standardFonts.has(font)) {
      return net.fetch(pathToFileURL(path.join(fonts, font)).href);
    }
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
  ipcMain.handle("workbench:open-devtools", event => {
    if (!fromWorkbench(event)) throw new Error("Unknown workspace caller");
    event.sender.openDevTools({ mode: "detach" });
  });
  forests = require("./forest-ipc.cjs").registerForestHandlers(app.getPath("userData"), () => window, fromWorkbench);
  ipcMain.on("workbench:panel-bounds", (event, name) => {
    const target = fromWorkbench(event) && panelWindows.get(name);
    event.returnValue = target ? target.getContentBounds() : null;
  });
  ipcMain.on("workbench:change-panel-bounds", (event, name, x, y, width, height) => {
    const panel = fromWorkbench(event) && panelWindows.get(name);
    if (!panel || ![x, y, width, height].every(value => Number.isInteger(value) && Math.abs(value) < 32768) ||
        width < 260 || height < 150) return;
    panel.setContentBounds({ x, y, width, height });
  });
  ipcMain.on("workbench:focus-panel", (event, name) => {
    const panel = fromWorkbench(event) && panelWindows.get(name);
    if (!panel) return;
    if (panel.isMinimized()) panel.restore();
    panel.focus();
  });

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

function bindDevTools(contents) {
  contents.on("before-input-event", (event, input) => {
    if (input.key !== "F11" || input.type !== "keyDown" || input.alt || input.control || input.shift || input.meta) return;
    event.preventDefault();
    if (!input.isAutoRepeat) contents.openDevTools({ mode: "detach" });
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
  bindDevTools(window.webContents);
  window.webContents.setWindowOpenHandler(({ url, frameName }) => {
    const group = url === popoutUrl && /^\d+-[\da-f-]{36}$/.test(frameName);
    if (!group) return { action: "deny" };
    return {
      action: "allow",
      overrideBrowserWindowOptions: {
        frame: false,
        minWidth: 260,
        minHeight: 150,
        show: !app.commandLine.hasSwitch("drawbridge-hidden"),
        backgroundColor: "#f3f6fa",
      },
    };
  });
  window.webContents.on("did-create-window", (panel, { frameName }) => {
    bindDevTools(panel.webContents);
    panelContents.add(panel.webContents);
    panelWindows.set(frameName, panel);
    panel.once("closed", () => panelWindows.delete(frameName));
    panel.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    panel.webContents.on("will-navigate", (event, destination) => {
      if ((event.url ?? destination) !== popoutUrl || panel.webContents.getURL())
        event.preventDefault();
    });
  });
  window.webContents.on("will-navigate", (event) => event.preventDefault());
  let closing = false;
  window.on("close", (event) => {
    if (window.webContents.isDestroyed() || window.webContents.isCrashed() || window.webContents.getURL() !== appUrl) return;
    event.preventDefault();
    if (closing) return;
    closing = true;
    void (async () => {
      const id = require("node:crypto").randomUUID();
      const flushed = await new Promise(resolve => {
        const finish = ok => { clearTimeout(timeout); ipcMain.off("workspace:flushed", listener); resolve(ok); };
        const listener = (reply, request, ok) => {
          if (reply.sender === window.webContents && reply.senderFrame === reply.sender.mainFrame && request === id) finish(ok === true);
        };
        const timeout = setTimeout(() => finish(false), 10000);
        ipcMain.on("workspace:flushed", listener);
        window.webContents.send("workspace:flush", id);
      });
      if (!flushed) {
        const choice = await dialog.showMessageBox(window, { type: "warning", message: "Markdown saves could not be confirmed.",
          buttons: ["Keep working", "Close without saving"], defaultId: 0, cancelId: 0 });
        if (choice.response === 0) return;
      }
      if (forests.hasActiveJobs()) {
        const choice = await dialog.showMessageBox(window, { type: "question", message: "Cancel active requests and close Drawbridge?",
          buttons: ["Keep working", "Cancel requests and close"], defaultId: 0, cancelId: 0 });
        if (choice.response === 0) return;
      }
      await forests.cancelAll();
      window.destroy();
    })().finally(() => { closing = false; });
  });
  window.on("closed", () => { window = undefined; });
  return window.loadURL(appUrl);
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.whenReady().then(async () => {
    Menu.setApplicationMenu(null);
    const allowsWorkbenchPermission = (contents, permission, details) => (permission === "clipboard-sanitized-write" || permission === "fullscreen") &&
      details.isMainFrame && (
        contents === window?.webContents && contents?.getURL() === appUrl ||
        panelContents.has(contents) && contents.getURL() === popoutUrl);
    session.defaultSession.setPermissionRequestHandler((contents, permission, respond, details) => {
      respond(allowsWorkbenchPermission(contents, permission, details));
    });
    session.defaultSession.setPermissionCheckHandler((contents, permission, _origin, details) => {
      return allowsWorkbenchPermission(contents, permission, details);
    });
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
