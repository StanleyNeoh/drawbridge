import { visiblePassageText, type DeletionTarget, type NoteRecordV1, type PassageAnchorV1 } from "../../shared/forest-contracts";
import type { ChatSummary } from "../../shared/chat-summary";
import { chatTitle, type ForestSession } from "../chat/conversation";
import { button, element, labelIconButton } from "./elements";
import { contextKey } from "./context-menu";

export type ExplorerTarget = DeletionTarget | { kind: "file"; path: string; id?: string } | { kind: "folder"; path: string; folder: HTMLDetailsElement };

interface ExplorerActions {
  open(id: string): void;
  edit(note: NoteRecordV1): void;
  jump(anchor: PassageAnchorV1): void;
  unsupportedFile(path: string): void;
  context(event: MouseEvent, target: ExplorerTarget): void;
}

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
  for (const path of session.folders ?? []) folderFor(path);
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
    const toggle = button("", () => { children.hidden = !children.hidden; updateToggle(); }, "wb-node-toggle");
    function updateToggle() {
      toggle.setAttribute("aria-expanded", String(!children.hidden));
      labelIconButton(toggle, (children.hidden ? "Expand " : "Collapse ") + item.getAttribute("aria-label"));
      toggle.textContent = children.hidden ? "▸" : "▾";
    }
    children.classList.add("wb-node-children");
    children.dataset.path = id;
    children.hidden = collapsed.has(id);
    updateToggle();
    head.prepend(toggle); group.append(head, children); parent.append(group);
  }
  const attached = new Map<string, ChatSummary[]>();
  const standalone: ChatSummary[] = [];
  for (const chat of session.chats) {
    if (chat.location.kind === "standalone") { standalone.push(chat); continue; }
    const owner = chat.location.kind === "branch" ? chat.location.chatId : chat.location.resourceId;
    const entries = attached.get(owner) ?? [];
    entries.push(chat); attached.set(owner, entries);
  }
  const annotations = new Map<string, HTMLButtonElement[]>();
  function addAnnotation(anchor: PassageAnchorV1, item: HTMLButtonElement) {
    const owner = "source" in anchor ? anchor.source.resourceId : anchor.chatId;
    const entries = annotations.get(owner) ?? [];
    entries.push(item); annotations.set(owner, entries);
  }
  for (const note of session.notes ?? []) {
    const label = note.title || note.body;
    const item = row(note.id, label, "note", () => actions.edit(note), {kind:"note", id:note.id});
    item.setAttribute("aria-label", "Note · " + label);
    addAnnotation(note.anchor, item);
  }
  for (const mark of session.anchors ?? []) {
    const anchor = mark.anchor;
    const label = "text" in anchor ? visiblePassageText(anchor.text) : anchor.kind === "pdf-region" ? "Page " + (anchor.pageIndex+1) + " region" : "Whole answer";
    const item = row(mark.id, label, "highlight", () => actions.jump(anchor), {kind:"highlight", id:mark.id});
    item.setAttribute("aria-label", "Highlight · " + label);
    addAnnotation(anchor, item);
  }
  const seen = new Set<string>();
  function childrenOf(id: string) {
    const container = element("div");
    for (const child of attached.get(id) ?? []) addChat(container, child);
    for (const annotation of annotations.get(id) ?? []) {
      const head = element("div", "wb-node-head");
      head.append(annotation);
      container.append(head);
    }
    return container;
  }
  function addChat(parent: HTMLElement, chat: ChatSummary) {
    if (seen.has(chat.id)) return;
    seen.add(chat.id);
    const badge = chat.parent ? "anchored" : chat.location.kind === "standalone" ? "chat" : "source";
    const item = row(chat.id, chatTitle(chat), badge, () => actions.open(chat.id), {kind:"conversation", id:chat.id});
    const type = badge === "chat" ? "Standalone conversation" : badge === "source" ? "Source conversation" : "Anchored conversation";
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
  for (const file of session.forest.resources.toSorted((a,b) => a.relativePath.localeCompare(b.relativePath))) {
    if (file.deleted) {
      for (const annotation of annotations.get(file.resourceId) ?? []) {
        append(tree, annotation.id, annotation, element("div"));
      }
      continue;
    }
    const parts = file.relativePath.split("/");
    const parent = folderFor(parts.slice(0, -1).join("/"));
    const item = row(file.resourceId, parts.at(-1)!, file.kind === "pdf" ? "PDF" : "MD", () => actions.open(file.resourceId),
      { kind: "file", id: file.resourceId, path: file.relativePath });
    item.classList.add("wb-" + file.kind);
    item.disabled = !available.has(file.resourceId);
    if (!item.disabled) {
      item.draggable = true;
      item.dataset.movePath = file.relativePath;
      item.dataset.moveKind = "file";
    }
    item.title = file.relativePath + (item.disabled ? " (missing)" : "");
    append(parent, file.resourceId, item, childrenOf(file.resourceId));
  }
  for (const path of session.otherFiles ?? []) {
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
