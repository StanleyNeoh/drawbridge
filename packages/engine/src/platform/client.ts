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
import { activateRoot, createLibrary, ensureSample } from "./library";
import type { Tree } from "./archives";
import { initializeForest } from "./volume";
import { operation, record } from "./diagnostics";

let host: ReturnType<typeof registerForestHandlers>;

export async function openClone(name: string, files: Tree) {
  if (!await beforeSwitch()) throw new Error("Clone canceled.");
  const root = await createLibrary(name, files, true);
  const session = await host.openLibrary(root);
  activateRoot(root);
  return structuredClone(session);
}

export async function updateFiles(root: string, refresh: boolean, write: () => Promise<void>) {
  if (host.hasActiveJobs()) throw new Error("Wait for running requests to finish, then try again.");
  if (refresh && !await beforeSwitch()) throw new Error("Checkout canceled.");
  const snapshot = await host.updateFiles(root, refresh, write);
  return snapshot && structuredClone(snapshot);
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
    credentials: keys.vault, transport: providerTransport, initializeForest,
    answerFinished: (provider, outcome, code) => record(provider === "drawbridge" ? "cloud-ai" : "conversation",
      outcome, "answer", { code }),
    registry: { handle: (name, handler) => { handlers.set(name, handler); } },
    trusted: identity => identity === caller && !window.closed,
    dialog: dialogs, beforeSwitch, save,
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
        await requestClose(host, () => current.destroy());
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
    try {
      if (name === "example") {
        if (args[0] !== "forest-ecology" && args[0] !== "reading-research") throw new Error("Unknown example Forest.");
        await ensureSample(args[0]);
      }
      if (name === "set-model" && typeof args[1] === "string") await keys.prepare(args[1].trim());
      const value = await handler(caller, ...args);
      if ((name === "choose" || name === "restore" || name === "example") && value) {
        const root = (value as { directory: string }).directory;
        activateRoot(root);
      }
      // Isolate document snapshots and binary views from the live Store.
      const result = structuredClone(value) as ForestReply<Name>;
      operation(name, start, name === "choose" && !value ? "canceled" : "completed");
      return result;
    } catch (error) {
      operation(name, start, "failed", error);
      throw error;
    } finally {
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
