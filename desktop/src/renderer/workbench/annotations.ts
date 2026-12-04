import { chatTitle, type DeletionPlan, type ForestSession, type ForestWorkbenchApi } from "../chat/conversation";
import { button, element } from "./elements";
import { visiblePassageText, type ChatRecordV1, type DeletionTarget, type NoteRecordV1, type PassageAnchorV1 } from "../../shared/forest-contracts";
import type { ChatSummary } from "../../shared/chat-summary";
import { windowHeading } from "./window-heading";

export function anchorKey(anchor: PassageAnchorV1) {
  if (anchor.kind === "markdown-text" && anchor.redirectPath) return JSON.stringify([anchor.kind, anchor.source.resourceId, anchor.redirectPath]);
  const where = "source" in anchor ? anchor.source.resourceId : [anchor.chatId, anchor.messageId];
  const page = "pageIndex" in anchor ? anchor.pageIndex : null;
  const range = "text" in anchor ? [anchor.text.from, anchor.text.to] : "region" in anchor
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

export function renameConversation(root: HTMLElement, chat: ChatRecordV1 | ChatSummary, save: (label: string) => Promise<void>) {
  const dialog = makeDialog(root, "Rename conversation");
  dialog.classList.add("wb-chat-details");
  const form = element("form");
  const field = element("label", "wb-detail-field", "Conversation label");
  const label = element("input");
  label.maxLength = 160;
  label.value = chatTitle(chat).slice(0, label.maxLength);
  label.placeholder = chatTitle(chat);
  field.append(label);
  const submit = element("button", "wb-button","Save"); submit.type = "submit";
  const error = element("p"); error.setAttribute("role","alert");
  const actions = element("footer","wb-dialog-actions");
  actions.append(button("Cancel", () => dialog.close()), submit);
  form.append(field, error, actions);
  form.addEventListener("submit", async event => {
    event.preventDefault(); if (submit.disabled) return; submit.disabled = true;
    try { await save(label.value.trim()); dialog.close(); }
    catch (reason) { submit.disabled = false; error.textContent = String(reason); }
  });
  dialog.append(form); dialog.showModal(); label.select();
}

export function anchoredFileEntries(session: ForestSession) {
  const notes = new Set(session.notes?.map(note => note.id));
  const files = session.forest.resources.filter(file => file.anchor && !notes.has(file.resourceId)).map(file =>
    ({ id: file.resourceId, kind: file.kind, label: file.title || file.relativePath, anchor: file.anchor! }));
  return files.concat((session.images ?? []).filter(image => image.anchor).map(image =>
    ({ id: image.id, kind: "image" as const, label: image.title || image.relativePath, anchor: image.anchor! })));
}

export function showAnnotations(root:HTMLElement, session:ForestSession,
  jump:(anchor:PassageAnchorV1)=>void, edit:(note:NoteRecordV1)=>void, open:(id:string)=>void, selection:PassageAnchorV1) {
  const dialog = makeDialog(root,"Saved passage");
  dialog.firstElementChild?.replaceWith(windowHeading("Saved passage", () => dialog.close()));
  const groups = new Map<string,{anchor:PassageAnchorV1; notes:NoteRecordV1[]; chats:ChatSummary[]; files: Array<{ id: string; label: string }>; highlights:number}>();
  function group(anchor:PassageAnchorV1) {
    const key = anchorKey(anchor);
    const value = groups.get(key) ?? {anchor,notes:[],chats:[],files:[],highlights:0};
    groups.set(key,value); return value;
  }
  for (const note of session.notes ?? []) if (note.anchor) group(note.anchor).notes.push(note);
  for (const chat of session.chats) if (chat.reference?.anchor) group(chat.reference.anchor).chats.push(chat);
  for (const file of anchoredFileEntries(session)) group(file.anchor).files.push(file);
  for (const entry of session.anchors ?? []) group(entry.anchor).highlights++;
  const list = element("div","wb-annotations");
  if (!groups.size) list.append(element("p",undefined,"No saved passages."));
  for (const {anchor,notes,chats,files,highlights} of groups.values()) {
    if (anchorKey(anchor) !== anchorKey(selection)) continue;
    const entry = element("section");
    const parent = "chatId" in anchor && session.chats.find(chat => chat.id === anchor.chatId);
    const source = "source" in anchor ? anchor.source.relativePath : parent ? chatTitle(parent) : "Missing conversation";
    const detail = "pageIndex" in anchor ? " · p. " + (anchor.pageIndex+1) : "";
    const text = "text" in anchor ? visiblePassageText(anchor.text) : "region" in anchor ? "Image region" : "Whole answer";
    entry.append(button(source + detail, () => { dialog.close(); jump(anchor); }, "wb-source-link"), element("blockquote","wb-chat-excerpt",text));
    for (const note of notes) entry.append(button(note.title || note.body, () => {dialog.close(); edit(note);}));
    for (const chat of chats) entry.append(button(chatTitle(chat), () => {dialog.close(); open(chat.id);}, "wb-source-link"));
    for (const file of files) entry.append(button(file.label, () => {dialog.close(); open(file.id);}, "wb-source-link"));
    if (highlights) entry.append(element("span", "wb-annotation-chat","Highlight"));
    list.append(entry);
  }
  dialog.append(list); dialog.showModal();
}

export function removalList(session: ForestSession, plan: DeletionPlan) {
  const list = element("ul");
  for (const id of plan.notes) {
    const record = session.notes?.find(note => note.id === id);
    list.append(element("li", undefined, "Markdown document · " + (record?.title || record?.body || "Untitled")));
  }
  for (const id of plan.chats) {
    const record = session.chats.find(c => c.id === id);
    list.append(element("li", undefined, "Conversation · " + (record ? chatTitle(record) : "Untitled")));
  }
  for (const id of plan.anchors) {
    const anchor = session.anchors?.find(a => a.id === id)?.anchor;
    list.append(element("li", undefined, "Highlight · " + (anchor && "text" in anchor ? visiblePassageText(anchor.text) : "Saved region")));
  }
  return list;
}

export async function confirmRemoval(root: HTMLElement, session: ForestSession, host: ForestWorkbenchApi,
  target: DeletionTarget, refresh: () => Promise<void>) {
  if (!host.planDeletion || !host.confirmDeletion) throw new Error("Deletion is unavailable.");
  const plan = await host.planDeletion(target);
  if (!plan.notes.length && !plan.chats.length && !plan.anchors.length) throw new Error("This saved item has already been removed.");
  if (!root.isConnected) return;
  const dialog = makeDialog(root, "Confirm deletion");
  const message = element("p"); message.setAttribute("role", "alert");
  const remove = button("Delete listed items", async () => {
    remove.disabled = true;
    try { await host.confirmDeletion!(target, plan); await refresh(); dialog.close(); }
    catch (error) { message.textContent = String(error); remove.disabled = false; }
  });
  const cancel = button("Cancel", () => dialog.close());
  dialog.append(removalList(session, plan), cancel, remove, message); dialog.showModal(); cancel.focus();
}
