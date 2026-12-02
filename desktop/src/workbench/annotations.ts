import { chatTitle, type ForestSession, type ForestWorkbenchApi } from "./conversation";
import { button, element } from "./elements";
import type { ChatRecordV1, NoteRecordV1, PassageAnchorV1 } from "../shared/forest-contracts";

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

export function chatDetails(root:HTMLElement, chat:ChatRecordV1, save:(label:string,marked:boolean)=>Promise<void>) {
  const dialog = makeDialog(root,"Chat details");
  const form = element("form");
  const label = element("input");
  label.value = chat.label || "";
  label.placeholder = chatTitle(chat); label.setAttribute("aria-label","Branch label");
  const bookmark = element("label"); const check = element("input"); check.type = "checkbox"; check.checked = !!chat.bookmarked;
  bookmark.append(check, " Bookmark conversation");
  const submit = element("button", "wb-button","Save"); submit.type = "submit";
  const error = element("p"); error.setAttribute("role","alert");
  form.append(label, bookmark, submit, button("Cancel", () => dialog.close()), error);
  form.addEventListener("submit", async event => {
    event.preventDefault(); if (submit.disabled) return; submit.disabled = true;
    try { await save(label.value.trim(),check.checked); dialog.close(); }
    catch (reason) { submit.disabled = false; error.textContent = String(reason); }
  });
  dialog.append(form); dialog.showModal();
}

export function showAnnotations(root:HTMLElement, session:ForestSession, host:ForestWorkbenchApi,
  jump:(anchor:PassageAnchorV1)=>void, edit:(note:NoteRecordV1)=>void, refresh:()=>Promise<void>, open:(id:string)=>void) {
  const dialog = makeDialog(root,"Notes and highlights");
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
    const entry = element("section");
    const parent = "chatId" in anchor && session.chats.find(chat => chat.id === anchor.chatId);
    const source = "source" in anchor ? anchor.source.relativePath : parent ? chatTitle(parent) : "Missing conversation";
    const detail = "pageIndex" in anchor ? " · p. " + (anchor.pageIndex+1) : "";
    const text = "text" in anchor ? anchor.text.quote : anchor.kind === "pdf-region" ? "Image region" : "Whole answer";
    entry.append(button(source + detail, () => { dialog.close(); jump(anchor); }, "wb-source-link"), element("blockquote","wb-chat-excerpt",text));
    for (const note of notes) entry.append(button(note.title || note.body, () => {dialog.close(); edit(note);}));
    for (const chat of chats) entry.append(button(chatTitle(chat), () => {dialog.close(); open(chat.id);}, "wb-source-link"));
    if (highlights) entry.append(element("span", "wb-annotation-chat","Highlight"));
    if (host.planDeletion && host.confirmDeletion) {
      const error = element("div"); error.setAttribute("role","alert");
      const remove = button("Remove passage", async () => {
        remove.disabled = true;
        try {
          const plan = await host.planDeletion!(anchor);
          const confirm = makeDialog(root,"Confirm passage deletion");
          const affected = element("ul");
          for (const id of plan.notes) affected.append(element("li",undefined,"Note · " + (session.notes?.find(note => note.id === id)?.title || session.notes?.find(note => note.id === id)?.body || id)));
          for (const id of plan.chats) {
            const chat = session.chats.find(entry => entry.id === id);
            affected.append(element("li",undefined,"Conversation · " + (chat ? chatTitle(chat) : id)));
          }
          for (const id of plan.anchors) affected.append(element("li",undefined,"Highlight · " + id));
          const outcome = element("p"); outcome.setAttribute("role","alert");
          const action = button("Delete listed items", async () => {
            action.disabled = true;
            try { await host.confirmDeletion!(anchor,plan); await refresh(); confirm.close(); dialog.close(); }
            catch (reason) { action.disabled=false; outcome.textContent=String(reason); }
          });
          const cancel = button("Cancel", () => confirm.close());
          confirm.append(affected, cancel, action, outcome); confirm.showModal(); cancel.focus();
        } catch (reason) { error.textContent = String(reason); }
        finally { remove.disabled=false; }
      });
      entry.append(remove,error);
    }
    list.append(entry);
  }
  dialog.append(list,button("Close",()=>dialog.close())); dialog.showModal();
}
