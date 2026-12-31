import { basename } from "node:path";
import type { Connection, Library, Profile, Project } from "../../../cloud/src/index";
import { unpackLibrary } from "./archives";
import { checked, cloudJSON, cloudRequest } from "./cloud";
import { database } from "./database";
import { messageBox } from "./dialogs";
import { activeRoot, createLibrary, forestArchive, openLibrary } from "./library";

interface Binding { id: string; revision: number }
const bindingKey = (owner: string, root: string) => "cloud:" + owner + ":" + root;
const match = (revision: number) => ({ "If-Match": '"' + revision + '"' });

export function size(bytes: number) {
  if (bytes < 1024) return bytes + " B";
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + " KiB";
  return (bytes / (1024 * 1024)).toLocaleString(undefined, { maximumFractionDigits: 1 }) + " MiB";
}
export async function cloudLibrary(profile: Profile) {
  const root = activeRoot();
  const library = await cloudJSON<Library>("library");
  const binding = root && await (await database()).get("settings", bindingKey(profile.account.id, root)) as Binding | undefined;
  const project = binding ? library.projects.find(p => p.id === binding.id) : undefined;
  const current = root ? { root, title: basename(root), project, revision: binding ? binding.revision : undefined } : undefined;
  return { ...library, current, profile };
}
export type CloudLibrary = Awaited<ReturnType<typeof cloudLibrary>>;

async function bind(owner: string, root: string, project: Project) {
  await (await database()).put("settings", { id: project.id, revision: project.revision }, bindingKey(owner, root));
}

export async function upload(library: CloudLibrary, target: Connection, update: boolean) {
  const { current, profile } = library;
  if (!current || current.root !== activeRoot()) throw new Error("Refresh Cloud to save the active Forest.");
  const { root, title, revision } = current;
  const previous = update ? current.project : undefined;
  if (update && (!previous || revision !== previous.revision)) throw new Error("Open the latest revision or save a new copy.");
  const action = previous ? "Update cloud copy" : "Save cloud copy";
  const { response } = await messageBox({
    title: action, message: "Upload “" + title + "” to " + target.label + "?",
    detail: "Drawbridge will send all files in this Forest, including hidden files, notes, Conversations and research metadata, through its server. The local Provider traffic folder stays on this device." +
      (previous ? "\nThis replaces cloud revision " + revision + "." : ""),
    buttons: [action, "Cancel"], cancelId: 1, defaultId: 1,
  });
  if (response !== 0) return;
  if (root !== activeRoot()) throw new Error("The active Forest changed. Refresh and try again.");
  const data = await forestArchive(root, { cloud: true });
  if (data.size > profile.uploadLimit) throw new Error("This Forest exceeds the " + size(profile.uploadLimit) + " upload limit.");
  const path = previous ? "projects/" + previous.id :
    "connections/" + target.id + "/projects?title=" + encodeURIComponent(title);
  const result = await checked(await cloudRequest(path, {
    method: previous ? "PUT" : "POST",
    headers: { "Content-Type": "application/zip", ...(previous && match(previous.revision)), "X-Drawbridge-Account": profile.account.id },
    body: data,
  }));
  const project = await result.json() as Project;
  await bind(profile.account.id, root, project);
  return project;
}

export async function restore(profile: Profile, project: Project) {
  const response = await checked(await cloudRequest("projects/" + project.id, {
    headers: { ...match(project.revision), "X-Drawbridge-Account": profile.account.id },
  }));
  const files = await unpackLibrary(await response.blob());
  if (!files.has(".meta/forest.json")) throw new Error("The cloud copy is missing Forest metadata.");
  const root = await createLibrary(project.title, files);
  await bind(profile.account.id, root, project);
  openLibrary(root);
}

export async function removeCloudCopy(project: Project) {
  const answer = await messageBox({
    title: "Delete cloud copy", message: "Permanently delete “" + project.title + "” from cloud storage?",
    detail: "Local copies will remain on your devices.", buttons: ["Delete cloud copy", "Cancel"], defaultId: 1, cancelId: 1,
  });
  if (answer.response !== 0) return;
  await checked(await cloudRequest("projects/" + project.id, { method: "DELETE", headers: match(project.revision) }));
}
