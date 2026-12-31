import { visiblePassageText, type DeletionTarget, type NoteRecordV1, type PassageAnchorV1 } from "../../shared/forest-contracts";
import { chatTitle, type ChatSummary } from "../../shared/chat-summary";
import { markdownWithoutTags } from "../../shared/markdown-anchors";
import type { ForestSession } from "../../shared/host-contracts";
import { workspaceLabel } from "../../shared/workspace-location";
import { button, element, iconButton, labelIconButton, setButtonIcon } from "./elements";
import { contextKey } from "./context-menu";
import { eventElement } from "./selection";

export type ExplorerTarget = DeletionTarget | { kind: "file"; path: string; id?: string; note?: NoteRecordV1 }
  | { kind: "folder"; path: string; folder: HTMLDetailsElement };

interface ExplorerActions {
  openDirectory(): void;
  open(id: string): void;
  edit(note: NoteRecordV1): void;
  jump(anchor: PassageAnchorV1): void;
  unsupportedFile(path: string): void;
  context(event: MouseEvent, target: ExplorerTarget, trigger?: HTMLElement): void;
}

const visiblePath = (path: string) => path.split("/").every(part => !part.startsWith("_"));

function isNode(target: EventTarget | null): target is Node {
  return target !== null && "nodeType" in target && typeof target.nodeType === "number";
}

function bindContext(node: HTMLElement, open: (event: MouseEvent) => void) {
  node.addEventListener("contextmenu", open);
  node.addEventListener("keydown", event => {
    if (!contextKey(event) || event.defaultPrevented) return;
    event.preventDefault();
    event.target?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
  });
}

