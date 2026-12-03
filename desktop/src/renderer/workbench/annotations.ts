import { chatTitle, type ForestSession, type ForestWorkbenchApi } from "../chat/conversation";
import { button, element } from "./elements";
import { visiblePassageText, type ChatRecordV1, type DeletionTarget, type NoteRecordV1, type PassageAnchorV1 } from "../../shared/forest-contracts";

export function anchorKey(anchor: PassageAnchorV1) {
  const where = "source" in anchor ? anchor.source.resourceId : [anchor.chatId, anchor.messageId];
  const page = "pageIndex" in anchor ? anchor.pageIndex : null;
  const range = "text" in anchor ? [anchor.text.from, anchor.text.to] : anchor.kind === "pdf-region"
    ? [anchor.region.x, anchor.region.y, anchor.region.width, anchor.region.height] : null;
  return JSON.stringify([anchor.kind, where, anchor.revision, page, range]);
}

export function makeDialog(root: HTMLElement, label: string) {
  const dialog = element("dialog", "wb-note-dialog");
  dialog.setAttribute("aria-label",label);
  dialog.append(element("h2", "wb-bar-title", label));
  root.append(dialog);
  dialog.addEventListener("close", () => dialog.remove(), {once:true});
  return dialog;
}

export function chatDetails(root:HTMLElement, chat:ChatRecordV1, save:(label:string,marked:boolean)=>Promise<void>, renameOnly = false) {
  const dialog = makeDialog(root,renameOnly ? "Rename conversation" : "Chat details");
  dialog.classList.add("wb-chat-details");
  const form = element("form");
  const field = element("label", "wb-detail-field", "Conversation label");
  const label = element("input");
  label.value = chat.label || (renameOnly ? chatTitle(chat) : "");
  label.placeholder = chatTitle(chat);
  field.append(label);
  const bookmark = element("label","wb-detail-bookmark"); const check = element("input"); check.type = "checkbox"; check.checked = !!chat.bookmarked;
  bookmark.append(check, " Bookmark conversation");
  const submit = element("button", "wb-button","Save"); submit.type = "submit";
  const error = element("p"); error.setAttribute("role","alert");
  const actions = element("footer","wb-dialog-actions");
  actions.append(button("Cancel", () => dialog.close()), submit);
  form.append(field);
  if (!renameOnly) form.append(bookmark);
  form.append(error, actions);
  form.addEventListener("submit", async event => {
    event.preventDefault(); if (submit.disabled) return; submit.disabled = true;
    try { await save(label.value.trim(),check.checked); dialog.close(); }
    catch (reason) { submit.disabled = false; error.textContent = String(reason); }
  });
  dialog.append(form); dialog.showModal(); if (renameOnly) label.select();
}

export function showAnnotations(root:HTMLElement, session:ForestSession,
  jump:(anchor:PassageAnchorV1)=>void, edit:(note:NoteRecordV1)=>void, open:(id:string)=>void, selection:PassageAnchorV1) {
  const dialog = makeDialog(root,"Saved passage");
  const groups = new Map<string,{anchor:PassageAnchorV1; notes:NoteRecordV1[]; chats:ChatRecordV1[]; highlights:number}>();
  function group(anchor:PassageAnchorV1) {
    const key = anchorKey(anchor);
    const value = groups.get(key) ?? {anchor,notes:[],chats:[],highlights:0};
    groups.set(key,value); return value;
  }
  for (const note of session.notes ?? []) group(note.anchor).notes.push(note);
  for (const chat of session.chats) if (chat.parent) group(chat.parent.anchor).chats.push(chat);
  for (const entry of session.anchors ?? []) group(entry.anchor).highlights++;
  const list = element("div","wb-annotations");
  if (!groups.size) list.append(element("p",undefined,"No saved passages."));
  for (const {anchor,notes,chats,highlights} of groups.values()) {
    if (anchorKey(anchor) !== anchorKey(selection)) continue;
    const entry = element("section");
    const parent = "chatId" in anchor && session.chats.find(chat => chat.id === anchor.chatId);
    const source = "source" in anchor ? anchor.source.relativePath : parent ? chatTitle(parent) : "Missing conversation";
    const detail = "pageIndex" in anchor ? " · p. " + (anchor.pageIndex+1) : "";
    const text = "text" in anchor ? visiblePassageText(anchor.text) : anchor.kind === "pdf-region" ? "Image region" : "Whole answer";
    entry.append(button(source + detail, () => { dialog.close(); jump(anchor); }, "wb-source-link"), element("blockquote","wb-chat-excerpt",text));
    for (const note of notes) entry.append(button(note.title || note.body, () => {dialog.close(); edit(note);}));
    for (const chat of chats) entry.append(button(chatTitle(chat), () => {dialog.close(); open(chat.id);}, "wb-source-link"));
    if (highlights) entry.append(element("span", "wb-annotation-chat","Highlight"));
    list.append(entry);
  }
  dialog.append(list,button("Close",()=>dialog.close())); dialog.showModal();
}

