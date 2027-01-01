import workspaceLocations from "../../configs/workspace-locations.json" with { type: "json" };
import { basename } from "node:path";
import { invoke } from "@tauri-apps/api/core";
import { database } from "./database";
import { archiveLimit, checkForestFormat, packLibrary, unpackLibrary, validatePath, type Tree } from "./archives";
import { desktop, disk, mounted, type NativeRoot } from "./runtime";
import { getEntry, install, reload, snapshot } from "./volume";
import { mkdir } from "./files";
import { element, pickFiles, sheet } from "./dialogs";
import { save } from "../host/ipc/workspace-flush";

let currentRoot: string | undefined;

export function activeRoot() { return currentRoot; }
export function activateRoot(path?: string) {
  currentRoot = path;
  const button = document.querySelector<HTMLButtonElement>("#export-forest");
  if (button) button.hidden = !path;
  window.dispatchEvent(new Event(path ? "drawbridge:forest-opened" : "drawbridge:forest-closed"));
}

export function forestName(title: string) {
  const name = title.trim();
  if (!name || name.length > 160 || /[\\/:<>"|?*\x00-\x1f]/.test(name) || name === "." || name === "..") {
    throw new Error("Enter a Forest name without slashes or reserved characters.");
  }
  return name;
}

// Different IDs protect the data. Distinct names also let people tell their
// clones apart in the destination's Forest picker.
export function cloneName(title: string, names: string[]) {
  const key = (name: string) => name.normalize("NFC").toLowerCase();
  const used = new Set(names.map(key));
  let candidate = title;
  for (let n = 2; used.has(key(candidate)); n++) {
    const suffix = " (" + n + ")";
    const stem = title.slice(0, 160 - suffix.length).replace(/[\uD800-\uDBFF]$/, "").trimEnd();
    candidate = stem + suffix;
  }
  return candidate;
}

export async function createLocalClone(title: string, files: Tree) {
  const name = cloneName(title, (await listLibraries()).map(path => basename(path)));
  await createLibrary(name, files);
  return name;
}

async function createLibrary(title: string, files: Tree) {
  const name = forestName(title);
  const parent = "/libraries/" + crypto.randomUUID();
  await mkdir(parent);
  const root = parent + "/" + name;
  await install(root, files);
  return root;
}

export async function initializeLibrary() {
  await reload();
  await mkdir("/samples/examples", { recursive: true });
}

export async function ensureSample(name: keyof typeof workspaceLocations.examples) {
  const root = "/samples/" + workspaceLocations.examples[name].destination;
  try { getEntry(root); return; } catch { /* The seed has not been loaded yet. */ }
  const response = await fetch("/runtime/" + name + ".zip");
  if (!response.ok) throw new Error("Could not load the bundled example.");
  await install(root, await unpackLibrary(await response.blob()));
}

export async function forestFiles(root: string, options: { cloud?: boolean } = {}) {
  if (!await save()) throw new Error("Save changes before exporting the Forest.");
  const excluded = (path: string) => options.cloud && /^\.meta\/provider-traffic(\/|$)/i.test(path);
  if (mounted(root)) {
    const { readdir, readFile } = await import("./files");
    const files: Tree = new Map();
    let size = 0;
    async function visit(folder: string) {
      const children = await readdir(root + (folder ? "/" + folder : ""), { withFileTypes: true });
      for (const child of children) {
        if (typeof child === "string") continue;
        const path = folder ? folder + "/" + child.name : child.name;
        validatePath(path);
        if (excluded(path)) continue;
        if (child.isDirectory()) { files.set(path, undefined); await visit(path); }
        else if (child.isFile()) {
          const info = await disk<{ size: number; nlink: number }>("stat", root + "/" + path);
          size += info.size;
          if (info.nlink !== 1 || size > archiveLimit) throw new Error("Linked files or more than 512 MiB cannot be exported.");
          const bytes = await readFile(root + "/" + path);
          if (typeof bytes !== "string") files.set(path, new Blob([new Uint8Array(bytes)]));
        } else throw new Error("Linked files cannot be exported.");
      }
    }
    await visit("");
    return files;
  }
  const files = await snapshot(root);
  if (options.cloud) for (const name of files.keys()) if (excluded(name)) files.delete(name);
  return files;
}

export async function exportLibrary(root: string) {
  const blob = await packLibrary(await forestFiles(root));
  await window.drawbridgeStartup!.exportFile(new Uint8Array(await blob.arrayBuffer()), basename(root) + ".zip");
}

async function importZip() {
  const [file] = await pickFiles({ accept: ".zip,application/zip" });
  if (!file) return;
  return createLibrary(file.name.replace(/\.zip$/i, ""), await unpackLibrary(file));
}

async function importFolder() {
  const selected = await pickFiles({ directory: true, multiple: true });
  if (!selected.length) return;
  const files: Tree = new Map();
  const title = selected[0].webkitRelativePath.split("/")[0];
  for (const file of selected) {
    const path = validatePath(file.webkitRelativePath.slice(title.length + 1));
    if (!file.webkitRelativePath.startsWith(title + "/") || files.has(path)) throw new Error("Invalid folder contents.");
    files.set(path, file);
  }
  await checkForestFormat(files);
  return createLibrary(title, files);
}

async function openFolder() {
  const root = await invoke<NativeRoot | null>("choose_forest_folder");
  if (root) return "/mounts/" + root.id + "/" + root.name;
}

async function listLibraries() {
  const db = await database();
  const paths = await db.getAllKeys("entries", IDBKeyRange.bound("/libraries/", "/libraries0", false, true));
  return paths.filter(path => path.split("/").length === 4)
    .sort((a, b) => basename(a).localeCompare(basename(b)));
}

let requestedRoot: string | undefined;
let opening: ReturnType<typeof Promise.withResolvers<boolean>> | undefined;
export function openLibrary(root: string) {
  const button = document.querySelector<HTMLButtonElement>("#choose-folder");
  if (opening || !button || button.disabled) throw new Error("Wait for the current Forest to finish opening.");
  requestedRoot = root;
  const request = opening = Promise.withResolvers<boolean>();
  button.click();
  return request.promise;
}

export function finishOpening(opened: boolean) {
  opening?.resolve(opened);
  opening = undefined;
  requestedRoot = undefined;
}

function newForestForm(submit: (name: string, location: "local" | "remote") => void) {
  const form = element("form");
  const locations = element("fieldset", "", "db-forest-location");
  locations.append(element("legend", "New Forest"));
  function option(value: "local" | "remote", title: string, detail: string) {
    const label = element("label");
    const radio = element("input");
    radio.type = "radio";
    radio.name = "location";
    radio.value = value;
    radio.checked = value === "local";
    const text = element("span", title);
    text.append(element("small", detail));
    label.append(radio, text);
    locations.append(label);
    return radio;
  }
  option("local", "Local", "On this device");
  const remote = option("remote", "Cloud", "Sign-in required");
  const input = element("input");
  input.placeholder = "New Forest name";
  input.setAttribute("aria-label", input.placeholder);
  input.maxLength = 160;
  input.required = true;
  const button = element("button", "Create Forest", "primary");
  locations.onchange = () => { button.textContent = remote.checked ? "Continue to Cloud" : "Create Forest"; };
  form.onsubmit = event => {
    event.preventDefault();
    submit(input.value, remote.checked ? "remote" : "local");
  };
  form.append(locations, input, button);
  return form;
}

export async function chooseLibrary() {
  if (requestedRoot) {
    const root = requestedRoot;
    requestedRoot = undefined;
    return root;
  }
  const modal = sheet("Open forest", "db-library");
  const alert = element("p", "", "db-alert");
  alert.role = "alert";
  const actions = element("section", "", "db-library-actions");
  modal.append(actions);
  let result: string | undefined;
  let busy = false;
  const choose = async (operation: () => Promise<string | undefined>) => {
    if (busy) return;
    busy = true;
    modal.setAttribute("aria-busy", "true");
    alert.textContent = "";
    try {
      const root = await operation();
      if (root && modal.open) { result = root; modal.close(); }
    } catch (error) { alert.textContent = error instanceof Error ? error.message : String(error); }
    finally { modal.removeAttribute("aria-busy"); busy = false; }
  };
  function action(label: string, operation: () => Promise<string | undefined>, parent = actions) {
    const button = element("button", label);
    button.onclick = () => void choose(operation);
    parent.append(button);
    return button;
  }

  if (desktop) action("Open folder on disk", openFolder).className = "primary";
  action("Import Forest ZIP", importZip);
  action("Import folder copy", importFolder);
  function openCloud(newForest?: string) {
    modal.close();
    window.dispatchEvent(new CustomEvent("drawbridge:cloud", { detail: { newForest } }));
    return undefined;
  }
  action("Open remote Forests", async () => openCloud());
  modal.append(element("p", "Imports stay on this device. Use ZIP to include hidden .meta files with conversations, notes and links."));
  modal.append(newForestForm((name, location) => {
    void choose(async () => location === "remote" ? openCloud(forestName(name)) : createLibrary(name, new Map()));
  }), alert);
  const list = element("section", "", "db-library-list");
  const roots = await listLibraries();
  if (roots.length) {
    modal.append(element("h3", "Local Forests on this device"), list);
    for (const path of roots) {
      const button = action(basename(path), async () => {
        if (path !== currentRoot) await reload(path);
        return path;
      }, list);
      if (path === currentRoot) button.setAttribute("aria-current", "true");
    }
  }
  modal.showModal();
  await new Promise<void>(resolve => modal.addEventListener("close", () => resolve(), { once: true }));
  return result;
}
