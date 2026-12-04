import { visiblePassageText, type DeletionTarget, type NoteRecordV1, type PassageAnchorV1 } from "../../shared/forest-contracts";
import type { ChatSummary } from "../../shared/chat-summary";
import { markdownWithAnchorLabels } from "../../shared/markdown-anchors";
import { chatTitle, type ForestSession } from "../chat/conversation";
import { button, element, iconButton, labelIconButton, setButtonIcon } from "./elements";
import { contextKey } from "./context-menu";

export type ExplorerTarget = DeletionTarget | { kind: "file"; path: string; id?: string; note?: NoteRecordV1; anchor?: PassageAnchorV1 }
  | { kind: "folder"; path: string; folder: HTMLDetailsElement };

interface ExplorerActions {
  open(id: string): void;
  edit(note: NoteRecordV1): void;
  jump(anchor: PassageAnchorV1): void;
  unsupportedFile(path: string): void;
  context(event: MouseEvent, target: ExplorerTarget): void;
}

const visiblePath = (path: string) => path.split("/").every(part => !part.startsWith("_"));

function bindContext(node: HTMLElement, open: (event: MouseEvent) => void) {
  node.addEventListener("contextmenu", open);
  node.addEventListener("keydown", event => {
    if (!contextKey(event) || event.defaultPrevented) return;
    event.preventDefault();
    node.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
  });
}

export function drawForestTree(tree: HTMLElement, session: ForestSession, items: Map<string, HTMLButtonElement>, actions: ExplorerActions) {
  const collapsed = new Set(Array.from(tree.querySelectorAll<HTMLElement>("[data-path]")).filter(node =>
    node instanceof HTMLDetailsElement ? !node.open : node.hidden).map(node => node.dataset.path));
  const focused = Array.from(items).find(([, item]) => item === tree.ownerDocument.activeElement)?.[0];
  const title = element("header", "wb-tree-title");
  title.append(element("h2", undefined, session.name), element("span", "wb-tree-directory", session.directory));
  tree.replaceChildren(title);
  items.clear();
  const folders = new Map<string, HTMLElement>([["", tree]]);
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
    summary.draggable = true;
    summary.dataset.movePath = path;
    summary.dataset.moveKind = "folder";
    bindContext(summary, event => actions.context(event, { kind: "folder", path, folder }));
    const badge = element("span", "wb-kind", "folder");
    badge.setAttribute("aria-hidden", "true");
    summary.append(badge, element("span", "wb-folder-label", part));
    folder.append(summary); parent.append(folder); folders.set(path, folder);
    return folder;
  }
  for (const path of session.folders ?? []) if (visiblePath(path)) folderFor(path);
  function row(id: string, name: string, badge: string, action: () => void, target: ExplorerTarget) {
    const item = button(name, action, "wb-tree-item");
    item.setAttribute("aria-label", name);
    item.prepend(element("span", "wb-kind", badge));
    bindContext(item, event => actions.context(event, target));
    items.set(id, item);
    return item;
  }
  function append(parent: HTMLElement, id: string, item: HTMLButtonElement, children: HTMLElement) {
    const head = element("div", "wb-node-head");
    head.append(item);
    if (!children.childElementCount) { parent.append(head); return; }
    const group = element("div", "wb-tree-node");
    const toggle = iconButton("Expand", "next", () => { children.hidden = !children.hidden; updateToggle(); }, "wb-node-toggle");
    function updateToggle() {
      toggle.setAttribute("aria-expanded", String(!children.hidden));
      labelIconButton(toggle, (children.hidden ? "Expand " : "Collapse ") + item.getAttribute("aria-label"));
      setButtonIcon(toggle, children.hidden ? "next" : "chevron-down");
    }
    children.classList.add("wb-node-children");
    children.dataset.path = id;
    children.hidden = collapsed.has(id);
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
    const label = note.title || markdownWithAnchorLabels(note.body);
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
    if (chat.bookmarked) item.append(element("span", "wb-tree-bookmark", "★"));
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
      { kind: "file", id: file.resourceId, path: file.relativePath, anchor: file.anchor });
    item.classList.add("wb-" + file.kind);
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
  const imagePaths = new Set(userImages.map(file => file.relativePath.toLowerCase()));
  for (const file of userImages.sort((a, b) => a.relativePath.localeCompare(b.relativePath))) {
    if (!visiblePath(file.relativePath) && !indexedParents.has(file.id)) continue;
    const parts = file.relativePath.split("/");
    const name = parts.pop()!;
    const item = row(file.id, file.title || name, "Image", () => actions.open(file.id),
      { kind: "file", id: file.id, path: file.relativePath, anchor: file.anchor });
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
      { kind: "file", id: file.id, path: file.relativePath, anchor: file.anchor });
    addFile(file.id, name, item, file.parent?.id);
  }
  for (const { folder, row } of rootRows) appendAnnotation(folderFor(folder), row);
  for (const path of session.otherFiles ?? []) {
    if (!visiblePath(path) || imagePaths.has(path.toLowerCase())) continue;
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
  if (focused) items.get(focused)?.focus();
}

type MoveKind = "file" | "folder" | "chat";

export function explorerMoves(explorer: HTMLElement, move: (path: string, folder: string, kind: MoveKind) => void) {
  let drag: { path: string; kind: MoveKind; parent: string } | undefined;
  let highlighted: HTMLElement | undefined;
  function highlight(target?: HTMLElement) {
    highlighted?.removeAttribute("data-drop-target");
    highlighted = target;
    highlighted?.setAttribute("data-drop-target", "");
  }
  function destination(event: DragEvent) {
    if (!drag || !(event.target instanceof Element)) return;
    const target = event.target.closest<HTMLElement>("[data-folder-path]") ?? explorer;
    const path = target.dataset.folderPath ?? "";
    const source = drag.path.toLowerCase();
    const folder = path.toLowerCase();
    if (drag.parent.toLowerCase() === folder || drag.kind === "folder" && (folder === source || folder.startsWith(source + "/"))) return;
    return { target, path };
  }
  explorer.addEventListener("dragstart", event => {
    const row = event.target instanceof Element ? event.target.closest<HTMLElement>("[data-move-kind]") : null;
    const kind = row?.dataset.moveKind, path = row?.dataset.movePath;
    if (!path || (kind !== "file" && kind !== "folder" && kind !== "chat") || !event.dataTransfer) return;
    drag = { path, kind, parent: kind === "chat" ? row?.dataset.moveFolder ?? "" : path.split("/").slice(0, -1).join("/") };
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData("application/x-drawbridge-explorer-item", path);
  });
  explorer.addEventListener("dragover", event => {
    const candidate = destination(event);
    highlight(candidate?.target);
    if (!candidate || !event.dataTransfer) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
  });
  explorer.addEventListener("dragleave", event => {
    if (!(event.relatedTarget instanceof Node) || !explorer.contains(event.relatedTarget)) highlight();
  });
  explorer.addEventListener("drop", event => {
    const candidate = destination(event);
    if (drag) event.preventDefault();
    if (drag && candidate) move(drag.path, candidate.path, drag.kind);
    drag = undefined;
    highlight();
  });
  explorer.addEventListener("dragend", () => { drag = undefined; highlight(); });
}