export function drawForestTree(tree: HTMLElement, session: ForestSession, items: Map<string, HTMLButtonElement>, actions: ExplorerActions,
  selectionTargets?: Map<string, ExplorerTarget>, expanded?: ReadonlySet<string>) {
  const collapsed = new Set(Array.from(tree.querySelectorAll<HTMLElement>("[data-path]")).filter(node =>
    node.localName === "details" ? !node.hasAttribute("open") : node.hidden).map(node => node.dataset.path));
  const focused = tree.ownerDocument.activeElement?.getAttribute("data-explorer-focus");
  const title = element("header", "wb-tree-title");
  const heading = element("h2", undefined, session.name);
  heading.title = session.name;
  // Ellipsize the start visually, keeping the complete path selectable and in its original order.
  const directory = element("span", "wb-tree-directory");
  const mounted = session.directory.startsWith("/mounts/");
  const description = session.location.kind === "remote" ? "Remote · " + workspaceLabel(session.location)
    : mounted ? "Local folder" : "Local · On this device";
  const location = element("bdi", undefined, description);
  location.dir = "ltr";
  directory.append(location);
  directory.title = description + "\nCtrl+click or press Enter to " + (mounted ? "open the Forest folder" : "export a Forest ZIP");
  directory.tabIndex = 0;
  directory.setAttribute("role", "link");
  directory.addEventListener("click", event => {
    if (event.ctrlKey || event.metaKey) actions.openDirectory();
  });
  directory.addEventListener("keydown", event => {
    if (event.key !== "Enter" || event.repeat) return;
    event.preventDefault();
    actions.openDirectory();
  });
  title.append(heading, directory);
  tree.replaceChildren(title);
  items.clear();
  selectionTargets?.clear();
  const folders = new Map<string, HTMLElement>([["", tree]]);
  const targets = new WeakMap<HTMLButtonElement, ExplorerTarget>();
  const available = new Set(session.availableResourceIds);
  function folderFor(path: string): HTMLElement {
    const existing = folders.get(path);
    if (existing) return existing;
    const segments = path.split("/");
    const part = segments.pop()!;
    const parent = folderFor(segments.join("/"));
    const folder = element("details", "wb-folder");
    folder.dataset.path = folder.dataset.folderPath = path;
    folder.open = !collapsed.has(path);
    const summary = element("summary");
    summary.dataset.explorerFocus = "folder:" + path;
    selectionTargets?.set(summary.dataset.explorerFocus, { kind: "folder", path, folder });
    summary.setAttribute("aria-description", "Folder");
    summary.title = path;
    summary.draggable = true;
    summary.dataset.movePath = path;
    summary.dataset.moveKind = "folder";
    summary.dataset.batchKind = "folder";
    summary.dataset.batchPath = path;
    bindContext(summary, event => actions.context(event, { kind: "folder", path, folder }));
    summary.append(typeBadge("folder"), element("span", "wb-folder-label", part));
    const contents = element("div", "wb-folder-contents");
    folder.append(summary, contents);
    parent.append(folder);
    folders.set(path, contents);
    return contents;
  }
  for (const path of session.folders ?? []) if (visiblePath(path)) folderFor(path);
  function row(id: string, name: string, badge: string, action: () => void, target: ExplorerTarget) {
    const item = button("", action, "wb-tree-item");
    item.dataset.explorerFocus = "node:" + id;
    selectionTargets?.set(item.dataset.explorerFocus, target);
    item.setAttribute("aria-label", name);
    item.dataset.description = badge === "MD" ? "Markdown document" : badge;
    const label = element("span", "wb-tree-label", name);
    label.title = name;
    item.append(typeBadge(badge), label);
    targets.set(item, target);
    if (target.kind === "file" && !target.note) {
      item.dataset.batchKind = "file";
      item.dataset.batchPath = target.path;
      if (target.id) item.dataset.batchId = target.id;
    }
    items.set(id, item);
    return item;
  }
  function append(parent: HTMLElement, id: string, item: HTMLButtonElement, children: HTMLElement) {
    const head = element("div", "wb-node-head");
    head.append(item);
    const target = targets.get(item)!;
    bindContext(head, event => {
      const control = eventElement(event.target)?.closest("button");
      actions.context(event, target, control ?? item);
    });
    if (!children.childElementCount) { parent.append(head); return; }
    const group = element("div", "wb-tree-node");
    const toggle = iconButton("Expand", "next", () => { children.hidden = !children.hidden; updateToggle(); }, "wb-node-toggle");
    function updateToggle() {
      toggle.setAttribute("aria-expanded", String(!children.hidden));
      labelIconButton(toggle, (children.hidden ? "Expand " : "Collapse ") + item.getAttribute("aria-label"));
      setButtonIcon(toggle, children.hidden ? "next" : "chevron-down");
    }
    toggle.dataset.explorerFocus = "toggle:" + id;
    children.classList.add("wb-node-children");
    children.dataset.path = id;
    children.hidden = expanded ? !expanded.has(id) : collapsed.has(id);
    updateToggle();
    head.prepend(toggle); group.append(head, children); parent.append(group);
  }
  const attached = new Map<string, ChatSummary[]>();
  const indexedParents = new Map<string, string>();
  for (const [parent, children] of Object.entries(session.links ?? {})) {
    for (const child of children) indexedParents.set(child.id, parent);
  }
  const standalone: ChatSummary[] = [];
  for (const chat of session.chats) {
    if (chat.location.kind === "standalone") { standalone.push(chat); continue; }
    const owner = indexedParents.get(chat.id) ?? (chat.location.kind === "branch" ? chat.location.chatId : chat.location.resourceId);
    const entries = attached.get(owner) ?? [];
    entries.push(chat); attached.set(owner, entries);
  }
  type Annotation = { id: string; item: HTMLButtonElement; linkedNote?: true };
  const annotations = new Map<string, Annotation[]>();
  const linkedNotes = new Map<string, Annotation>();
  function addAnnotation(owner: string, annotation: Annotation) {
    const entries = annotations.get(owner) ?? [];
    entries.push(annotation); annotations.set(owner, entries);
  }
  for (const note of session.notes ?? []) {
    const label = note.title || markdownWithoutTags(note.body).text;
    const item = note.relativePath
      ? row(note.id, label, "MD", () => actions.open(note.id), { kind: "file", id: note.id, path: note.relativePath, note })
      : row(note.id, label, "MD", () => actions.edit(note), { kind: "note", id: note.id });
    item.setAttribute("aria-label", "Markdown document · " + label);
    const annotation: Annotation = { id: note.id, item };
    if (note.relativePath) {
      item.disabled = !available.has(note.id);
      item.title = note.relativePath + (item.disabled ? " (missing)" : "");
      annotation.linkedNote = true;
      linkedNotes.set(note.id, annotation);
    }
    const owner = indexedParents.get(note.id) ?? note.parent?.id ??
      (note.anchor && ("source" in note.anchor ? note.anchor.source.resourceId : note.anchor.chatId));
    if (owner) addAnnotation(owner, annotation);
  }
  for (const mark of session.anchors ?? []) {
    const anchor = mark.anchor;
    const label = "text" in anchor ? visiblePassageText(anchor.text) : anchor.kind === "pdf-region" ? "Page " + (anchor.pageIndex+1) + " region" : "Whole answer";
    const item = row(mark.id, label, "highlight", () => actions.jump(anchor), {kind:"highlight", id:mark.id});
    item.setAttribute("aria-label", "Highlight · " + label);
    addAnnotation("source" in anchor ? anchor.source.resourceId : anchor.chatId, { id: mark.id, item });
  }
  const seen = new Set<string>();
  function appendAnnotation(parent: HTMLElement, { id, item, linkedNote }: Annotation) {
    if (!linkedNote) { append(parent, id, item, element("div")); return; }
    if (seen.has(id)) return;
    seen.add(id);
    append(parent, id, item, childrenOf(id));
  }
  function childrenOf(id: string) {
    const container = element("div");
    for (const child of attached.get(id) ?? []) addChat(container, child);
    for (const annotation of annotations.get(id) ?? []) appendAnnotation(container, annotation);
    return container;
  }
  function addChat(parent: HTMLElement, chat: ChatSummary) {
    if (seen.has(chat.id)) return;
    seen.add(chat.id);
    const badge = chat.reference?.anchor ? "anchored" : chat.location.kind === "standalone" ? "chat" : "unanchored";
    const item = row(chat.id, chatTitle(chat), badge, () => actions.open(chat.id), {kind:"conversation", id:chat.id});
    const type = badge === "chat" ? "Standalone conversation" : badge === "unanchored" ? "Unanchored conversation" : "Anchored conversation";
    item.dataset.description = chat.bookmarked ? type + ". Bookmarked." : type + ".";
    if (chat.location.kind === "standalone") {
      item.draggable = true;
      item.dataset.moveKind = "chat";
      item.dataset.movePath = chat.id;
      item.dataset.moveFolder = chat.location.folder;
    }
    if (chat.bookmarked) {
      const bookmark = element("span", "wb-tree-bookmark", "★");
      bookmark.setAttribute("aria-hidden", "true");
      item.append(bookmark);
    }
    append(parent, chat.id, item, childrenOf(chat.id));
  }
  const rootRows: { folder: string; row: Annotation }[] = [];
  const linkedFiles: Annotation[] = [];
  function addFile(id: string, relativePath: string, item: HTMLButtonElement, declaredParent?: string) {
    const owner = indexedParents.get(id) ?? declaredParent;
    const row = { id, item, linkedNote: true as const };
    if (owner) {
      addAnnotation(owner, row);
      linkedFiles.push(row);
    } else rootRows.push({ folder: relativePath.split("/").slice(0, -1).join("/"), row });
  }
  for (const file of session.forest.resources.toSorted((a,b) => a.relativePath.localeCompare(b.relativePath))) {
    if (linkedNotes.has(file.resourceId)) continue;
    if (file.deleted) {
      for (const annotation of annotations.get(file.resourceId) ?? []) appendAnnotation(tree, annotation);
      continue;
    }
    if (!visiblePath(file.relativePath) && !indexedParents.has(file.resourceId)) continue;
    const parts = file.relativePath.split("/");
    const item = row(file.resourceId, file.title || parts.at(-1)!, file.kind === "pdf" ? "PDF" : "MD", () => actions.open(file.resourceId),
      { kind: "file", id: file.resourceId, path: file.relativePath });
    item.disabled = !available.has(file.resourceId);
    if (!item.disabled) {
      item.draggable = true;
      item.dataset.movePath = file.relativePath;
      item.dataset.moveKind = "file";
    }
    item.title = file.relativePath + (item.disabled ? " (missing)" : "");
    addFile(file.resourceId, file.relativePath, item, file.parent?.id);
  }
  const images = session.images ?? [];
  const userImages = images.filter(file => file.storage === "user");
  const imagePaths = new Set<string>(userImages.map(file => file.relativePath));
  for (const file of userImages.sort((a, b) => a.relativePath.localeCompare(b.relativePath))) {
    if (!visiblePath(file.relativePath) && !indexedParents.has(file.id)) continue;
    const parts = file.relativePath.split("/");
    const name = parts.pop()!;
    const item = row(file.id, file.title || name, "Image", () => actions.open(file.id),
      { kind: "file", id: file.id, path: file.relativePath });
    item.draggable = true;
    item.dataset.movePath = file.relativePath;
    item.dataset.moveKind = "file";
    item.title = file.relativePath;
    addFile(file.id, file.relativePath, item, file.parent?.id);
  }
  for (const file of images) {
    if (file.storage !== "managed") continue;
    const name = file.title || "Image capture " + file.id.slice(0, 8);
    const item = row(file.id, name, "Image", () => actions.open(file.id),
      { kind: "file", id: file.id, path: file.relativePath });
    addFile(file.id, name, item, file.parent?.id);
  }
  for (const { folder, row } of rootRows) appendAnnotation(folderFor(folder), row);
  for (const path of session.otherFiles ?? []) {
    if (!visiblePath(path) || imagePaths.has(path)) continue;
    const parts = path.split("/");
    const name = parts.pop()!;
    const id = "file:" + path;
    const extension = name.lastIndexOf(".");
    const badge = extension > 0 ? name.slice(extension + 1).toLowerCase() : "file";
    const item = row(id, name, badge, () => actions.unsupportedFile(path), { kind: "file", path });
    item.draggable = true;
    item.dataset.movePath = path;
    item.dataset.moveKind = "file";
    item.title = path;
    append(folderFor(parts.join("/")), id, item, element("div"));
  }
  for (const chat of standalone) {
    if (chat.location.kind === "standalone") addChat(folders.get(chat.location.folder) ?? tree, chat);
  }
  for (const chat of session.chats) if (!seen.has(chat.id)) addChat(tree, chat);
  for (const note of linkedNotes.values()) appendAnnotation(tree, note);
  for (const file of linkedFiles) appendAnnotation(tree, file);
  if (tree.childElementCount === 1) {
    const empty = element("div", "wb-explorer-empty");
    empty.append(element("strong", undefined, "This Forest is empty."),
      element("p", undefined, "Right-click or press Shift+F10 in Explorer to add a file or folder."));
    tree.append(empty);
  }
  if (focused) {
    const replacement = tree.querySelector<HTMLElement>('[data-explorer-focus="' + CSS.escape(focused) + '"]');
    (replacement ?? tree.parentElement)?.focus();
  }
}

