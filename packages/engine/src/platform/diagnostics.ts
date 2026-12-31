import { version } from "../../../../package.json";
import { platforms, type Activity, type DiagnosticEntry, type Feature, type Outcome, type Platform, type Report } from "../../../cloud/src/index";
import type { ForestInvocation } from "../host/ipc/operations";
import { cloudJSON } from "./cloud";
import { platform } from "./runtime";

const environment = { version, platform: platforms.find(p => p === platform) ?? "web" as Platform };
const installationKey = "drawbridge-usage-installation";
const logKey = "drawbridge-local-diagnostics";
const notices = new EventTarget();
const pending: Activity[] = [];
const log: DiagnosticEntry[] = [];
let installation: string | undefined;
let sending: number | undefined;
let persisting: number | undefined;

export function optedIn() { return !!installation; }
export function observeConsent(listener: () => void) {
  notices.addEventListener("consent", listener);
  return () => notices.removeEventListener("consent", listener);
}
function changeConsent(id?: string) {
  installation = id;
  pending.length = 0;
  window.clearTimeout(sending);
  sending = undefined;
  notices.dispatchEvent(new Event("consent"));
}
export function consent(enabled: boolean) {
  const next = enabled ? crypto.randomUUID() : undefined;
  try {
    if (next) localStorage.setItem(installationKey, next);
    else localStorage.removeItem(installationKey);
  } catch {
    if (enabled) return false;
  }
  changeConsent(next);
  if (enabled) record("launch", "completed", "opt-in");
  return true;
}

function flushUsage() {
  window.clearTimeout(sending);
  sending = undefined;
  if (!installation || !pending.length) return;
  const payload = { ...environment, installation, events: pending.splice(0, 50) };
  // Offline usage is dropped. Usage batches contain no account, resource or operation details.
  void cloudJSON("activity", "POST", payload, true).catch(() => {});
}
function persist() {
  window.clearTimeout(persisting);
  persisting = undefined;
  try { localStorage.setItem(logKey, JSON.stringify(log)); }
  catch { /* In-memory diagnostics still work in private browsing. */ }
}
export function clearLog() { log.length = 0; persist(); }
export function snapshot(summary = "", limit = 100): Report {
  return { ...environment, entries: log.slice(-limit), summary };
}

const known = new Set([
  "TypeError", "SyntaxError", "AbortError", "CloudError", "RangeError", "QuotaExceededError", "InvalidStateError",
  "NotAllowedError", "NetworkError", "TimeoutError", "NotFoundError", "SecurityError", "OperationError",
  "EACCES", "EPERM", "ENOENT", "EEXIST", "EISDIR", "ENOSPC", "EBUSY", "EINVAL", "EIO", "EXDEV", "ENOTDIR",
]);
function failure(error: unknown) {
  if (!error || typeof error !== "object") return { code: "Error" };
  const value = error as { name?: string; code?: string; stack?: string; status?: number };
  const code = value.code && known.has(value.code) ? value.code : value.name && known.has(value.name) ? value.name : "Error";
  const frames = typeof value.stack === "string" ? Array.from(
    value.stack.matchAll(/\/runtime\/([A-Za-z0-9_.-]{1,80}\.js:\d{1,9}:\d{1,9})/g), match => match[1],
  ).slice(0, 8) : [];
  return { code: code === "CloudError" ? "HTTP-" + Number(value.status || 0) : code, ...(frames.length && { frames }) };
}

export function record(feature: Feature, outcome: Outcome, action: string,
  options: { start?: number; error?: unknown; code?: string; local?: boolean } = {}) {
  const entry: DiagnosticEntry = { at: Date.now(), feature, action, outcome,
    ...(options.start !== undefined && { duration: Math.min(86_400_000, Math.max(0, Math.round(performance.now() - options.start))) }),
    ...(options.error !== undefined && failure(options.error)), ...(options.code && { code: options.code }),
  };
  log.push(entry);
  if (log.length > 300) log.shift();
  if (outcome === "failed") persist();
  else persisting ??= window.setTimeout(persist, 800);
  if (!installation || options.local) return;
  pending.push({ feature, outcome });
  if (pending.length === 50) flushUsage();
  else sending ??= window.setTimeout(flushUsage, 2000);
}

const measured: Partial<Record<keyof ForestInvocation, Feature>> = {
  choose: "forest", example: "forest", restore: "forest", "create-entry": "documents", "delete-entry": "documents",
  "rename-file": "documents", "move-entry": "documents", search: "documents", "save-region": "pdf",
  "pdf-source-context": "pdf", "write-markdown": "markdown", "review-markdown-edit": "markdown", propose: "markdown",
  "update-note": "notes", organize: "mindmap", "run-web-research": "research", "open-evidence": "research",
  "set-model": "settings", "clear-model-key": "settings", "drop-files": "import", "paste-files": "import",
  "provider-media": "provider", "upload-model-files": "provider", "delete-model-file": "provider",
};
const silent = new Set(["refresh", "conversation-progress", "save-layout", "attempt-active", "model-files-account"]);
export function operation(name: keyof ForestInvocation, start: number, outcome: Outcome, error?: unknown) {
  if (outcome !== "failed" && silent.has(name)) return;
  const feature = measured[name] ?? (/chat|question|retry|cancel|conversation/.test(name) ? "conversation" : "documents");
  record(feature, outcome, name, { start, error, local: !measured[name] });
}
export function installDiagnostics() {
  try {
    installation = localStorage.getItem(installationKey) ?? undefined;
    const previous = JSON.parse(localStorage.getItem(logKey) ?? "[]");
    if (Array.isArray(previous)) log.push(...previous.slice(-299));
  } catch { /* Local logs are optional. */ }
  window.addEventListener("storage", event => {
    if (event.key === installationKey || event.key === null) changeConsent(event.newValue ?? undefined);
  });
  window.addEventListener("pagehide", () => { persist(); flushUsage(); });
  const crash = (action: string, error: unknown) => {
    record("launch", "failed", action, { error });
    window.dispatchEvent(new Event("drawbridge:crash"));
  };
  window.addEventListener("error", event => crash("uncaught-error", event.error));
  window.addEventListener("unhandledrejection", event => crash("unhandled-rejection", event.reason));
  record("launch", "started", "launch");
}
