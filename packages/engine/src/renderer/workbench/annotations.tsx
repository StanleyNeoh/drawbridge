import { markdownAnchorKey } from "../../shared/markdown-anchors";
import { Button, Field, Input } from "@fluentui/react-components";
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { chatTitle } from "../../shared/chat-summary";
import type { DeletionPlan, ForestSession, ForestWorkbenchApi } from "../../shared/host-contracts";
import { FormActions, FormStatus, TaskForm } from "../components/fluent/form";
import { mountFluentSurface } from "../components/fluent/theme";
import { button, element } from "./elements";
import { visiblePassageText, type ChatRecordV1, type DeletionTarget, type NoteRecordV1, type PassageAnchorV1 } from "../../shared/forest-contracts";
import type { ChatSummary } from "../../shared/chat-summary";
import { windowHeading } from "./window-heading";

export function anchorKey(anchor: PassageAnchorV1) {
  if (anchor.kind === "markdown-text" && markdownAnchorKey(anchor)) return JSON.stringify([anchor.kind, anchor.source.resourceId, markdownAnchorKey(anchor)]);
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

export function showFluentDialog(dialog: HTMLDialogElement, content: ReactNode) {
  dialog.classList.add("wb-fluent-dialog");
  const container = element("div");
  dialog.append(container);
  dialog.showModal();
  const surface = mountFluentSurface(container);
  dialog.addEventListener("close", () => surface.dispose(), { once: true });
  surface.render(content);
}

function RenameConversationForm({ dialog, title, save }: {
  dialog: HTMLDialogElement; title: string; save(label: string): Promise<void>;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  useLayoutEffect(() => { input.current?.select(); }, []);
  return <TaskForm pending={pending} onSubmit={async event => {
    event.preventDefault();
    if (pending || !input.current) return;
    setPending(true);
    setError("");
    try { await save(input.current.value.trim()); if (dialog.open) dialog.close(); }
    catch (reason) { if (dialog.open) { setPending(false); setError(String(reason)); } }
  }}>
    <Field label="Conversation label">
      <Input ref={input} autoFocus maxLength={160} defaultValue={title.slice(0, 160)} placeholder={title} readOnly={pending} />
    </Field>
    <FormStatus feedback={error ? { text: error, intent: "error" } : undefined} />
    <FormActions>
      <Button type="button" onClick={() => dialog.close()}>Cancel</Button>
      <Button type="submit" appearance="primary" disabled={pending}>Save</Button>
    </FormActions>
  </TaskForm>;
}

export function renameConversation(root: HTMLElement, chat: ChatRecordV1 | ChatSummary, save: (label: string) => Promise<void>) {
  const dialog = makeDialog(root, "Rename conversation");
  dialog.classList.add("wb-chat-details");
  showFluentDialog(dialog, <RenameConversationForm dialog={dialog} title={chatTitle(chat)} save={save} />);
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
  if (!list.childElementCount) list.append(element("p", undefined, "No saved passages."));
  dialog.append(list); dialog.showModal();
}

export function removalList(session: ForestSession, plan: DeletionPlan) {
  const list = element("ul");
  for (const file of plan.files) {
    const label = file.kind === "markdown" ? "Markdown document" : file.kind === "pdf" ? "PDF document" : "Image";
    const image = file.kind === "image" && session.images?.find(image => image.id === file.id);
    const name = image && image.storage === "managed" ? image.title || "Image capture " + image.id.slice(0, 8) : file.path;
    list.append(element("li", undefined, label + " · " + name));
  }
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

export async function confirmRemoval(root: HTMLElement, session: ForestSession, host: Pick<ForestWorkbenchApi, "planDeletion" | "confirmDeletion">,
  target: DeletionTarget, refresh: () => Promise<void>, checkEdits: (plan: DeletionPlan) => Promise<void>) {
  const plan = await host.planDeletion(target);
  if (!hasRemovalItems(plan)) throw new Error("This saved item has already been removed.");
  if (!root.isConnected) return;
  const dialog = makeDialog(root, "Confirm deletion");
  dialog.append(removalList(session, plan));
  showFluentDialog(dialog, <RemovalActions dialog={dialog} label="Delete listed items" remove={async () => {
    await checkEdits(plan);
    await host.confirmDeletion(target, plan);
    await refresh();
  }} />);
}

export function hasRemovalItems(plan: DeletionPlan) {
  return !!(plan.notes.length || plan.chats.length || plan.files.length || plan.anchors.length);
}

export function hasRemovalDrafts(plan: DeletionPlan, hasDraft: (id: string) => boolean) {
  return plan.notes.some(hasDraft) || plan.files.some(file => file.kind === "markdown" && hasDraft(file.id));
}

export function RemovalActions({ dialog, label, remove, errorMessage = String, onRemoved }: {
  dialog: HTMLDialogElement;
  label: string;
  remove(): Promise<void>;
  errorMessage?(reason: unknown): string;
  onRemoved?(): void;
}) {
  const cancel = useRef<HTMLButtonElement>(null);
  const busy = useRef(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  useLayoutEffect(() => {
    const preventCancel = (event: Event) => { if (busy.current) event.preventDefault(); };
    dialog.addEventListener("cancel", preventCancel);
    return () => dialog.removeEventListener("cancel", preventCancel);
  }, [dialog]);
  useLayoutEffect(() => { if (!pending) cancel.current?.focus(); }, [pending]);
  return <TaskForm pending={pending} onSubmit={async event => {
    event.preventDefault();
    if (busy.current) return;
    busy.current = true;
    setPending(true);
    setError("");
    try { await remove(); }
    catch (reason) {
      setError(errorMessage(reason));
      busy.current = false;
      setPending(false);
      return;
    }
    dialog.close();
    onRemoved?.();
  }}>
    <FormStatus feedback={error ? { text: error, intent: "error" } : undefined} pending={pending ? "Deleting items…" : undefined} />
    <FormActions>
      <Button ref={cancel} type="button" disabled={pending} onClick={() => dialog.close()}>Cancel</Button>
      <Button type="submit" className="wb-danger-action" disabled={pending}>{label}</Button>
    </FormActions>
  </TaskForm>;
}
