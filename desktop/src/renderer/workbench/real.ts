import type { AddPanelPositionOptions, DockviewApi, IDockviewPanel, SerializedDockview } from "dockview";
import "dockview/dist/styles/dockview.css";
import "./workbench.css";
import { chatTitle, createConversation, type ForestSession, type ForestWorkbenchApi } from "../chat/conversation";
import { showModelCalls } from "../chat/model-calls";
import type { ChatSummary } from "../../shared/chat-summary";
import { parseImageSource } from "../../shared/image-records";
import { button, element, iconButton, labelIconButton } from "./elements";
import type { PanelContent } from "./panels";
import { createReader, type ReaderState, type ReaderMark } from "../reader/reader";
import { createImagePanel, type ImageRegion } from "../reader/image";
import { providerTools, type ProviderToolPage } from "../provider-tools";
import { anchorKey, anchoredFileEntries, renameConversation, confirmRemoval, makeDialog, removalList, showAnnotations } from "./annotations";
import { drawForestTree, explorerMoves, type ExplorerTarget } from "./forest-explorer";
import { contextKey, contextMenu, contextPoint, type ContextAction } from "./context-menu";
import { changeParentDialog } from "./change-parent";
import { chooseAnchorDestination, type AnchorDestination } from "./anchor-destinations";
import { parseUuid, referenceAt, visiblePassageText, type DeletionTarget, type ForestNodeRef } from "../../shared/forest-contracts";
import { mountMarkdown } from "../markdown";
import type { MarkdownAnchorV1 } from "../../shared/forest-contracts";
import type { NodeKind } from "../../shared/nodes";
import { mountDiscovery } from "./discovery/panel";
import { focusWorkbenchPanel, mountWorkbenchDock } from "./workbench-panel";
import { entryWindowUrl } from "./entry-windows";
import { explorerId, explorerMinimumWidth, trackExplorerLayout } from "./explorer-layout";
import { persistentLayout } from "./layout";
import { markdownChatLinks } from "../../research/discovery/service";
import { isRasterise } from "../../research/writing/cheatsheet";
import type { ChatDraft, ChatParentV1, ChatRecordV1, ChatTextAnchorV1, ImageRegionAnchorV1, WholeAnswerAnchorV1, NoteRecordV1, PassageAnchorV1, ResourceRecord } from "../../shared/forest-contracts";

export type { ForestSession, ForestWorkbenchApi } from "../chat/conversation";

type Snapshot = { version: 1; explorerOpen: boolean; explorerWidth?: number; explorerAutomaticallyCollapsed?: boolean;
  dock: SerializedDockview; readers?: Record<string, ReaderState>;
  drafts?: Record<string, ChatDraft>; unread?:string[]; collapsedGroups?: string[]; selectedEntry?: string };
const component = "forest-entry";
const explorerTitle = "File Explorer";
const newChat = "draft";
const sourceDraft = (id: string) => newChat + "/" + id;