const kindIcons = new Map([
  ["PDF", "file"], ["MD", "markdown"], ["Image", "image"], ["folder", "folder"], ["highlight", "highlighter"],
  ["chat", "message"], ["anchored", "discussion"], ["unanchored", "discussion"],
]);

function typeBadge(type: string) {
  const badge = element("span", "wb-kind", type);
  const icon = kindIcons.get(type);
  if (icon) {
    setButtonIcon(badge, icon);
    badge.append(element("span", "wb-kind-name", type));
  }
  badge.setAttribute("aria-hidden", "true");
  badge.title = type;
  badge.dataset.type = type.toLowerCase();
  return badge;
}

type MoveKind = "file" | "folder" | "chat";
export type ExplorerMove = { path: string; kind: MoveKind; parent: string };

export function selectedMoves(rows: HTMLElement[]): ExplorerMove[] | undefined {
  const entries: ExplorerMove[] = [];
  for (const { dataset } of rows) {
    const { moveKind: kind, movePath: path, moveFolder } = dataset;
    if (!path || (kind !== "file" && kind !== "folder" && kind !== "chat")) return;
    entries.push({ path, kind, parent: kind === "chat" ? moveFolder ?? "" : path.split("/").slice(0, -1).join("/") });
  }
  return entries.filter(entry => !entries.some(parent => parent.kind === "folder" &&
    (entry.parent === parent.path || entry.parent.startsWith(parent.path + "/"))));
}

