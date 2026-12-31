import { basename } from "node:path";
import type { Connection, Library, Profile, Project } from "../../../cloud/src/index";
import { defaultSettings } from "../store/records";
import { backupPath, manifestJournal, manifestPath as manifest, requireSupportedManifest, storageVersion } from "../shared/forest-format";
import { storageLabel } from "../shared/workspace-location";
import { unpackLibrary, type Tree } from "./archives";
import { checked, cloudJSON, cloudRequest } from "./cloud";
import { messageBox } from "./dialogs";
import { activeRoot, cloneName, createLocalClone, forestFiles, forestName, openLibrary } from "./library";
import { located, match, remoteForest, RemoteForest, workspaceLocation, writeRemote } from "./remote-forest";

export async function cloudLibrary(profile: Profile) {
  const { projects, connections } = await cloudJSON<Library>("library");
  for (const connection of connections) {
    if (typeof connection.writable !== "boolean" || (connection.kind === "hosted" &&
      (!Number.isSafeInteger(connection.usedBytes) || (connection.limitBytes !== null && !Number.isSafeInteger(connection.limitBytes))))) {
      throw new Error("Cloud returned an incomplete storage connection. Use a matching Workbench and Cloud release.");
    }
  }
  const root = activeRoot();
  const remote = remoteForest(root);
  if (remote && remote.profile.account.id !== profile.account.id) {
    throw new Error("This Forest belongs to another account. Close it before changing accounts.");
  }
  return {
    profile, connections, projects: projects.map(project => located(project, connections.find(c => c.id === project.location?.connectionId))),
    current: root ? { root, title: basename(root), location: workspaceLocation(root) } : undefined,
  };
}
export type CloudLibrary = Awaited<ReturnType<typeof cloudLibrary>>;

const json = (value: unknown) => new Blob([JSON.stringify(value, null, 2)]);

// A Forest ID identifies a workspace. Node IDs and relative paths identify
// content inside it and must survive a clone so that references still resolve.
export async function cloneFiles(source: Tree): Promise<Tree> {
  const files = new Map(source);
  const original = files.get(manifest);
  if (!original) throw new Error("This Forest is missing its manifest.");
  if (files.has(manifestJournal)) throw new Error("Finish saving this Forest before cloning it.");
  const data = JSON.parse(await original.text());
  requireSupportedManifest(data);
  if (typeof data.id !== "string") throw new Error("This Forest has an invalid manifest.");
  const copy = json({ ...data, id: crypto.randomUUID() });
  files.set(manifest, copy);
  files.set(backupPath, copy);
  return files;
}

async function download(profile: Profile, project: Project) {
  const response = await checked(await cloudRequest("projects/" + project.id, {
    headers: match(profile.account.id, project.revision),
  }));
  const files = await unpackLibrary(await response.blob());
  if (!files.get(manifest)) throw new Error("This remote Forest is missing its manifest.");
  return files;
}

export async function cloneToRemote(library: CloudLibrary, target: Connection) {
  const { current, profile } = library;
  if (!current || current.root !== activeRoot() || current.location.kind !== "local") {
    throw new Error("Open a local Forest to clone it to remote storage.");
  }
  const { root, title } = current;
  const name = cloneName(title, library.projects.filter(p => p.location.connectionId === target.id).map(p => p.title));
  const { response } = await messageBox({
    title: "Clone to remote", message: "Clone “" + title + "” to " + storageLabel(target) + "?",
    detail: "The new Forest “" + name + "” will be independent. Changes to either Forest stay separate. Drawbridge sends the entire folder, including hidden files and research records, through its server. Provider traffic stays on this device.",
    buttons: ["Clone to remote", "Cancel"], cancelId: 1, defaultId: 1,
  });
  if (response !== 0) return;
  if (root !== activeRoot()) throw new Error("The active Forest changed. Refresh and try again.");
  const files = await cloneFiles(await forestFiles(root, { cloud: true }));
  return writeRemote(profile, target, name, files);
}

export async function cloneToLocal(profile: Profile, project: Project) {
  const remote = remoteForest(activeRoot());
  const source = remote?.project.id === project.id && remote.profile.account.id === profile.account.id
    ? await forestFiles(remote.root, { cloud: true }) : await download(profile, project);
  return createLocalClone(project.title, await cloneFiles(source));
}

async function edit(profile: Profile, target: Connection, project: Project, files: Tree) {
  forestName(project.title);
  const remote = new RemoteForest(profile, target, project, files);
  try {
    if (await openLibrary(remote.root)) return true;
    remote.close();
    return false;
  } catch (error) {
    remote.close();
    throw error;
  }
}

export async function openRemote(library: CloudLibrary, project: Project) {
  const target = library.connections.find(c => c.id === project.location.connectionId);
  if (!target) throw new Error("Refresh Drawbridge Cloud to find this storage connection.");
  if (!target.writable) throw new Error("This Forest is read-only. Clone it to this device to edit it.");
  return edit(library.profile, target, project, await download(library.profile, project));
}

export async function createRemote(profile: Profile, target: Connection, name: string) {
  const title = forestName(name);
  const files: Tree = new Map([[manifest, json({
    version: storageVersion, id: crypto.randomUUID(), settings: defaultSettings(), resources: [], trees: [], children: [],
  })]]);
  const project = await writeRemote(profile, target, title, files);
  return edit(profile, target, project, files);
}

export async function removeRemote(profile: Profile, project: Project) {
  if (remoteForest(activeRoot())?.project.id === project.id) throw new Error("Close the Forest before deleting it.");
  const answer = await messageBox({
    title: "Delete remote Forest", message: "Permanently delete “" + project.title + "” from remote storage?",
    detail: "Independent clones will remain available.", buttons: ["Delete remote Forest", "Cancel"], defaultId: 1, cancelId: 1,
  });
  if (answer.response !== 0) return;
  await checked(await cloudRequest("projects/" + project.id, { method: "DELETE", headers: match(profile.account.id, project.revision) }));
}
