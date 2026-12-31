import type { DesktopPanels } from "../shared/desktop-bridge";
import { confirmDiscard } from "../host/ipc/workspace-flush";
import { desktop } from "./runtime";
import { invoke } from "@tauri-apps/api/core";

const children = new Map<string, Window>();
const closing = new Map<string, string>();
const focused = new Set<() => void>();
let requestClose: (name: string) => void;
const lookup = (name: string) => name ? children.get(name) : window;
const panelLabel = (child: Window) => (child as Window & { __drawbridgePanelLabel?: string }).__drawbridgePanelLabel;

function announce() { for (const listener of focused) listener(); }

function inspectShortcut(event: KeyboardEvent) {
  if (event.key !== "F11" || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
  event.preventDefault();
  if (!event.repeat) void window.drawbridge.openDevTools();
}

export function registerPanel(child: Window, dirty: () => boolean) {
  if (!child.name) child.name = "panel-" + crypto.randomUUID();
  const name = child.name;
  children.set(name, child);
  // Capture the native label before Dockview closes the webview. On Linux the
  // container window survives window.close() until the host also destroys it.
  let label = panelLabel(child);
  const ready = () => { label = panelLabel(child); };
  if (desktop) {
    child.addEventListener("drawbridge-panel-ready", ready);
    child.addEventListener("keydown", inspectShortcut, true);
  }
  const beforeUnload = (event: BeforeUnloadEvent) => {
    if (children.has(name) && dirty()) {
      event.preventDefault();
      event.returnValue = true;
    }
  };
  child.addEventListener("focus", announce);
  if (!desktop) child.addEventListener("beforeunload", beforeUnload);
  return () => {
    child.removeEventListener("drawbridge-panel-ready", ready);
    child.removeEventListener("keydown", inspectShortcut, true);
    child.removeEventListener("focus", announce);
    child.removeEventListener("beforeunload", beforeUnload);
    children.delete(name);
    if (desktop && label && !closing.has(name)) destroy(label);
  };
}

function destroy(label: string) {
  void invoke("close_panel", { label }).catch(() => console.warn("Could not close detached panel."));
}

export async function panelBridge(): Promise<DesktopPanels> {
  window.addEventListener("focus", announce);
  if (desktop) {
    window.addEventListener("keydown", inspectShortcut, true);
    const { getCurrentWindow } = await import("@tauri-apps/api/window");
    await getCurrentWindow().listen<string>("drawbridge-panel-close", event => {
      const label = event.payload;
      for (const [name, child] of children) {
        if (child.closed || panelLabel(child) !== label) continue;
        if (!closing.has(name)) {
          closing.set(name, label);
          requestClose(name);
        }
        return;
      }
      // The Dockview group has already closed or moved back into the main window.
      destroy(label);
    });
  }
  return {
    focusedWindow() {
      if (document.hasFocus()) return "";
      for (const [name, child] of children) if (!child.closed && child.document.hasFocus()) return name;
      return null;
    },
    onWindowFocus: listener => { focused.add(listener); },
    bounds(name) {
      const child = lookup(name);
      if (!child || child.closed) return null;
      return { x: child.screenX, y: child.screenY, width: child.outerWidth, height: child.outerHeight };
    },
    initialBounds(opener, size) {
      const owner = lookup(opener) ?? window;
      const width = Math.min(size.width, owner.screen.availWidth);
      const height = Math.min(size.height, owner.screen.availHeight);
      const x = Math.round(owner.screenX + (owner.outerWidth - width) / 2);
      const y = Math.round(owner.screenY + (owner.outerHeight - height) / 2);
      return { x, y, width, height };
    },
    changeBounds(name, { x, y, width, height }) {
      const child = lookup(name);
      child?.moveTo(x, y);
      child?.resizeTo(width, height);
    },
    focus: name => lookup(name)?.focus(),
    confirmDiscard: (name, count, questions) => confirmDiscard(count, questions, lookup(name)?.document),
    dock: name => { children.delete(name); },
    finishClose: (name, accepted) => {
      const label = closing.get(name);
      closing.delete(name);
      if (label && accepted) destroy(label);
    },
    onCloseRequest: listener => { requestClose = listener; },
  };
}
