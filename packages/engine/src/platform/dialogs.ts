import type { Dialog, MessageBoxOptions } from "../host/ports";
import { install, remove } from "./volume";

export function element<K extends keyof HTMLElementTagNameMap>(tag: K, text?: string, className?: string) {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  if (className) node.className = className;
  return node;
}

export function sheet(title: string, className = "", owner: Document = document) {
  const modal = element("dialog", undefined, "db-sheet " + className);
  const heading = element("h2", title);
  heading.id = "sheet-" + crypto.randomUUID();
  modal.setAttribute("aria-labelledby", heading.id);
  const dismiss = element("button", "×", "db-dismiss");
  dismiss.setAttribute("aria-label", "Close");
  dismiss.onclick = () => modal.close();
  const header = element("header");
  header.append(heading, dismiss);
  modal.append(header);
  owner.body.append(modal);
  modal.addEventListener("close", () => modal.remove(), { once: true });
  return modal;
}

export function messageBox(options: MessageBoxOptions, owner?: Document) {
  const modal = sheet(options.title, "", owner);
  const actions = element("footer");
  const cancel = options.cancelId ?? options.buttons.length - 1;
  let response = cancel;
  options.buttons.forEach((name, index) => {
    const button = element("button", name, index === (options.defaultId ?? 0) ? "primary" : "");
    button.onclick = () => { response = index; modal.close(); };
    button.autofocus = index === (options.defaultId ?? 0);
    actions.append(button);
  });
  modal.append(element("strong", options.message));
  if (options.detail) modal.append(element("p", options.detail));
  modal.append(actions);
  modal.showModal();
  options.signal?.addEventListener("abort", () => modal.close(), { once: true });
  return new Promise<{ response: number }>(resolve =>
    modal.addEventListener("close", () => resolve({ response }), { once: true }));
}

export function pickFiles(options: { multiple?: boolean; accept?: string; directory?: boolean } = {}) {
  return new Promise<File[]>(resolve => {
    const input = element("input");
    input.type = "file";
    input.hidden = true;
    input.multiple = !!options.multiple;
    if (options.directory) input.webkitdirectory = true;
    if (options.accept) input.accept = options.accept;
    document.body.append(input);
    function finish() {
      const selected = Array.from(input.files ?? []);
      input.remove();
      resolve(selected);
    }
    input.onchange = finish;
    input.oncancel = finish;
    input.click();
  });
}

export async function stageFiles(files: File[]) {
  const paths: string[] = [];
  try {
    for (const file of files) {
      const root = "/inbox/" + crypto.randomUUID();
      await install(root, new Map([[file.name, file]]));
      paths.push(root + "/" + file.name);
    }
    return paths;
  } catch (error) {
    await releaseFiles(paths);
    throw error;
  }
}

export async function releaseFiles(paths: string[]) {
  const roots = paths.filter(path => path.startsWith("/inbox/")).map(path => path.slice(0, path.lastIndexOf("/")));
  await Promise.allSettled(roots.map(root => remove(root, true)));
}

export const dialogs: Dialog = {
  releaseFiles,
  showMessageBox: (...args) => messageBox(args.length === 2 ? args[1] : args[0]),
  async showOpenDialog(...args) {
    const options = args.length === 2 ? args[1] : args[0];
    let filePaths: string[];
    if (options.properties.includes("openDirectory")) {
      const { chooseLibrary } = await import("./library");
      const root = await chooseLibrary();
      filePaths = root ? [root] : [];
    } else {
      const files = await pickFiles({
        multiple: options.properties.includes("multiSelections"),
        accept: options.filters?.flatMap(filter => filter.extensions.map(extension => "." + extension)).join(","),
      });
      filePaths = await stageFiles(files);
    }
    return { canceled: filePaths.length === 0, filePaths };
  },
};
