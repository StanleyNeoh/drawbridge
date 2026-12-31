import { invoke as command } from "@tauri-apps/api/core";
import { registerForestHandlers } from "../host/ipc";
import { beforeSwitch, requestClose, save } from "../host/ipc/workspace-flush";
import type { RequestHandler } from "../host/ports";
import type { ForestInvocation, ForestReply } from "../host/ipc/operations";
import { credentials } from "./vault";
import { dialogs, messageBox, pickFiles, releaseFiles, stageFiles } from "./dialogs";
import { providerTransport } from "./transport";
import { desktop } from "./runtime";
import { inspectElement } from "./inspector";
import { activateRoot, activeRoot, ensureSample, finishOpening } from "./library";
import { remoteForest, workspaceLocation } from "./remote-forest";
import { initializeForest } from "./volume";
import { operation, record } from "./diagnostics";

let host: ReturnType<typeof registerForestHandlers>;

// Flush the renderer first, then commit the resulting Forest revision. A failed
// remote save must not silently disappear when changing Forests or signing out.
async function canLeaveForest(): Promise<boolean> {
  const remote = remoteForest(activeRoot());
  if (remote && host.hasActiveJobs()) {
    await messageBox({ title: "Remote Forest is busy", message: "Finish or stop running tasks before closing this Forest.", buttons: ["OK"] });
    return false;
  }
  if (!await beforeSwitch()) return false;
  if (!remote) return true;
  try {
    await remote.flush();
    return true;
  } catch {
    const answer = await messageBox({ title: "Remote changes are unsaved", message: remote.error,
      detail: "Keep editing to retry or clone your work to this device. Discarding loses your unsaved changes.",
      buttons: ["Keep editing", "Discard remote changes"], defaultId: 0, cancelId: 0 });
    return answer.response === 1;
  }
}

// Release only the remote session. Local work must remain accessible even if
// the device is offline and reloading the app would require a network request.
export async function closeRemoteForest(root: string) {
  if (root !== activeRoot() || !await canLeaveForest()) return false;
  await host.closeRemote(root);
  activateRoot();
  return true;
}

export async function client() {
  const keys = await credentials();
  const handlers = new Map<string, RequestHandler>();
  const caller = {};
  const events = new EventTarget();
  let clipboardFiles: string[] = [];
  host = registerForestHandlers("/profile", {
    owner: {
      isDestroyed: () => window.closed,
      notify: (topic, ...values) => { events.dispatchEvent(new CustomEvent(topic, { detail: values })); },
    },
    clipboard: { read: async () => [{
      types: ["text/uri-list"],
      getType: async () => new Blob([clipboardFiles.map(path => "file://" + path.split("/").map(encodeURIComponent).join("/")).join("\n")]),
    }] },
    credentials: keys.vault, transport: providerTransport, initializeForest, workspaceLocation,
    answerFinished: (provider, outcome, code) => record(provider === "drawbridge" ? "cloud-ai" : "conversation",
      outcome, "answer", { code }),
    registry: { handle: (name, handler) => { handlers.set(name, handler); } },
    trusted: identity => identity === caller && !window.closed,
    dialog: dialogs, beforeSwitch: canLeaveForest, save,
  });
  window.addEventListener("beforeunload", event => {
    if (remoteForest(activeRoot())?.dirty) {
      event.preventDefault();
      event.returnValue = true;
    }
  });
  document.addEventListener("visibilitychange", () => {
    const remote = remoteForest(activeRoot());
    if (document.hidden && remote) void save().then(ok => ok && remote.dirty ? remote.flush() : undefined).catch(() => {});
  });
  const on = (topic: string, callback: (revision: number) => void) => {
    const listener = (event: Event) => callback((event as CustomEvent).detail[0]);
    events.addEventListener(topic, listener);
    return () => events.removeEventListener(topic, listener);
  };

  if (desktop) {
    const { getCurrentWindow } = await import("@tauri-apps/api/window");
    const current = getCurrentWindow();
    await current.onCloseRequested(async event => {
      event.preventDefault();
      try {
        if (remoteForest(activeRoot())) {
          if (!await canLeaveForest()) return;
          await host.cancelAll();
          await current.destroy();
        } else await requestClose(host, () => current.destroy());
      }
      catch (error) {
        await messageBox({ title: "Could not close Drawbridge", message: String(error), buttons: ["Close"] });
      }
    });
  }

  async function invoke<Name extends keyof ForestInvocation>(name: Name, ...args: NoInfer<ForestInvocation[Name]>): Promise<ForestReply<Name>> {
    const handler = handlers.get("forest:" + name);
    if (!handler) throw new Error("Unknown workspace operation.");
    const start = performance.now();
    let opened = false;
    try {
      if (name === "example") {
        if (args[0] !== "forest-ecology" && args[0] !== "reading-research") throw new Error("Unknown example Forest.");
        await ensureSample(args[0]);
      }
      if (name === "set-model" && typeof args[1] === "string") await keys.prepare(args[1].trim());
      const value = await handler(caller, ...args);
      if ((name === "choose" || name === "restore" || name === "example") && value) {
        const root = (value as { directory: string }).directory;
        remoteForest(root)?.activate();
        activateRoot(root);
        opened = true;
      }
      // Isolate document snapshots and binary views from the live Store.
      const result = structuredClone(value) as ForestReply<Name>;
      operation(name, start, name === "choose" && !value ? "canceled" : "completed");
      return result;
    } catch (error) {
      operation(name, start, "failed", error);
      throw error;
    } finally {
      if (name === "choose") finishOpening(opened);
      if (name === "set-model" || name === "clear-model-key") keys.prune();
    }
  }

  async function importFiles(session: string, folder: string, selected?: File[]) {
    if (selected) {
      const paths = await stageFiles(selected);
      try { return await invoke("drop-files", session, folder, paths); }
      finally { await releaseFiles(paths); }
    }
    // OS clipboard URLs are never interpreted as paths. Only paste actual
    // file objects, or ask for a file selection when the WebView lacks them.
    const items = await navigator.clipboard?.read?.().catch(() => []);
    const files: File[] = [];
    for (const item of items ?? []) {
      const type = item.types.find(type => ["image/png", "image/jpeg", "application/pdf"].includes(type));
      if (type) {
        const blob = await item.getType(type);
        files.push(new File([blob], "Pasted " + (files.length + 1) + "." + type.split("/")[1], { type }));
      }
    }
    const paths = await stageFiles(files.length ? files : await pickFiles({ multiple: true }));
    clipboardFiles = paths;
    try { return await invoke("paste-files", session, folder); }
    finally { clipboardFiles = []; await releaseFiles(paths); }
  }

  async function openDevTools() {
    if (desktop) {
      try { await command("open_devtools"); return; }
      catch { /* Packaged WebViews may have developer tools disabled. */ }
    }
    inspectElement();
  }
  return { invoke, on, importFiles, openDevTools };
}
