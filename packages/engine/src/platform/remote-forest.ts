import type { Connection, Profile, Project, WorkspaceLocation } from "../../../cloud/src/index";
import { packLibrary, type Tree } from "./archives";
import { checked, cloudRequest } from "./cloud";
import { mountRemote, remotePath, snapshot } from "./volume";
import { workspaceLabel } from "../shared/workspace-location";

const sessions = new Map<string, RemoteForest>();
const quietPeriod = 1200;
const interval = 5200; // Cloud allows twelve uploads per account per minute.
const events = new EventTarget();
export const onRemoteChange = (listener: () => void) => {
  events.addEventListener("change", listener);
  return () => events.removeEventListener("change", listener);
};
const notify = () => events.dispatchEvent(new Event("change"));
export const remoteForest = (root?: string) => root ? sessions.get(root) : undefined;

export function workspaceLocation(root: string): WorkspaceLocation {
  if (!remotePath(root)) return { kind: "local" };
  const current = sessions.get(root);
  if (!current) throw new Error("Reopen this remote Forest from Drawbridge Cloud.");
  return current.project.location;
}

export const match = (owner: string, revision: number) =>
  ({ "If-Match": '"' + revision + '"', "X-Drawbridge-Account": owner });

// Older Cloud services returned just the connection ID. Resolve that on read,
// but never let a response rebind a running session to another location.
export function located(project: Project, connection?: Connection): Project {
  if (!connection || project.connection !== connection.id ||
      (project.location && (project.location.kind !== "remote" || project.location.connectionId !== connection.id ||
        project.location.provider !== connection.kind))) throw new Error("The Forest's storage connection changed.");
  return { ...project, location: { kind: "remote", provider: connection.kind, connectionId: connection.id } };
}

export function size(bytes: number) {
  if (bytes < 1024) return bytes + " B";
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + " KiB";
  return (bytes / (1024 * 1024)).toLocaleString(undefined, { maximumFractionDigits: 1 }) + " MiB";
}

export async function writeRemote(profile: Profile, connection: Connection, title: string, files: Tree, previous?: Project) {
  for (const name of files.keys()) if (/^\.meta\/provider-traffic(\/|$)/i.test(name)) files.delete(name);
  const data = await packLibrary(files);
  if (data.size > profile.uploadLimit) throw new Error("This Forest exceeds the " + size(profile.uploadLimit) + " upload limit.");
  const owner = profile.account.id;
  const path = previous ? "projects/" + previous.id :
    "connections/" + connection.id + "/projects?title=" + encodeURIComponent(title);
  const result = await checked(await cloudRequest(path, {
    method: previous ? "PUT" : "POST",
    headers: { "Content-Type": "application/zip", "X-Drawbridge-Account": owner,
      ...(previous && match(owner, previous.revision)) },
    body: data,
  }));
  const updated = located(await result.json() as Project, connection);
  if (previous && (updated.id !== previous.id || updated.revision !== previous.revision + 1)) {
    throw new Error("Unexpected remote revision. Reopen the Forest to check the saved changes.");
  }
  return updated;
}

// Each open has a private in-memory volume. There is no local library entry,
// offline queue, or binding to a second Forest. The server owns the revision.
export class RemoteForest {
  readonly root: string;
  readonly label: string;
  private readonly unmount: () => void;
  private change = 0;
  private saved = 0;
  private nextSave = 0;
  private deadline = 0;
  private timer?: ReturnType<typeof setTimeout>;
  private pending?: Promise<void>;
  private active = false;
  error = "";

  constructor(readonly profile: Profile, readonly connection: Connection, public project: Project, files: Tree) {
    this.root = "/remote/" + crypto.randomUUID() + "/" + project.title;
    this.label = workspaceLabel(project.location);
    this.unmount = mountRemote(this.root, files, () => this.edited());
    sessions.set(this.root, this);
  }

  get dirty() { return this.change !== this.saved; }
  get saving() { return !!this.pending; }
  get status() {
    return this.error ? "Save failed" : this.saving ? "Saving…" : this.dirty ? "Unsaved changes" : "Saved";
  }

  activate() {
    this.active = true;
    notify();
  }

  private edited() {
    if (!this.active) return;
    const first = !this.dirty;
    this.change++;
    this.schedule();
    if (first) notify();
  }

  private schedule() {
    if (!this.active || this.pending || this.error || !this.dirty) return;
    // Wait for a pause in Store writes, but also save during continuous editing.
    const now = Date.now();
    this.deadline ||= now + interval;
    const due = Math.max(this.nextSave, Math.min(now + quietPeriod, this.deadline));
    clearTimeout(this.timer);
    this.timer = setTimeout(() => { void this.saveRevision().catch(() => {}); }, due - now);
  }

  // Manual saves and switches drain edits made during an earlier upload. An
  // autosave only commits once and schedules the next revision at the usual rate.
  async flush() {
    while (this.active && this.dirty) await this.saveRevision();
  }

  private saveRevision() {
    if (this.pending) return this.pending;
    clearTimeout(this.timer);
    this.deadline = 0;
    this.error = "";
    this.pending = this.commit().finally(() => {
      this.pending = undefined;
      this.schedule();
      notify();
    });
    notify();
    return this.pending;
  }

  private async commit() {
    try {
      const change = this.change;
      const files = await snapshot(this.root);
      this.project = await writeRemote(this.profile, this.connection, this.project.title, files, this.project);
      this.saved = change;
      this.nextSave = Date.now() + interval;
    } catch (error) {
      this.error = error instanceof Error ? error.message : "Could not save the remote Forest.";
      throw error;
    }
  }

  close() {
    this.active = false;
    clearTimeout(this.timer);
    sessions.delete(this.root);
    this.unmount();
    notify();
  }
}