export function mountForestWorkbench(root: HTMLElement, initial: ForestSession, host: ForestWorkbenchApi) {
  let session = initial;
  let summaries = new Map<string, ChatSummary>(session.chats.map(chat => [chat.id, chat]));
  let previewSession: ForestSession | undefined;
  const passagePreviews = new Map<string, {anchor: PassageAnchorV1; notes: string[]; chats: string[]}>();
  function savedPassages() {
    if (session === previewSession) return passagePreviews;
    previewSession = session;
    passagePreviews.clear();
    function entry(anchor: PassageAnchorV1) {
      const key = anchorKey(anchor);
      const saved = passagePreviews.get(key) ?? {anchor, notes: [], chats: []};
      passagePreviews.set(key, saved);
      return saved;
    }
    for (const highlight of session.anchors ?? []) entry(highlight.anchor);
    for (const note of session.notes ?? []) {
      if (note.anchor) entry(note.anchor).notes.push([note.title, note.body].filter(Boolean).join(" · "));
    }
    for (const file of anchoredFileEntries(session)) entry(file.anchor).notes.push(file.label);
    for (const conversation of session.chats) {
      const anchor = conversation.reference?.anchor;
      if (!anchor) continue;
      const latest = transcripts.get(conversation.id)?.turns.findLast(turn => turn.attempt.status === "completed")?.attempt;
      const reply = latest?.status === "completed" ? latest.answer.text : "";
      entry(anchor).chats.push([chatTitle(conversation), reply].filter(Boolean).join("\n"));
    }
    return passagePreviews;
  }
  function previewText(anchor: PassageAnchorV1) {
    const saved = savedPassages().get(anchorKey(anchor));
    const snippets = [...(saved?.notes ?? []), ...(saved?.chats ?? [])].map(text =>
      text.length > 240 ? text.slice(0, 237).trimEnd() + "…" : text);
    return snippets.join("\n\n") || ("text" in anchor ? visiblePassageText(anchor.text).slice(0,240) : "Saved highlight");
  }
  function openAnchoredBranches(anchors: readonly PassageAnchorV1[], owner: HTMLElement) {
    const keys = new Set(anchors.map(anchorKey));
    const matches = (anchor?: PassageAnchorV1) => anchor !== undefined && keys.has(anchorKey(anchor));
    const destinations = new Map<string, AnchorDestination>();
    for (const conversation of session.chats) {
      if (matches(conversation.reference?.anchor)) destinations.set(conversation.id,
        { title: chatTitle(conversation), kind: "chat", open: () => open(conversation.id) });
    }
    for (const note of session.notes ?? []) {
      if (matches(note.anchor)) destinations.set(note.id,
        { title: note.title || note.body, kind: "markdown", open: () => openNote(note) });
    }
    for (const file of anchoredFileEntries(session)) {
      if (matches(file.anchor)) destinations.set(file.id,
        { title: file.label, kind: file.kind, open: () => open(file.id) });
    }
    if (!destinations.size) return false;
    chooseAnchorDestination(owner, [...destinations.values()]);
    return true;
  }
  let dock: DockviewApi;
  let disposed = false;
  let ready = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let saveQueue = Promise.resolve();
  const pendingWrites = new Set<Promise<void>>();
  const unsaved = new Set<string>();
  let refreshQueue = Promise.resolve();
  const conversations = new Map<string, ReturnType<typeof createConversation>>();
  const conversationStarts = new Map<string, number>();
  const transcripts = new Map<string, ChatRecordV1>();
  const readingChats = new Map<string, Promise<void>>();
  const panelElements = new Map<string, HTMLElement>();
  const sidebarItems = new Map<string, HTMLButtonElement>();
  let selectedEntry: string | undefined;
  const readers = new Map<string, ReturnType<typeof createReader>>();
  const imagePanels = new Map<string, ReturnType<typeof createImagePanel>>();
  const documents = new Map<string, Promise<{ editor: ReturnType<typeof mountMarkdown>; revision(): string;
    relocate(path: ResourceRecord["relativePath"]): boolean; refreshParent(): void }>>();
  const readerState = new Map<string, ReaderState>();
  const drafts = new Map<string, ChatDraft>();
  const unread = new Set<string>();
  const workspace = element("section", "db-workbench");
  workspace.setAttribute("aria-label", "Forest workbench");
  const toolbar = element("header", "wb-toolbar");
  const explorer = element("aside", "wb-explorer");
  explorer.setAttribute("aria-label", "Explorer");
  explorer.tabIndex = 0;
  const tree = element("nav", "wb-tree");
  tree.setAttribute("aria-label", "Research forest");
  explorer.append(tree);
  const viewport = element("div", "wb-dock");
  const body = element("div", "wb-body");
  const collapsedWindows = element("nav", "wb-collapsed-windows");
  collapsedWindows.setAttribute("aria-label", "Collapsed windows");
  collapsedWindows.hidden = true;
  const status = element("div", "wb-layout-status");
  status.setAttribute("role", "status");
  let anchorDestination: { node: ForestNodeRef; parent: ForestNodeRef } | undefined;
  const anchorPicker = element("section", "wb-layout-status");
  const anchorInstructions = element("span");
  anchorInstructions.setAttribute("role", "status");
  anchorPicker.hidden = true;
  anchorPicker.append(anchorInstructions, button("Cancel Anchor selection", stopChoosingAnchor));
  const notification = element("section", "wb-completion-notice");
  notification.setAttribute("aria-label", "Chat completion notification");
  notification.hidden = true;
  const noticeText = element("div");
  noticeText.setAttribute("role", "status");
  notification.append(noticeText, iconButton("Dismiss notification", "close", () => {
    notification.hidden = true;
    noticeText.textContent = "";
  }));
  function report(message: string) {
    status.textContent = [...session.warnings, message].filter(Boolean).join(" ");
    status.hidden = !status.textContent;
  }
  explorerMoves(explorer, (path, folder, kind) => {
    void Promise.all([...pendingWrites]).then(() => kind === "chat" ? host.moveChat(path, folder) : host.moveEntry(path, folder, kind)).then(update)
      .catch(error => report(error instanceof Error ? error.message : String(error)));
  });
  const toggle = iconButton("Explorer", "explorer", () => {
    const panel = dock.getPanel(explorerId);
    if (panel) panel.api.close();
    else showExplorer();
  });
  function updateExplorerToggle() {
    const shown = !!dock.getPanel(explorerId);
    toggle.setAttribute("aria-expanded", String(shown));
    labelIconButton(toggle, "Explorer", shown ? "Hide Explorer" : "Show Explorer");
  }
  function showExplorer(focus = true) {
    const existing = dock.getPanel(explorerId);
    const panel = existing ?? dock.addPanel({
      id: explorerId, component, title: explorerTitle, position: { direction: "left" },
      minimumWidth: explorerMinimumWidth, minimumHeight: 80, initialWidth: explorerLayout.preferredWidth, inactive: !focus,
    });
    if (focus) {
      if (!existing) explorerLayout.manualExpand(panel.group);
      entryWindows.expand(panel.group, true);
      focusWorkbenchPanel(panel, explorer);
    }
    updateExplorerToggle();
    persist();
  }
  const actions = element("div", "wb-actions");
  workspace.addEventListener("keydown", event => {
    if (!event.ctrlKey || !event.altKey || event.shiftKey || dock.totalPanels < 2) return;
    if (event.key !== "ArrowRight" && event.key !== "ArrowDown") return;
    event.preventDefault();
    move(event.key === "ArrowRight" ? "right" : "bottom");
  });
  workspace.addEventListener("keydown", event => {
    if (!event.altKey || !event.shiftKey || event.ctrlKey || dock.groups.length < 2) return;
    const group = dock.activeGroup;
    if (!group) return;
    const { width, height } = group.api;
    const step = 32;
    switch (event.key) {
      case "ArrowLeft": group.api.setSize({ width: width - step }); break;
      case "ArrowRight": group.api.setSize({ width: width + step }); break;
      case "ArrowUp": group.api.setSize({ height: height - step }); break;
      case "ArrowDown": group.api.setSize({ height: height + step }); break;
      default: return;
    }
    event.preventDefault();
    explorerLayout.manualResize(group, width, height);
    persist();
  });
  actions.append(iconButton("New chat", "new-chat", () => open(newChat)));
  const annotations = (anchor: PassageAnchorV1) => showAnnotations(workspace, session, jump, openNote, open, anchor);
  function remove(target: DeletionTarget, dialogRoot = workspace) {
    void confirmRemoval(dialogRoot,session,host,target,update).catch(error => report(String(error)));
  }
  function removalActions(target: DeletionTarget, dialogRoot = workspace): ContextAction[] {
    const kind = "id" in target ? target.kind : "passage";
    const record = target.kind === "conversation" ? chat(target.id) : undefined;
    const rename = record && host.updateChat ? () => renameConversation(dialogRoot, record, async (label) => {
      await host.updateChat!(record.id, label);
      await update();
    }) : undefined;
    return [...rename ? [{ label: "Rename conversation", run: rename }] : [],
      { label: "Delete " + kind, run: () => remove(target, dialogRoot) }];
  }
  function showMenu(root: HTMLElement, event: MouseEvent, label: string, items: ContextAction[]) {
    event.preventDefault();
    event.stopPropagation();
    const restore = event.currentTarget instanceof HTMLElement ? event.currentTarget : root.ownerDocument.activeElement;
    contextMenu(root, contextPoint(event), label, items, () => {
      if (restore instanceof HTMLElement) restore.focus({ preventScroll: true });
    });
  }
  function deletionContext(event: MouseEvent, target: DeletionTarget) {
    const dialogRoot = (event.currentTarget as HTMLElement | null)?.closest<HTMLElement>(".wb-panel") ?? workspace;
    showMenu(dialogRoot, event, "Saved passage", removalActions(target, dialogRoot));
  }
  function fileActionError(reason: unknown) {
    return (reason instanceof Error ? reason.message : String(reason)).replace(/^Error invoking remote method '[^']+': Error: /, "");
  }
  function activateFromExplorer(action: () => void) {
    if (explorer.ownerDocument !== document) window.focus();
    action();
  }
  function stopChoosingAnchor() {
    anchorDestination = undefined;
    anchorPicker.hidden = true;
  }
  function choosingAnchorIn(id: string) {
    return anchorDestination?.parent.id === id;
  }
  async function useParentAnchor(anchor: PassageAnchorV1, capture?: Blob) {
    const destination = anchorDestination;
    const parent = referenceAt(anchor).parent;
    if (destination?.parent.kind === parent.kind && destination.parent.id === parent.id) {
      try {
        const bytes = capture && new Uint8Array(await capture.arrayBuffer());
        if (anchorDestination === destination) openParentChange(destination.node, anchor, bytes);
      } catch (reason) { report(fileActionError(reason)); }
    }
  }
  function openParentChange(node: ForestNodeRef, anchor?: PassageAnchorV1, capture?: Uint8Array) {
    stopChoosingAnchor();
    changeParentDialog(anchor ? workspace : explorer, node, () => session, host,
      () => update().catch(reason => report(fileActionError(reason))), parent => {
        anchorDestination = { node, parent };
        const selection = parent.kind === "image" ? "region" : parent.kind === "pdf" ? "text or region" : "text or message";
        anchorInstructions.textContent = "Right-click the destination " + selection + " in " + title(parent.id) + " and choose Use as destination Anchor. ";
        anchorPicker.hidden = false;
        activateFromExplorer(() => open(parent.id));
      }, anchor, capture);
  }
  function explorerContext(event: MouseEvent, target?: ExplorerTarget) {
    if (event.defaultPrevented) return;
    const items: ContextAction[] = [];
    if (host.askTarget && target?.kind === "conversation") {
      items.push({ label: "Branch conversation", run: () => activateFromExplorer(() =>
        openDraft({ kind: "unanchored-branch", chatId: parseUuid(target.id) })) });
    }
    if (host.saveNodeNote && target?.kind === "conversation") {
      items.push({ label: "Add Markdown document", run: () => noteDialog({ kind: "chat", id: parseUuid(target.id) }, undefined, explorer) });
    } else if (host.saveNodeNote && target?.kind === "file" && target.id) {
      const id = target.id;
      const source = resource(id) ?? image(id);
      if (source && (session.availableResourceIds.includes(id) || image(id))) {
        items.push({ label: "Add Markdown document", run: () => noteDialog({ kind: source.kind, id: parseUuid(id) }, undefined, explorer) });
      }
    }
    const destination = target?.kind === "folder" ? target.path : target?.kind === "file" ? target.path.split("/").slice(0, -1).join("/") : "";
    if (!target || target.kind === "folder" || target.kind === "file" && !target.note) {
      items.push({ label: "Add folder", run: () => nameExplorerItem(destination, "folder") },
        { label: "Add file", run: () => nameExplorerItem(destination, "file") });
    }
    if (!target) items.push({ label: "New chat", run: () => activateFromExplorer(() => open(newChat)) });
    else if (target.kind === "folder") items.push({
      label: target.folder.open ? "Collapse folder" : "Expand folder", run: () => { target.folder.open = !target.folder.open; },
    }, entryDeleteAction(target));
    else if (target.kind === "file") {
      const id = target.id;
      const imageFile = id ? image(id) : undefined;
      const source = id ? resource(id) ?? imageFile : undefined;
      if (id && source && (session.availableResourceIds.includes(id) || imageFile)) {
        items.push({ label: "Open file", run: () => activateFromExplorer(() => open(id)) },
          { label: "Change parent", run: () => openParentChange({ kind: source.kind, id: parseUuid(id) }) });
      }
      if (target.anchor && !target.note) {
        const anchor = target.anchor;
        items.push({ label: "Jump to anchor", run: () => activateFromExplorer(() => { void jump(anchor); }) });
      } else if (!target.note && source?.parent) {
        const parent = source.parent;
        items.push({ label: "Open parent", run: () => activateFromExplorer(() => {
          if (valid(parent.id)) open(parent.id);
          else report("The parent is unavailable.");
        }) });
      }
      if (target.note) {
        const note = target.note;
        items.push({ label: note.anchor ? "Jump to anchor" : "Open parent", run: () => activateFromExplorer(() => { void jumpFromNote(note); }) });
        if (session.availableResourceIds.includes(note.id)) {
          items.push({ label: "Rename file", run: () => nameExplorerItem(destination, "file", target.path) });
        }
        items.push(...removalActions({ kind: "note", id: note.id }, explorer));
      } else if (!id || session.availableResourceIds.includes(id) || imageFile?.storage === "user") {
        items.push({ label: "Rename file", run: () => nameExplorerItem(destination, "file", target.path) },
          entryDeleteAction(target));
      }
    } else items.push(...removalActions(target, explorer));
    showMenu(explorer, event, "Explorer actions", items);
  }
  function nameExplorerItem(destination: string, kind: "file" | "folder", original?: string) {
    const title = original ? "Rename file" : kind === "folder" ? "Add folder" : "Add file";
    const dialog = makeDialog(explorer, title);
    const form = element("form");
    const name = element("input");
    const label = element("label", "wb-detail-field", kind === "folder" ? "Folder name" : "File name");
    if (original) {
      name.value = original.split("/").at(-1)!;
      form.append(element("p", undefined, original));
    }
    label.append(name);
    const error = element("p");
    error.setAttribute("role", "alert");
    const submit = element("button", "wb-button", title);
    submit.type = "submit";
    const cancel = button("Cancel", () => dialog.close());
    form.append(label, error, submit, cancel);
    dialog.append(form);
    form.addEventListener("submit", async event => {
      event.preventDefault();
      if (submit.disabled) return;
      submit.disabled = cancel.disabled = true;
      error.textContent = "";
      try {
        if (original) {
          await Promise.all([...pendingWrites]);
          await host.renameFile(original, name.value);
        } else await host.createEntry(destination, name.value, kind);
        for (const folder of tree.querySelectorAll<HTMLDetailsElement>("details[data-folder-path]")) {
          if (folder.dataset.folderPath === destination) folder.open = true;
        }
        dialog.close();
        await update();
      } catch (reason) {
        error.textContent = fileActionError(reason);
        submit.disabled = cancel.disabled = false;
        name.focus();
      }
    });
    dialog.addEventListener("cancel", event => { if (submit.disabled) event.preventDefault(); });
    dialog.showModal();
    name.focus();
    if (original) {
      const extension = name.value.lastIndexOf(".");
      name.setSelectionRange(0, extension > 0 ? extension : name.value.length);
    }
  }
  function entryDeleteAction(target: Extract<ExplorerTarget, { kind: "file" | "folder" }>): ContextAction {
    const { path, kind } = target;
    const label = "Delete " + kind;
    async function checkEdits() {
      await Promise.all([...pendingWrites]);
      const pending = target.kind === "file" ? target.id && unsaved.has(target.id) :
        session.forest.resources.some(file => unsaved.has(file.resourceId) && file.relativePath.toLowerCase().startsWith(path.toLowerCase() + "/"));
      if (pending) throw new Error(`Save your Markdown changes before deleting the ${kind}.`);
    }
    async function confirm() {
      await checkEdits();
      const { version, research } = await host.planEntryDeletion(path, kind);
      if (!explorer.isConnected) return;
      const dialog = makeDialog(explorer, label);
      dialog.append(element("p", undefined, path));
      if (kind === "folder") dialog.append(element("p", undefined, "This permanently deletes the folder, its files, and its subfolders."));
      if (research?.chats.length) {
        dialog.append(element("p", undefined, "Deleting this PDF also deletes the following saved research."), removalList(session, research));
      }
      const error = element("p");
      error.setAttribute("role", "alert");
      const cancel = button("Cancel", () => dialog.close());
      const remove = button(label, async () => {
        remove.disabled = cancel.disabled = true;
        try {
          await checkEdits();
          await host.deleteEntry(path, kind, version);
          dialog.close();
          await update();
        } catch (reason) {
          if (dialog.open) { error.textContent = fileActionError(reason); cancel.disabled = false; cancel.focus(); }
          else report(fileActionError(reason));
        }
      });
      dialog.addEventListener("cancel", event => { if (cancel.disabled) event.preventDefault(); });
      dialog.append(error, cancel, remove);
      dialog.showModal();
      cancel.focus();
    }
    return { label, run: () => { void confirm().catch(reason => report(fileActionError(reason))); } };
  }
  explorer.addEventListener("contextmenu", event => explorerContext(event));
  explorer.addEventListener("keydown", event => {
    if (event.target !== explorer || !contextKey(event)) return;
    event.preventDefault();
    explorer.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
  });
  toolbar.append(toggle, actions);
  const discovery = mountDiscovery({ toolbar: actions, host, session: () => session, current: () => selectedEntry, open, jump, refresh: update });
  body.append(collapsedWindows, viewport);
  workspace.append(toolbar, status, anchorPicker, notification, body);
  root.replaceChildren(workspace);
  report("");

  function resource(id: string) { return session.forest.resources.find(entry => entry.resourceId === id); }
  function image(id: string) { return session.images?.find(entry => entry.id === id); }
  function chat(id: string) { return summaries.get(id); }
  function readConversation(id: string, force = false) {
    const view = conversations.get(id);
    if (!view || !chat(id)) return Promise.resolve();
    const activeRead = readingChats.get(id);
    if (activeRead) return activeRead;
    if (!force && transcripts.has(id)) return Promise.resolve();
    const read = host.readChat(id).then(record => {
      if (disposed || conversations.get(id) !== view) return;
      transcripts.set(id, record);
      previewSession = undefined;
      view.update(record);
    }, error => { if (conversations.get(id) === view) view.failed(error); })
      .finally(() => { if (readingChats.get(id) === read) readingChats.delete(id); });
    readingChats.set(id, read);
    return read;
  }
  function sourceId(id: string) {
    const draft = drafts.get(id);
    if (draft?.kind === "unanchored-branch") return draft.chatId;
    if (draft) return draft.kind === "source" ? draft.anchor.source.resourceId : draft.anchor.chatId;
    if (id.startsWith(newChat + "/")) return id.slice(newChat.length + 1);
    const parent = chat(id)?.reference?.parent;
    return parent?.kind !== "chat" ? parent?.id : undefined;
  }
  function isConversation(id: string) { return id === newChat || id.startsWith(newChat + "/") || !!chat(id); }
  function valid(id: string) {
    return !!resource(id) || !!image(id) || !!chat(id) || drafts.has(id) || id === newChat ||
      (id.startsWith(newChat + "/") && !!(resource(sourceId(id)!) ?? image(sourceId(id)!)));
  }
  function openDraft(parent: ChatDraft) {
    const id = newChat + "/" + crypto.randomUUID();
    drafts.set(id, parent); open(id);
  }
  async function reviewMarkdownAnchor(anchor?: PassageAnchorV1): Promise<string | null | undefined> {
    if (anchor?.kind !== "markdown-text") return;
    const review = await host.previewMarkdownAnchor(anchor);
    if (!review) return;
    const dialog = makeDialog(root, "Share Markdown Anchor");
    const details = element("dl");
    details.append(element("dt", "", "Current focus"), element("dd", "", review.currentLabel),
      element("dt", "", "Proposed shared focus"), element("dd", "", review.label));
    dialog.append(element("p", "", "Use the proposed span as the focus for all branches from this link?"), details,
      button("Cancel", () => dialog.close()), button("Use shared span", () => dialog.close("approved")));
    return new Promise(resolve => {
      dialog.addEventListener("close", () => resolve(dialog.returnValue === "approved" ? review.version : null), { once: true });
      dialog.showModal();
    });
  }
  async function explain(parent:ChatParentV1, question:string) {
    if (!host.askTarget) throw new Error("Passage questions are unavailable.");
    const active = dock.activePanel?.id;
    const approval = await reviewMarkdownAnchor(parent.kind === "source" ? parent.anchor : undefined);
    if (approval === null) return;
    const openedAt = Date.now();
    const result = await host.askTarget(parent,question || "Explain this",
      {maximumSourceContext:"passage",requestWebSearch:false,resourceIds:[]}, undefined, approval);
    await update();
    if (dock.activePanel?.id===active) openNewConversation(result.chatId, openedAt);
  }
  function openNewConversation(id: string, openedAt: number, peer?: IDockviewPanel) {
    // Label generation can begin while the new conversation is still opening.
    conversationStarts.set(id, openedAt);
    try { open(id, peer); }
    finally { conversationStarts.delete(id); }
  }
  async function savePassage(anchor: PassageAnchorV1, body: string) {
    if (!host.saveNote) throw new Error("Saving Markdown documents is unavailable.");
    const approval = await reviewMarkdownAnchor(anchor);
    if (approval === null) return;
    await host.saveNote(anchor, "", body, approval);
    await update();
  }
  async function jump(anchor: PassageAnchorV1, pulse = false) {
    if (anchor.kind === "chat-text" || anchor.kind === "whole-answer") {
      open(anchor.chatId);
      await readConversation(anchor.chatId);
      return await conversations.get(anchor.chatId)?.jump(anchor, pulse) ?? false;
    } else {
      open(anchor.source.resourceId);
      if (anchor.kind === "image-region") {
        if (image(anchor.source.resourceId)?.revision !== anchor.revision) return false;
        return await imagePanels.get(anchor.source.resourceId)?.jump(anchor.region, pulse) ?? false;
      }
      if (anchor.kind !== "markdown-text") return await readers.get(anchor.source.resourceId)?.jump(anchor, pulse) ?? false;
      else {
        const document = documents.get(anchor.source.resourceId);
        if (!document) return false;
        try {
          const { editor, revision } = await document;
          return await editor.jump(anchor.text, revision() === anchor.revision, pulse, anchor.redirectPath);
        } catch (error) {
          if (!pulse) report(String(error));
          return false;
        }
      }
    }
  }
  async function jumpFromNote(note: Pick<NoteRecordV1, "parent" | "anchor">) {
    const anchor = note.anchor;
    if (!anchor) {
      if (note.parent && valid(note.parent.id)) open(note.parent.id);
      else report("The parent is unavailable.");
      return;
    }
    const available = "source" in anchor
      ? session.availableResourceIds.includes(anchor.source.resourceId) || !!image(anchor.source.resourceId)
      : !!chat(anchor.chatId);
    try { if (available && await jump(anchor)) return; }
    catch { /* Keep the note open when its source cannot be read. */ }
    const excerpt = "text" in anchor ? ` Saved selection: ${visiblePassageText(anchor.text)}` : "";
    report("The anchor is unavailable." + excerpt);
  }
  function openNote(note: NoteRecordV1, dialogRoot = workspace) {
    if (note.relativePath) { open(note.id); return; }
    const target = note.anchor ?? note.parent;
    if (target) noteDialog(target, note, dialogRoot);
  }
  function noteDialog(target: PassageAnchorV1 | ForestNodeRef, existing?:NoteRecordV1, dialogRoot = workspace) {
    const dialog = element("dialog", "wb-note-dialog");
    dialog.setAttribute("aria-label", existing ? "Edit Markdown document" : "Add Markdown document");
    const form = element("form");
    const title = element("input"); title.placeholder = "Title (optional)"; title.setAttribute("aria-label", "Document title");
    const body = element("textarea"); body.rows = 5; body.required = true; body.placeholder = "Write Markdown…"; body.setAttribute("aria-label","Markdown content");
    if (existing) { title.value=existing.title || ""; body.value=existing.body; }
    const save = element("button", "wb-button", "Save document"); save.type = "submit";
    const message = element("p"); message.setAttribute("role","alert");
    form.append(title, body);
    if (existing) form.append(button(existing.anchor ? "Jump to anchor" : "Open parent", () => {
      dialog.close();
      if (dialogRoot === explorer) activateFromExplorer(() => jumpFromNote(existing));
      else void jumpFromNote(existing);
    }));
    form.append(save, button("Cancel", () => dialog.close()), message);
    dialog.append(form); dialogRoot.append(dialog);
    dialog.addEventListener("close", () => dialog.remove(), {once:true});
    form.addEventListener("submit", async event => {
      event.preventDefault(); if (!body.value.trim() || save.disabled) return;
      save.disabled = true;
      try {
        let created: string | undefined;
        if (existing) {
          if (!host.updateNote) throw new Error("Editing Markdown documents is unavailable.");
          await host.updateNote(existing.id,title.value.trim(),body.value);
        } else if ("id" in target && host.saveNodeNote) {
          created = await host.saveNodeNote(target, title.value.trim(), body.value);
        } else if (!("id" in target) && host.saveNote) {
          const approval = await reviewMarkdownAnchor(target);
          if (approval === null) { save.disabled = false; return; }
          created = await host.saveNote(target, title.value.trim(), body.value, approval);
        } else throw new Error("Saving Markdown documents is unavailable.");
        await update(); dialog.close();
        if (created) {
          const id = created;
          if (dialogRoot === explorer) activateFromExplorer(() => open(id));
          else open(id);
        }
      } catch (reason) { message.textContent = String(reason); save.disabled = false; }
    });
    dialog.showModal(); body.focus();
  }
  function title(id: string) {
    const file = resource(id) ?? image(id);
    if (file) return file.relativePath.split("/").pop()!;
    const conversation = chat(id);
    if (conversation) return chatTitle(conversation);
    const draft = drafts.get(id);
    if (draft && draft.kind !== "unanchored-branch") return "Anchored conversation";
    return sourceId(id) ? "Unanchored conversation" : "New chat";
  }
  function add(id: string, position?: AddPanelPositionOptions) {
    return dock.addPanel({
      id, component, title: title(id), position: position ?? { direction: "right" }, minimumWidth: 120, minimumHeight: 80,
    });
  }
  function open(id: string, sameGroup?: IDockviewPanel) {
    if (!ready || disposed || !valid(id)) return;
    let panel = dock.getPanel(id);
    if (!panel) {
      const parent = sourceId(id);
      let source = parent ? dock.getPanel(parent) : undefined;
      if (parent && !source && resource(parent)) source = add(parent);
      const peer = sameGroup ?? (source && chat(source.id) ? source :
        dock.panels.find(other => valid(other.id) && isConversation(other.id) === isConversation(id) && (!source || source.group !== other.group)));
      const position: AddPanelPositionOptions | undefined = peer ? { referencePanel: peer.id }
        : source ? { referencePanel: source.id, direction: viewport.clientWidth < 630 ? "below" : "right" } : undefined;
      panel = add(id, position);
    }
    entryWindows.expand(panel.group);
    focusWorkbenchPanel(panel, panelElements.get(id)!);
  }
  function move(position: "right" | "bottom") {
    const active = dock.activePanel;
    if (!active) return;
    const group = active.group.panels.length > 1 ? active.group : dock.groups.find(group => group !== active.group);
    if (group) active.api.moveTo({ group, position });
  }
  function updateControls() {
    if (!dock) return;
    updateExplorerToggle();
    entryWindows.refreshTitles();
    for (const [id, item] of sidebarItems) {
      if (selectedEntry === id) item.setAttribute("aria-current", "page");
      else item.removeAttribute("aria-current");
      item.toggleAttribute("data-unread",unread.has(id));
      const description = [item.dataset.description, unread.has(id) ? "Unread answer" : ""].filter(Boolean).join(" ");
      if (description) item.setAttribute("aria-description",description);
      else item.removeAttribute("aria-description");
    }
  }
  let treeSignature = "";
  function renderTree() {
    const signature = JSON.stringify([session.folders, session.otherFiles, session.forest.resources, session.images, session.availableResourceIds, session.forest.trees.map(t => [t.id,t.root]),
      session.chats.map(c => [c.id,c.treeId,c.reference,c.location,c.title,c.bookmarked]), session.notes, session.anchors]);
    if (signature === treeSignature) return;
    treeSignature = signature;
    drawForestTree(tree, session, sidebarItems, {
      open: id => activateFromExplorer(() => open(id)),
      jump: anchor => activateFromExplorer(() => jump(anchor)),
      edit: note => openNote(note, explorer),
      context: explorerContext,
      unsupportedFile: path => report(`Drawbridge can open PDFs, Markdown, and supported images. ${path} is available in Explorer.`) });
    updateControls();
  }

  function persist() {
    if (!ready || disposed || document.fullscreenElement || workspace.querySelector("[data-fullscreen-pending]") || !viewport.clientWidth || !viewport.clientHeight) return;
    const snapshot: Snapshot = { version: 1, explorerOpen: !!dock.getPanel(explorerId), explorerWidth: explorerLayout.preferredWidth,
      explorerAutomaticallyCollapsed: explorerLayout.automaticallyCollapsed, dock: persistentLayout(dock.toJSON()),
      selectedEntry, readers: Object.fromEntries(readerState),
      drafts: Object.fromEntries([...drafts].filter(([id]) => dock.getPanel(id))), unread:[...unread], collapsedGroups: entryWindows.collapsedIds() };
    saveQueue = saveQueue.then(() => host.saveLayout(snapshot)).catch(() => {
      if (!disposed) report("The workbench layout could not be saved.");
    });
  }
  function update() {
    refreshQueue = refreshQueue.catch(() => {}).then(async () => {
      if (disposed) return;
      const next = await host.refresh();
      if (disposed) return;
      const previous = summaries;
      summaries = new Map(next.chats.map(chat => [chat.id, chat]));
      const removed = session.chats.filter(c => !summaries.has(c.id));
      let newUnread = false;
      for (const c of next.chats) {
        const latest = c.latestAttempt;
        const prior = previous.get(c.id)?.latestAttempt;
        if (latest?.status === "completed" && (prior?.id !== latest.id || prior.status !== "completed") && dock.activePanel?.id !== c.id) {
          unread.add(c.id);
          newUnread = true;
          notification.hidden = false;
          noticeText.textContent = "Answer ready in " + chatTitle(c) + ".";
        }
      }
      session = next;
      for (const c of removed) { unread.delete(c.id); dock.getPanel(c.id)?.api.close(); }
      for (const file of next.forest.resources) {
        const panel = dock.getPanel(file.resourceId);
        if (!panel) continue;
        if (file.deleted) { panel.api.close(); continue; }
        const tabTitle = title(file.resourceId);
        if (panel.title !== tabTitle) panel.api.setTitle(tabTitle);
        readers.get(file.resourceId)?.relocate(file.relativePath);
        const document = documents.get(file.resourceId);
        if (document) void document.then(async ({ editor, relocate, refreshParent, revision }) => {
          if (relocate(file.relativePath)) editor.relocate(file.relativePath);
          refreshParent();
          if (file.revision !== revision()) await editor.syncExternalText();
        }).catch(() => {});
      }
      for (const [id, view] of imagePanels) {
        const file = image(id);
        const panel = dock.getPanel(id);
        if (!file) { panel?.api.close(); continue; }
        const tabTitle = title(id);
        if (panel && panel.title !== tabTitle) panel.api.setTitle(tabTitle);
        view.update(file);
      }
      renderTree();
      discovery.refresh();
      await Promise.all([...conversations].map(async ([id, view]) => {
        const prior = previous.get(id);
        const old = prior?.latestAttempt;
        const summary = chat(id);
        if (summary) view.updateSummary(summary);
        const nextAttempt = summary?.latestAttempt;
        if (JSON.stringify(prior?.reference) !== JSON.stringify(summary?.reference) ||
          nextAttempt?.id !== old?.id || nextAttempt?.status !== old?.status || nextAttempt?.status === "running") await readConversation(id, true);
        else view.update(transcripts.get(id));
      }));
      for (const view of readers.values()) view.draw();
      for (const doc of documents.values()) void doc.then(({editor}) => editor.refreshPassages(), () => {});
      updateChatBadges();
      if (newUnread) persist();
      schedule();
    });
    return refreshQueue;
  }
  function schedule() {
    clearTimeout(timer);
    if (!disposed && session.chats.some(c => c.labelPending || c.latestAttempt?.status === "running" || c.latestAttempt?.status === "queued")) timer = setTimeout(() => {
      void update().catch(() => { if (!disposed) { report("Could not refresh conversations."); schedule(); } });
    }, 400);
  }
  function makePdf(file: ResourceRecord): PanelContent {
    async function storeCapture(selected: { anchor: PassageAnchorV1; capture?: Blob }) {
      if (selected.anchor.kind === "pdf-region" && selected.capture) {
        if (!host.saveRegion) throw new Error("Image storage is unavailable.");
        await host.saveRegion(selected.anchor.screenshotId, new Uint8Array(await selected.capture.arrayBuffer()), selected.anchor);
      }
    }
    const view = createReader({
      removePassage: remove,
      canUseParentAnchor: () => choosingAnchorIn(file.resourceId),
      useParentAnchor: selected => { void useParentAnchor(selected.anchor, selected.capture); },
      previewText,
      file, load: () => host.readResource(file.resourceId), saved: readerState.get(file.resourceId),
      sourceContext: () => resource(file.resourceId)?.sourceContext,
      async saveSourceContext(range) {
        await host.setPdfSourceContext(file.resourceId, range);
        await update();
      },
      save(state) { readerState.set(file.resourceId, state); persist(); },
      async ask(selected) {
        if (!selected) { open(sourceDraft(file.resourceId)); return; }
        await storeCapture(selected); openDraft({ kind: "source", anchor: selected.anchor });
      },
      async explain(selected, question) { await storeCapture(selected); await explain({kind:"source",anchor:selected.anchor}, question); },
      async note(selected, body) { await storeCapture(selected); await savePassage(selected.anchor, body); },
      recognize: host.runMedia ? selected => {
        if (selected.anchor.kind !== "pdf-region") return;
        const screenshotId = selected.anchor.screenshotId;
        void storeCapture(selected).then(() => {
          if (!disposed) tools?.show("ocr", { kind: "ocr", screenshotId });
        }).catch(error => report(String(error)));
      } : undefined,
      openAnchors: openAnchoredBranches,
      marks() {
        const entries: ReaderMark[] = [];
        for (const c of session.chats) {
          const anchor = c.reference?.anchor;
          if ((anchor && (anchor.kind === "pdf-text" || anchor.kind === "pdf-region")) && anchor.source.resourceId === file.resourceId)
            entries.push({ id:c.id, label:chatTitle(c), unread:unread.has(c.id), anchor, open:() => open(c.id) });
        }
        for (const n of session.notes ?? []) {
          const anchor = n.anchor;
          if ((anchor?.kind === "pdf-text" || anchor?.kind === "pdf-region") && anchor.source.resourceId === file.resourceId)
            entries.push({ id:n.id, label:n.title || n.body, anchor, open:() => openNote(n) });
        }
        for (const child of anchoredFileEntries(session)) {
          const anchor = child.anchor;
          if ((anchor.kind === "pdf-text" || anchor.kind === "pdf-region") && anchor.source.resourceId === file.resourceId) {
            entries.push({ id: child.id, label: child.label, anchor, open: () => open(child.id) });
          }
        }
        for (const h of session.anchors ?? []) {
          const anchor=h.anchor;
          if ((anchor.kind==="pdf-text" || anchor.kind==="pdf-region") && anchor.source.resourceId===file.resourceId)
            entries.push({id:h.id,label:"Highlight",anchor,open:() => annotations(anchor)});
        }
        const groups = new Map<string,ReaderMark>();
        for (const entry of entries) {
          const key = anchorKey(entry.anchor);
          const existing=groups.get(key);
          if (existing) { existing.label+=" · "+entry.label; existing.open=() => annotations(entry.anchor); existing.unread ||= entry.unread; }
          else groups.set(key,entry);
        }
        return [...groups.values()];
      },
    });
    readers.set(file.resourceId, view);
    return { element: view.element, refreshDocument: view.refreshDocument, dispose() { readers.delete(file.resourceId); view.dispose(); } };
  }

  function makeMarkdown(file: ResourceRecord): PanelContent {
    const panel = element("section", "wb-panel wb-markdown-panel");
    panel.textContent = "Loading…";
    let closed = false;
    let mounted: ReturnType<typeof mountMarkdown> | undefined;
    const loading = host.readResource(file.resourceId).then(({ content, resource: loadedResource }) => {
      if (closed || typeof content !== "string") throw new Error("Markdown unavailable");
      let revision = loadedResource.revision;
      let writing = loadedResource;
      let saving = Promise.resolve();
      let failed = false;
      async function markdownAnchor(text: MarkdownAnchorV1["text"]): Promise<MarkdownAnchorV1> {
        await saving;
        if (failed) throw new Error("Save or reopen the document before annotating it.");
        return {version:1,kind:"markdown-text",source:{kind:"markdown",resourceId:writing.resourceId,relativePath:writing.relativePath},revision,text};
      }
      const editor = mountMarkdown(panel, {
        canUseParentAnchor: () => choosingAnchorIn(writing.resourceId),
        async useParentAnchor(text) {
          try { useParentAnchor(await markdownAnchor(text)); }
          catch (reason) { report(fileActionError(reason)); }
        },
        async note(text, body) { await savePassage(await markdownAnchor(text),body); },
        async explain(text, question) { await explain({kind:"source",anchor:await markdownAnchor(text)},question); },
        removePassage: remove,
        onPassageContext: deletionContext,
        savedPassages() {
          return [...savedPassages().values()].map(entry => entry.anchor)
            .filter((anchor): anchor is MarkdownAnchorV1 => anchor.kind === "markdown-text" && !anchor.redirectPath && anchor.source.resourceId === writing.resourceId)
            .map(anchor => ({anchor, preview: previewText(anchor), sameRevision: revision === anchor.revision}));
        },
        async externalText() {
          await saving;
          if (failed) throw new Error("Unsaved changes. Copy your draft and reopen the current file.");
          const disk = await host.readResource(writing.resourceId);
          if (disk.resource.revision === revision || typeof disk.content !== "string") return;
          revision = disk.resource.revision;
          return disk.content;
        },
        async followAnchor(path) {
          let destinations: Awaited<ReturnType<ForestWorkbenchApi["resolveMarkdownRedirect"]>>;
          try { destinations = await host.resolveMarkdownRedirect(path); }
          catch { destinations = []; }
          if (closed) return;
          if (destinations.some(({ node }) => node && !valid(node.id))) await update();
          if (closed) return;
          chooseAnchorDestination(panel, (destinations.length ? destinations : [{ path }]).map(({ path, node }) =>
            node && valid(node.id) ? { title: resource(node.id)?.title || title(node.id), kind: node.kind, open: () => open(node.id) }
              : { title: path }));
        },
        async openLink(href) {
          if (href.startsWith("drawbridge:chat/")) {
            const id = href.slice("drawbridge:chat/".length);
            if (chat(id)) open(id); else report("Linked conversation unavailable.");
            return;
          }
          const parts = writing.relativePath.split("/").slice(0, -1);
          if (/[:\\?#]/.test(href) || href.startsWith("/")) { report("Choose a forest-relative file link."); return; }
          let target;
          try { target = decodeURIComponent(href); } catch { report("Invalid file link."); return; }
          if (/[:\\?]/.test(target) || target.startsWith("/")) { report("Choose a forest-relative file link."); return; }
          for (const part of target.split("/")) {
            if (part === "..") {
              if (!parts.length) { report("File link leaves the forest."); return; }
              parts.pop();
            } else if (part && part !== ".") parts.push(part);
          }
          const relativePath = parts.join("/").toLowerCase();
          if (relativePath.startsWith(".meta/")) {
            try {
              const node = await host.resolveNodePath(relativePath);
              if (node && !valid(node.id)) await update();
              if (node && valid(node.id)) { open(node.id); return; }
            } catch { /* The Forest or linked record may no longer be available. */ }
            report("Linked Forest Node unavailable.");
            return;
          }
          const candidate = session.forest.resources.find(entry =>
            entry.relativePath.toLowerCase() === relativePath && session.availableResourceIds.includes(entry.resourceId));
          const linkedImage = session.images?.find(entry => entry.storage === "user" && entry.relativePath.toLowerCase() === relativePath);
          if (candidate) open(candidate.resourceId);
          else if (linkedImage) open(linkedImage.id);
          else report("Linked file unavailable.");
        },
        complete: (...args) => host.complete(...args),
        name: file.relativePath, content,
        change(text) {
          saving = saving.then(async () => {
            try { revision = await host.writeMarkdown(writing.resourceId, revision, text); }
            catch {
              writing = await host.recoverMarkdown(file.resourceId, text);
              revision = writing.revision;
              await update();
              const heading = panel.querySelector("h1");
              if (heading) heading.textContent = writing.relativePath;
              const actions = panel.querySelector(".md-file-actions");
              if (actions && !actions.querySelector(".wb-recovery-link")) actions.prepend(button("Open recovered copy", () => open(writing.resourceId), "wb-recovery-link"));
              report("The file changed on disk. Your draft was saved in " + writing.relativePath);
            }
            unsaved.delete(file.resourceId);
            failed = false;
          }).catch(error => { failed = true; unsaved.add(file.resourceId); report("Unsaved Markdown. " + String(error)); });
          const write = saving;
          pendingWrites.add(write);
          void write.finally(() => pendingWrites.delete(write));
        },
        async ask(text) {
          await saving;
          if (failed) throw new Error("Save or reopen the document before asking.");
          if (text) openDraft({ kind: "source", anchor: { version: 1, kind: "markdown-text",
            source: { kind: "markdown", resourceId: writing.resourceId, relativePath: writing.relativePath }, revision, text } });
          else open(sourceDraft(writing.resourceId));
        },
        async propose(selection, instruction, signal) {
          await saving;
          signal.throwIfAborted();
          if (failed) throw new Error("The file has unsaved changes.");
          const requestId = crypto.randomUUID();
          const cancel = () => { void host.cancelProposal(requestId).catch(error => report(String(error))); };
          signal.addEventListener("abort", cancel, { once: true });
          const answer = await host.proposeMarkdown(writing.resourceId, revision, selection, instruction, requestId)
            .finally(() => signal.removeEventListener("abort", cancel));
          if (answer.createdFile) await update();
          const edits = answer.edits.map((edit, index) => ({ section: "Passage " + (index + 1), from: edit.from, to: edit.to,
            original: edit.before, replacement: edit.replacement, stale: false }));
          return { edits, extractedFile: answer.createdFile?.relativePath };
        },
      });
      mounted = editor;
      const parentOfDocument = () => session.notes?.find(note => note.id === file.resourceId && note.relativePath)
        ?? session.forest.resources.find(entry => entry.resourceId === file.resourceId);
      const parentButton = button("", () => {
        const latest = parentOfDocument();
        if (latest) void jumpFromNote(latest);
      }, "wb-source-link");
      function refreshParent() {
        const latest = parentOfDocument();
        parentButton.hidden = !latest?.parent && !latest?.anchor;
        parentButton.textContent = latest?.anchor ? "Jump to anchor" : "Open parent";
      }
      panel.querySelector(".md-filebar")?.append(parentButton);
      refreshParent();
      for (const id of markdownChatLinks(content)) {
        const source = chat(id);
        if (source) panel.querySelector(".md-filebar")?.append(button("Open conversation · " + chatTitle(source), () => open(id), "wb-source-link"));
      }
      return { editor, revision: () => revision, refreshParent, relocate(relativePath: ResourceRecord["relativePath"]) {
        if (writing.resourceId !== file.resourceId || writing.relativePath === relativePath) return false;
        writing = { ...writing, relativePath };
        return true;
      } };
    });
    void loading.catch(error => { if (!closed) panel.textContent = "Could not open file. " + String(error); });
    documents.set(file.resourceId, loading);
    return { element: panel, refreshDocument() { mounted?.refreshDocument(); },
      dispose() { closed = true; mounted?.dispose(); documents.delete(file.resourceId); } };
  }
  let submittedDraft: string | undefined;
  function makeConversation(id: string): PanelContent {
    const openedAt = conversationStarts.get(id) ?? Date.now();
    const parent = sourceId(id);
    const conversation = chat(id);
    function related() {
      const draft = drafts.get(id);
      const reference = chat(id)?.reference;
      const parent = sourceId(id);
      const source = parent ? resource(parent) ?? image(parent) : undefined;
      const ancestors: ChatSummary[] = [];
      let parentChat = draft?.kind === "unanchored-branch" ? chat(draft.chatId)
        : draft?.kind === "branch" ? chat(draft.anchor.chatId)
        : reference?.parent.kind === "chat" ? chat(reference.parent.id) : undefined;
      while (parentChat && !ancestors.includes(parentChat)) {
        ancestors.unshift(parentChat);
        const next = parentChat.reference?.parent;
        parentChat = next?.kind === "chat" ? chat(next.id) : undefined;
      }
      return {
        anchor: (draft && "anchor" in draft ? draft.anchor : undefined) ?? reference?.anchor,
        source: parent && source ? { id: parent, label: source.relativePath } : undefined,
        unavailable: !!parent && !!resource(parent) && !session.availableResourceIds.includes(parent),
        ancestors,
      };
    }
    const view = createConversation({
      removePassage: remove,
      canUseParentAnchor: () => choosingAnchorIn(id),
      useParentAnchor,
      onPassageContext: deletionContext,
      previewText,
      summary: conversation, chat: transcripts.get(id), open, related,
      openSource: anchor => { void jump(anchor); },
      openedAt,
      sessionId: session.sessionId,
      openModelCalls: selection => showModelCalls(workspace, selection, undefined, session.sessionId),
      branch: host.askTarget ? anchor => openDraft({kind:"branch", anchor}) : undefined,
      explain: host.askTarget ? (anchor,question) => explain({kind:"branch",anchor},question) : undefined,
      note: savePassage,
      branches: () => session.chats.filter(c => c.reference?.parent.kind === "chat" && c.reference.parent.id === id)
        .map(chat => ({ chat, unread: unread.has(chat.id) })),
      marks: () => [
        ...session.chats.map(c => c.reference?.anchor),
        ...(session.notes ?? []).map(n=>n.anchor),
        ...anchoredFileEntries(session).map(file => file.anchor),
        ...(session.anchors ?? []).map(h=>h.anchor),
      ].filter((a): a is ChatTextAnchorV1|WholeAnswerAnchorV1 => (a?.kind==="chat-text" || a?.kind==="whole-answer") && a.chatId===id),
      openAnchors: openAnchoredBranches,
      draftTitle: title(id),
      updateDetails: host.updateChat ? async (label, bookmarked) => {
        await host.updateChat!(id, label, bookmarked);
        await update();
      } : undefined,
      async updateSourceContext(mode) {
        await host.setConversationSourceContext(id, mode);
        await update();
      },
      async reviewMarkdownEdit(attemptId, decision) {
        await host.reviewMarkdownEdit(id, attemptId, decision);
        await update();
        await readConversation(id, true);
      },
      retry: conversation && host.retry ? async (questionId,attemptId) => { await host.retry!(conversation.id,questionId,attemptId); await update(); } : undefined,
      research: {
        openImage: (url, chatId, attemptId) => host.openWebEvidence(chatId, attemptId, url, "image-result"),
        async openSource(source, chatId, attemptId) {
          if (source.kind === "web") return host.openWebEvidence(chatId, attemptId, source.id);
          if (source.kind === "unavailable") throw new Error("Exact location unavailable");
          if (source.kind === "chat") {
            const record = await host.readChat(source.anchor.chatId).catch(() => undefined);
            const target = record?.turns.flatMap(({ question, attempt }) => attempt.status === "completed" ? [question, attempt.answer] : [question])
              .find(message => message.id === source.anchor.messageId && message.revision === source.anchor.revision);
            if (!target || target.text.slice(source.anchor.text.from, source.anchor.text.to) !== source.anchor.text.quote) throw new Error("Exact location unavailable");
            if (!await jump(source.anchor, true)) throw new Error("Exact location unavailable");
            return;
          }
          if (source.anchor.kind === "image-region") {
            if (!await jump(source.anchor, true)) throw new Error("Exact location unavailable");
            return;
          }
          const file = resource(source.anchor.source.resourceId);
          if (!file || !session.availableResourceIds.includes(file.resourceId)) throw new Error("Exact location unavailable");
          const current = await host.readResource(file.resourceId);
          if (current.resource.revision !== source.anchor.revision) throw new Error("Exact location unavailable");
          if (!await jump(source.anchor, true)) throw new Error("Exact location unavailable");
        },
      },
      async ask(question, _scope, modelFileId) {
        if (!conversation && isRasterise(question)) throw new Error("Start the conversation before creating a cheat sheet.");
        const draft = drafts.get(id);
        if (draft && !host.askTarget) throw new Error("Passage questions are unavailable.");
        const page = parent ? readerState.get(parent)?.page : undefined;
        const location = page && !conversation && !draft
          ? { maximumSourceContext: "resource" as const, requestWebSearch: false, resourceIds: [], sourcePage: page - 1 }
          : undefined;
        const approval = await reviewMarkdownAnchor(draft?.kind === "source" ? draft.anchor : undefined);
        if (approval === null) return false;
        const result = draft ? await host.askTarget!(draft, question, undefined, modelFileId, approval)
          : await host.ask(parent ?? null, question, conversation?.id, location, modelFileId);
        await update();
        if (!disposed && !conversation) {
          const previouslyActive = dock.activePanel;
          const previouslyFocused = document.activeElement;
          const show = previouslyActive?.id === id;
          if (show) openNewConversation(result.chatId, openedAt, previouslyActive);
          submittedDraft = id;
          try { dock.getPanel(id)?.api.close(); }
          finally { submittedDraft = undefined; }
          if (show) open(result.chatId);
          else if (previouslyActive && dock.getPanel(previouslyActive.id)) {
            previouslyActive.api.setActive();
            if (previouslyFocused instanceof HTMLElement && previouslyFocused.isConnected)
              previouslyFocused.focus({preventScroll:true});
          }
          drafts.delete(id);
        }
      },
      async cancel(attemptId) { await host.cancel(attemptId); await update(); },
    });
    conversations.set(id, view);
    if (conversation) void readConversation(id);
    return view;
  }

  const resourceViews = { pdf: makePdf, markdown: makeMarkdown } satisfies Record<"pdf" | "markdown", (file: ResourceRecord) => PanelContent>;

  function imageRegionAnchor(id: string, region: ImageRegion, revision: ImageRegionAnchorV1["revision"]): ImageRegionAnchorV1 {
    const record = image(id);
    if (!record) throw new Error("Image storage is unavailable.");
    if (record.revision !== revision) throw new Error("The image changed. Select its region again.");
    return { version: 1, kind: "image-region",
      source: parseImageSource({ kind: "image", resourceId: record.id, relativePath: record.relativePath }),
      revision, region, screenshotId: parseUuid(crypto.randomUUID()) };
  }
  async function captureImage(id: string, region: ImageRegion, capture: Blob, revision: ImageRegionAnchorV1["revision"]): Promise<ImageRegionAnchorV1> {
    if (!host.saveRegion) throw new Error("Image storage is unavailable.");
    const anchor = imageRegionAnchor(id, region, revision);
    await host.saveRegion(anchor.screenshotId, new Uint8Array(await capture.arrayBuffer()), anchor);
    return anchor;
  }

  const workbench = mountWorkbenchDock(workspace, viewport, collapsedWindows, {
    onManualExpand: group => explorerLayout.manualExpand(group),
    getAnnouncement: ({ kind, panel }) => kind === "close" && panel.id === submittedDraft
      ? "Conversation started" : undefined,
    createWatermarkComponent: () => ({ element: element("p", "wb-empty", "Open a file in Explorer or start a chat."), init() {} }),
    createComponent({ id }) {
      if (id === explorerId) return { element: explorer, init() {} };
      const file = resource(id);
      const imageFile = image(id);
      const preview = imageFile && createImagePanel(imageFile, () => {
        if (!host.readImage) return Promise.reject(new Error("Image storage is unavailable."));
        return host.readImage(id);
      }, {
        ask: () => open(sourceDraft(id)),
        canUseParentAnchor: () => choosingAnchorIn(id),
        openAnchors: openAnchoredBranches,
        marks: () => [...savedPassages().values()].flatMap(({ anchor, notes, chats }) => {
          if (anchor.kind !== "image-region" || anchor.source.resourceId !== id || (!notes.length && !chats.length)) return [];
          const label = [...notes, ...chats].map(text => text.split("\n", 1)[0]).join(" · ");
          return [{ anchor, label }];
        }),
        async useParentAnchor(region, capture, revision) { await useParentAnchor(imageRegionAnchor(id, region, revision), capture); },
        ...(imageFile.storage === "user" ? {
          async note(region, body, capture, revision) { await savePassage(await captureImage(id, region, capture, revision), body); },
          async explain(region, question, capture, revision) { await explain({ kind: "source", anchor: await captureImage(id, region, capture, revision) }, question); },
          recognize: host.runMedia ? async (region, capture, revision) => {
            const anchor = await captureImage(id, region, capture, revision);
            if (!disposed) tools?.show("ocr", { kind: "ocr", screenshotId: anchor.screenshotId });
          } : undefined,
        } : {}),
      });
      if (preview) imagePanels.set(id, preview);
      const content: PanelContent = file && file.kind !== "image" ? resourceViews[file.kind](file) : preview || makeConversation(id);
      content.element.tabIndex = -1;
      panelElements.set(id, content.element);
      let location: { dispose(): void } | undefined;
      let released = false;
      const refreshDocument = () => queueMicrotask(() => { if (!released) content.refreshDocument?.(); });
      return { element: content.element, init({ api }) { location = api.onDidLocationChange(refreshDocument); },
        onShow: refreshDocument,
        dispose() {
          released = true; location?.dispose();
          panelElements.delete(id); conversations.delete(id); transcripts.delete(id); readingChats.delete(id);
          imagePanels.delete(id); content.dispose?.();
        } };
    },
  }, persist, report);
  dock = workbench.dock;
  const entryWindows = workbench.windows;
  const explorerLayout = trackExplorerLayout(dock, viewport, workspace, entryWindows, () => ready, persist);
  renderTree();
  const layoutListener = dock.onDidLayoutChange(({ reasons }) => {
    if (reasons.has("structure") || reasons.has("geometry") || reasons.has("activePanel")) explorerLayout.update();
    updateControls();
    persist();
  });
  function updateChatBadges() {
    for (const panel of dock.panels) {
      if (chat(panel.id)) {
        const text = (unread.has(panel.id) ? "● " : "") + title(panel.id);
        if (panel.title!==text) panel.api.setTitle(text);
      }
    }
    updateControls();
  }
  const activeListener = dock.onDidActivePanelChange(() => {
    const id = dock.activePanel?.id;
    if (id && valid(id)) selectedEntry = id;
    if (dock.activePanel && unread.delete(dock.activePanel.id)) {
      for (const view of readers.values()) view.draw();
      for (const [id,view] of conversations) view.update(transcripts.get(id));
      persist();
    }
    updateChatBadges();
  });
  async function restore() {
    let saved: unknown;
    try {
      saved = await host.loadLayout();
      if (disposed) return;
      if (saved != null) {
        const layout = saved as Snapshot;
        if (Array.isArray(layout.unread)) for(const id of layout.unread) if(chat(id)) unread.add(id);
        for (const [id,state] of Object.entries(layout.readers ?? {})) if (resource(id)) readerState.set(id,state);
        for (const [id,parent] of Object.entries(layout.drafts ?? {})) {
          if (!id.startsWith(newChat + "/")) continue;
          if (parent?.kind === "unanchored-branch" && chat(parent.chatId) ||
            (parent?.kind === "branch" || parent?.kind === "source") && parent.anchor) drafts.set(id, parent);
        }
        if (layout.version !== 1 || typeof layout.explorerOpen !== "boolean" || !layout.dock?.grid || !layout.dock.panels ||
          layout.dock.floatingGroups?.length || layout.dock.popoutGroups?.some(group => group.url !== entryWindowUrl) || layout.dock.edgeGroups ||
          Object.entries(layout.dock.panels).some(([id,panel]) =>
            (id !== explorerId && !valid(id)) || panel?.id !== id || panel.contentComponent !== component)) {
          throw new Error("Invalid forest layout");
        }
        if (layout.selectedEntry && valid(layout.selectedEntry)) selectedEntry = layout.selectedEntry;
        const explorerState = layout.dock.panels[explorerId];
        if (explorerState) explorerState.minimumWidth = explorerMinimumWidth;
        dock.fromJSON(layout.dock);
        await dock.popoutRestorationPromise;
        if (disposed) return;
        entryWindows.restore(layout.collapsedGroups);
        explorerLayout.restore(layout.explorerWidth, layout.explorerAutomaticallyCollapsed);
        // Older layouts stored Explorer visibility outside the Dockview grid.
        if (layout.explorerOpen && !dock.getPanel(explorerId)) showExplorer(false);
        ready = true;
      }
    } catch {
      if (disposed) return;
      dock.clear();
      report("Could not restore the saved layout. Opened the default layout.");
    }
    if (!ready) {
      showExplorer(false);
      ready = true;
      const first = session.availableResourceIds.find(id => !!resource(id));
      if (first) {
        open(first);
        const linked = session.chats.find(c => sourceId(c.id) === first);
        if (linked) { open(linked.id); dock.getPanel(first)?.api.setActive(); }
      }
    }
    explorerLayout.update();
    updateControls();
    discovery.enable();
    schedule();
  }
  const initialized = restore();
  const tools = host.runMedia && host.cancelMedia && host.saveMediaMarkdown ? providerTools(workspace, initial.sessionId, {
    run: host.runMedia,
    cancel: host.cancelMedia,
    async save(path, text) { await host.saveMediaMarkdown!(path, text); await update(); },
  }) : undefined;
  return { showExplorer, showProviderTools: (page?: ProviderToolPage) => tools?.show(page),
    closeProviderTools: () => tools?.close(), initialized, async flush() {
    await Promise.all(pendingWrites);
    if (unsaved.size) throw new Error("Markdown could not be saved. Keep a copy of your draft before closing.");
    await saveQueue;
  }, dispose() {
    if (disposed) return;
    persist();
    disposed = true;
    clearTimeout(timer);
    explorerLayout.dispose();
    layoutListener.dispose(); activeListener.dispose(); workbench.dispose(); workspace.remove();
  } };
}