export function validMoveDestination(entries: ExplorerMove[], folder: string) {
  return entries.some(entry => entry.parent !== folder) && !entries.some(entry => entry.kind === "folder" &&
    (folder === entry.path || folder.startsWith(entry.path + "/")));
}

export function explorerMoves(explorer: HTMLElement, move: (entries: ExplorerMove[], folder: string) => void,
  selection: (row: HTMLElement) => HTMLElement[] | undefined, invalidSelection: () => void,
  importFiles: (folder: string, files: File[]) => void) {
  let drag: ExplorerMove[] | undefined;
  let highlighted: HTMLElement | undefined;
  function highlight(target?: HTMLElement) {
    highlighted?.removeAttribute("data-drop-target");
    highlighted = target;
    highlighted?.setAttribute("data-drop-target", "");
  }
  function destination(event: DragEvent) {
    const sourceElement = eventElement(event.target);
    if (!drag || !sourceElement) return;
    const target = sourceElement.closest<HTMLElement>("[data-folder-path]") ?? explorer;
    const path = target.dataset.folderPath ?? "";
    if (!validMoveDestination(drag, path)) return;
    return { target, path };
  }
  explorer.addEventListener("dragstart", event => {
    const row = eventElement(event.target)?.closest<HTMLElement>("[data-move-kind]");
    const kind = row?.dataset.moveKind, path = row?.dataset.movePath;
    if (!path || (kind !== "file" && kind !== "folder" && kind !== "chat") || !event.dataTransfer) return;
    drag = selectedMoves(selection(row!) ?? [row!]);
    if (!drag?.length) {
      event.preventDefault();
      invalidSelection();
      return;
    }
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData("application/x-drawbridge-explorer-item", path);
  });
  explorer.addEventListener("dragover", event => {
    if (!drag && event.dataTransfer?.types.includes("Files")) {
      const target = eventElement(event.target)?.closest<HTMLElement>("[data-folder-path]") ?? explorer;
      highlight(target);
      event.preventDefault();
      event.dataTransfer.dropEffect = "copy";
      return;
    }
    const candidate = destination(event);
    highlight(candidate?.target);
    if (!candidate || !event.dataTransfer) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
  });
  explorer.addEventListener("dragleave", event => {
    if (!isNode(event.relatedTarget) || !explorer.contains(event.relatedTarget)) highlight();
  });
  explorer.addEventListener("drop", event => {
    if (!drag && event.dataTransfer?.types.includes("Files")) {
      event.preventDefault();
      const target = eventElement(event.target)?.closest<HTMLElement>("[data-folder-path]");
      importFiles(target?.dataset.folderPath ?? "", Array.from(event.dataTransfer.files));
      highlight();
      return;
    }
    const candidate = destination(event);
    if (drag) event.preventDefault();
    if (drag && candidate) move(drag, candidate.path);
    drag = undefined;
    highlight();
  });
  explorer.addEventListener("dragend", () => { drag = undefined; highlight(); });
}
