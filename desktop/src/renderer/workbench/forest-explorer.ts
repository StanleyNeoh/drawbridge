import { visiblePassageText, type ChatRecordV1, type DeletionTarget, type NoteRecordV1, type PassageAnchorV1 } from "../../shared/forest-contracts";
import { chatTitle, type ForestSession } from "../chat/conversation";
import { button, element } from "./elements";

interface ExplorerActions {
  open(id: string): void;
  edit(note: NoteRecordV1): void;
  jump(anchor: PassageAnchorV1): void;
  context(event: MouseEvent, target: DeletionTarget): void;
}

export function drawForestTree(tree: HTMLElement, session: ForestSession, items: Map<string, HTMLButtonElement>, actions: ExplorerActions) {
  const collapsed = new Set(Array.from(tree.querySelectorAll<HTMLElement>("[data-path]")).filter(node =>
    node instanceof HTMLDetailsElement ? !node.open : node.hidden).map(node => node.dataset.path));
  const focused = Array.from(items).find(([, item]) => item === document.activeElement)?.[0];
  tree.replaceChildren(element("h2", "wb-tree-title", session.name));
  items.clear();
  const folders = new Map<string, HTMLElement>([["", tree]]);
  const available = new Set(session.availableResourceIds);
  function row(id: string, name: string, badge: string, action: () => void, target?: DeletionTarget) {
    const item = button(name, action, "wb-tree-item");
    item.setAttribute("aria-label", name);
    item.prepend(element("span", "wb-kind", badge));
    if (target) item.addEventListener("contextmenu", event => actions.context(event, target));
    items.set(id, item);
    return item;
  }
  function append(parent: HTMLElement, id: string, item: HTMLButtonElement, children: HTMLElement) {
    if (!children.childElementCount) { parent.append(item); return; }
    const group = element("div", "wb-tree-node");
    const head = element("div", "wb-node-head");
    const toggle = button("", () => { children.hidden = !children.hidden; updateToggle(); }, "wb-node-toggle");
    function updateToggle() {
      toggle.setAttribute("aria-expanded", String(!children.hidden));
      toggle.setAttribute("aria-label", (children.hidden ? "Expand " : "Collapse ") + item.getAttribute("aria-label"));
      toggle.textContent = children.hidden ? "▸" : "▾";
    }
    children.classList.add("wb-node-children");
    children.dataset.path = id;
    children.hidden = collapsed.has(id);
    updateToggle();
    head.append(toggle, item); group.append(head, children); parent.append(group);
  }
  const attached = new Map<string, ChatRecordV1[]>();
  const roots = new Map(session.forest.trees.map(t => [t.id, t.root]));
  const standalone: ChatRecordV1[] = [];
  for (const chat of session.chats) {
    const root = roots.get(chat.treeId);
    const owner = chat.parent?.kind === "branch" ? chat.parent.anchor.chatId : chat.parent?.kind === "source"
      ? chat.parent.anchor.source.resourceId : root && root.kind !== "chat" ? root.resourceId : undefined;
    if (!owner) { standalone.push(chat); continue; }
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
    container.append(...annotations.get(id) ?? []);
    return container;
  }
  function addChat(parent: HTMLElement, chat: ChatRecordV1) {
    if (seen.has(chat.id)) return;
    seen.add(chat.id);
    const badge = chat.parent ? "anchored" : roots.get(chat.treeId)?.kind === "chat" ? "chat" : "source";
    const item = row(chat.id, chatTitle(chat), badge, () => actions.open(chat.id), {kind:"conversation", id:chat.id});
    const type = badge === "chat" ? "Standalone conversation" : badge === "source" ? "Source conversation" : "Anchored conversation";
    item.dataset.description = chat.bookmarked ? type + ". Bookmarked." : type + ".";
    if (chat.bookmarked) item.append(element("span", "wb-tree-bookmark", "★"));
    append(parent, chat.id, item, childrenOf(chat.id));
  }
  for (const file of session.forest.resources.toSorted((a,b) => a.relativePath.localeCompare(b.relativePath))) {
    let parent = tree, path = "";
    const parts = file.relativePath.split("/");
    for (const part of parts.slice(0,-1)) {
      path += "/" + part;
      if (!folders.has(path)) {
        const folder = element("details", "wb-folder");
        folder.dataset.path = path; folder.open = !collapsed.has(path);
        folder.append(element("summary", undefined, part)); parent.append(folder); folders.set(path, folder);
      }
      parent = folders.get(path)!;
    }
    const item = row(file.resourceId, parts.at(-1)!, file.kind === "pdf" ? "PDF" : "MD", () => actions.open(file.resourceId));
    item.classList.add("wb-" + file.kind);
    item.disabled = !available.has(file.resourceId);
    item.title = file.relativePath + (item.disabled ? " (missing)" : "");
    append(parent, file.resourceId, item, childrenOf(file.resourceId));
  }
  for (const chat of standalone) addChat(tree, chat);
  for (const chat of session.chats) if (!seen.has(chat.id)) addChat(tree, chat);
  if (focused) items.get(focused)?.focus();
}