export async function confirmRemoval(root: HTMLElement, session: ForestSession, host: ForestWorkbenchApi,
  target: DeletionTarget, refresh: () => Promise<void>) {
  if (!host.planDeletion || !host.confirmDeletion) throw new Error("Deletion is unavailable.");
  const plan = await host.planDeletion(target);
  if (!plan.notes.length && !plan.chats.length && !plan.anchors.length) throw new Error("This saved item has already been removed.");
  if (!root.isConnected) return;
  const dialog = makeDialog(root, "Confirm deletion");
  const list = element("ul");
  for (const id of plan.notes) {
    const record = session.notes?.find(note => note.id === id);
    list.append(element("li", undefined, "Note · " + (record?.title || record?.body || "Untitled")));
  }
  for (const id of plan.chats) {
    const record = session.chats.find(c => c.id === id);
    list.append(element("li", undefined, "Conversation · " + (record ? chatTitle(record) : "Untitled")));
  }
  for (const id of plan.anchors) {
    const anchor = session.anchors?.find(a => a.id === id)?.anchor;
    list.append(element("li", undefined, "Highlight · " + (anchor && "text" in anchor ? visiblePassageText(anchor.text) : "Saved region")));
  }
  const message = element("p"); message.setAttribute("role", "alert");
  const remove = button("Delete listed items", async () => {
    remove.disabled = true;
    try { await host.confirmDeletion!(target, plan); await refresh(); dialog.close(); }
    catch (error) { message.textContent = String(error); remove.disabled = false; }
  });
  const cancel = button("Cancel", () => dialog.close());
  dialog.append(list, cancel, remove, message); dialog.showModal(); cancel.focus();
}

export function removalMenu(root: HTMLElement, event: MouseEvent, label: string, remove: () => void, rename?: () => void) {
  event.preventDefault();
  event.stopPropagation();
  root.querySelector(".wb-removal-menu")?.remove();
  const menu = element("div", "md-context-menu wb-removal-menu");
  menu.setAttribute("popover", "auto");
  menu.setAttribute("role", "menu");
  menu.setAttribute("aria-label", "Saved item");
  const action = button(label, () => { menu.hidePopover(); remove(); });
  action.setAttribute("role", "menuitem");
  if (rename) {
    const edit = button("Rename conversation", () => { menu.hidePopover(); rename(); });
    edit.setAttribute("role","menuitem"); menu.append(edit);
    menu.addEventListener("keydown", e => {
      if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); (document.activeElement === edit ? action : edit).focus(); }
    });
  }
  menu.append(action); root.append(menu); menu.showPopover();
  const bounds = menu.getBoundingClientRect();
  const owner = event.currentTarget instanceof HTMLElement ? event.currentTarget.getBoundingClientRect() : bounds;
  const x = event.clientX || owner.left, y = event.clientY || owner.bottom;
  menu.style.left = Math.max(0, Math.min(x, innerWidth - bounds.width)) + "px";
  menu.style.top = Math.max(0, Math.min(y, innerHeight - bounds.height)) + "px";
  menu.addEventListener("toggle", () => { if (!menu.matches(":popover-open")) menu.remove(); });
  menu.querySelector("button")?.focus();
}
