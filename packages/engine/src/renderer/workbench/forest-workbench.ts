import { DefaultTab } from "dockview";
import { confirmSavedChanges, saveIndicator } from "./save-feedback";
import { Button } from "@fluentui/react-components";
import { createElement } from "react";
import type { AddPanelPositionOptions, DockviewApi, IDockviewPanel, SerializedDockview } from "dockview";
import "dockview/dist/styles/dockview.css";
import "./workbench.css";
import type { ForestSession, ForestWorkbenchApi } from "../../shared/host-contracts";
import { forestProviderTools, providerTraffic } from "./provider-panels";
import type { ModelCallSelection } from "../chat/model-call-selection";
import { chatTitle, type ChatSummary } from "../../shared/chat-summary";
import { element, iconButton, labelIconButton } from "./elements";
import { mountFluentSurface } from "../components/fluent/theme";
import { isActiveWindow, notify } from "../components/fluent/toasts";
import { ipcErrorMessage } from "../ipc-error";
import type { ReaderState } from "../reader/reader";
import type { ProviderToolPage } from "../provider-tools";
import { anchorKey, anchoredFileEntries, renameConversation, confirmRemoval, hasRemovalDrafts, showAnnotations } from "./annotations";
import { mountForestExplorer } from "./explorer-panel";
import type { ForestNavigation } from "./forest-navigation";
import { showContextMenu, type ContextAction } from "./context-menu";
import { showChangeParent, type ParentAnchorSelection } from "./change-parent";
import type { RecoveryBranch } from "./anchor-recovery";
import { chooseAnchorDestination, type AnchorDestination } from "./anchor-destinations";
import { referenceAt, visiblePassageText, type DeletionTarget, type ForestNodeRef } from "../../shared/forest-contracts";
import type { ForestReference } from "../../shared/forest-contracts";
import { createConversationNavigator, createImageNavigator, createMarkdownNavigator, createPdfNavigator, type AnchorJumpOptions } from "./anchor-navigation";
import { mountDiscovery } from "./discovery/panel";
import { focusWorkbenchPanel, mountWorkbenchDock } from "./workbench-panel";
import { entryWindowUrl } from "./entry-windows";
import { explorerId, explorerMinimumWidth, trackExplorerLayout } from "./explorer-layout";
import { persistentLayout } from "./layout";
import { diagnosticsCleared } from "../chat/model-call-selection";
import { mountForestRefresh } from "./forest-refresh";
import { createForestPanels } from "./forest-panels";
import { createPdfDocumentPanel } from "./panels/pdf-document";
import { createForestImagePanel } from "./panels/image";
import { createMarkdownDocumentPanel } from "./panels/markdown-document";
import { showAddMarkdown } from "./add-markdown";
import type { PassageQuestion } from "./passage-actions";
import { editLegacyMarkdown } from "./legacy-markdown-edit";
import { createMarkdownWrites } from "./panels/markdown-writes";
import { createConversationPanel } from "./panels/conversation";
import type { SourcePanelActions } from "./panels/source-actions";
import type { ChatDraft, ChatParentV1, NoteRecordV1, PassageAnchorV1, ResourceRecord } from "../../shared/forest-contracts";
import type { ImageRecord } from "../../shared/image-records";

type Snapshot = { version: 1; explorerOpen: boolean; explorerWidth?: number; explorerAutomaticallyCollapsed?: boolean; compactGroups?: string[];
  dock: SerializedDockview; readers?: Record<string, ReaderState>;
  drafts?: Record<string, ChatDraft>; unread?:string[]; collapsedGroups?: string[]; selectedEntry?: string };
const component = "forest-entry";
const explorerTitle = "File Explorer";
const newChat = "draft";
const sourceDraft = (id: string) => newChat + "/" + id;
type ForestEntryPanel = ReturnType<typeof createPdfDocumentPanel> | ReturnType<typeof createForestImagePanel>
  | ReturnType<typeof createMarkdownDocumentPanel> | ReturnType<typeof createConversationPanel>;
type PanelSource = { pdf: ResourceRecord; markdown: ResourceRecord; image: ImageRecord; conversation: string };
export type ForestPanelFactories = {
  [Kind in ForestEntryPanel["kind"]]: (source: PanelSource[Kind]) => Extract<ForestEntryPanel, { kind: Kind }>;
};

export function mountForestWorkbench(root: HTMLElement, initial: ForestSession, host: ForestWorkbenchApi,
  replacements?: Partial<ForestPanelFactories> & { overview?: boolean }) {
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
      const latest = refresh.transcript(conversation.id)?.turns.findLast(turn => turn.attempt.status === "completed")?.attempt;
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
        { title: chatTitle(conversation), kind: "chat", open: () => navigation.open(conversation.id) });
    }
    for (const note of session.notes ?? []) {
      if (matches(note.anchor)) destinations.set(note.id,
        { title: note.title || note.body, kind: "markdown", open: () => openNote(note) });
    }
    for (const file of anchoredFileEntries(session)) {
      if (matches(file.anchor)) destinations.set(file.id,
        { title: file.label, kind: file.kind, open: () => navigation.open(file.id) });
    }
    if (!destinations.size) return false;
    chooseAnchorDestination(owner, [...destinations.values()]);
    return true;
  }
  let dock: DockviewApi;
  let disposed = false;
  const lifetime = new AbortController();
  let ready = false;
  let saveQueue = Promise.resolve();
  const markdownWrites = createMarkdownWrites();
  const conversationStarts = new Map<string, { openedAt: number; question?: string }>();
  const panels = createForestPanels<ForestEntryPanel>(id => {
    const panel = dock.getPanel(id);
    if (panel) void workbench.closePanels([panel]).catch(error => report(String(error)));
  });
  const readerState = new Map<string, ReaderState>();
  const drafts = new Map<string, ChatDraft>();
  const recoveryDrafts = new Map<string, { text: string; background: boolean }>();
  const unread = new Set<string>();
  const workspace = element("section", "db-workbench");
  workspace.setAttribute("aria-label", "Forest workbench");
  const toolbar = element("header", "wb-toolbar");
  const viewport = element("div", "wb-dock");
  const body = element("div", "wb-body");
  const collapsedWindows = element("nav", "wb-collapsed-windows");
  collapsedWindows.setAttribute("aria-label", "Collapsed windows");
  collapsedWindows.hidden = true;
  let anchorDestination: {
    origin: HTMLElement;
    parent: ForestNodeRef;
    receive(selection?: ParentAnchorSelection): void;
    focusForm(): void;
  } | undefined;
  const anchorPicker = element("section", "wb-layout-status");
  const anchorInstructions = element("span");
  anchorInstructions.setAttribute("role", "status");
  anchorPicker.hidden = true;
  const anchorControlsHost = element("div");
  anchorPicker.append(anchorInstructions, anchorControlsHost);
  const anchorControls = mountFluentSurface(anchorControlsHost);
  anchorControls.render(createElement(Button, { type: "button", size: "small", onClick: cancelChoosingAnchor }, "Cancel Anchor selection"));
  const report = notify;
  let refreshFailed = false;
  const refresh = mountForestRefresh(initial, host, applySnapshot, applyProgress, failed => {
    if (failed && !refreshFailed) report("Could not refresh conversations.", "error");
    refreshFailed = failed;
  });
  workspace.addEventListener(diagnosticsCleared, refresh.clearCachedDiagnostics, { signal: lifetime.signal });
  const { refresh: update } = refresh;
  const navigation: ForestNavigation = {
    open, jump, isAvailable: valid,
    activate(origin, action) {
      if (origin.ownerDocument !== workspace.ownerDocument) workspace.ownerDocument.defaultView?.focus();
      action();
    },
  };
  const forestExplorer = mountForestExplorer({
    overview: replacements?.overview,
    navigation, host, writes: markdownWrites, currentSession: () => session, refresh: update, report, fileActionError: ipcErrorMessage,
    newConversation: () => navigation.open(newChat), openDraft, openNote, openReference: jumpFromReference, changeParent: openParentChange,
    addMarkdown: host.createMarkdownBranch ? (node, owner) => openAddMarkdown(owner, node) : undefined, removalActions,
  });
  const explorer = forestExplorer.element;
  const toggle = iconButton("Explorer", "explorer", () => {
    const panel = dock.getPanel(explorerId);
    if (panel?.group.api.isVisible && panel.group.activePanel === panel) panel.api.close();
    else showExplorer();
  });
  function updateExplorerToggle() {
    const panel = dock.getPanel(explorerId);
    const shown = !!panel?.group.api.isVisible && panel.group.activePanel === panel;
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
      focusWorkbenchPanel(panel, explorer, { preserveFocus: false });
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
    void confirmRemoval(dialogRoot, session, host, target, update, async plan => {
      await markdownWrites.settle();
      if (hasRemovalDrafts(plan, id => !!markdownWrites.draft(id))) throw new Error("Save your Markdown changes before deleting linked documents.");
    }).catch(error => report(String(error)));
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
  function deletionContext(event: MouseEvent, target: DeletionTarget) {
    const dialogRoot = (event.currentTarget as HTMLElement | null)?.closest<HTMLElement>(".wb-panel") ?? workspace;
    showContextMenu(dialogRoot, event, target.kind === "conversation" ? "Conversation actions" : "Saved passage", removalActions(target, dialogRoot));
  }
  function stopChoosingAnchor(selection?: ParentAnchorSelection) {
    const destination = anchorDestination;
    anchorDestination = undefined;
    anchorPicker.hidden = true;
    destination?.receive(selection);
  }
  function cancelChoosingAnchor() {
    const destination = anchorDestination;
    stopChoosingAnchor();
    if (!destination) return;
    const { origin, focusForm } = destination;
    // Wait for the form to re-enable the Anchor button.
    requestAnimationFrame(() => {
      if (anchorDestination || !origin.isConnected) return;
      focusForm();
      origin.focus({ preventScroll: true });
    });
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
        if (anchorDestination === destination) stopChoosingAnchor({ anchor, capture: bytes });
      } catch (reason) { report(ipcErrorMessage(reason)); }
    }
  }
  function chooseParentAnchor(origin: HTMLElement, parent: ForestNodeRef, receive: (selection?: ParentAnchorSelection) => void,
    focusForm: () => void) {
    stopChoosingAnchor();
    const destination = { origin, parent, receive, focusForm };
    anchorDestination = destination;
    const selection = parent.kind === "markdown" ? "position" : parent.kind === "image" ? "region" : parent.kind === "pdf" ? "text or region" : "text or message";
    anchorInstructions.textContent = "Right-click the destination " + selection + " in " + title(parent.id) + " and choose Use as destination Anchor.";
    anchorPicker.hidden = false;
    navigation.activate(origin, () => navigation.open(parent.id));
    return () => {
      if (anchorDestination !== destination) return;
      anchorDestination = undefined;
      anchorPicker.hidden = true;
    };
  }
  function openParentChange(node: ForestNodeRef, owner: HTMLElement, fixedParent?: ForestNodeRef) {
    showChangeParent(owner, { node, fixedParent, snapshot: refresh, host, errorMessage: ipcErrorMessage,
      refresh: () => update().catch(reason => report(ipcErrorMessage(reason))), chooseAnchor: chooseParentAnchor });
  }
  toolbar.append(toggle, actions);
  const discovery = mountDiscovery({ toolbar: actions, host, session: () => session, current: () => forestExplorer.selected, navigation, refresh: update });
  body.append(collapsedWindows, viewport);
  workspace.append(toolbar, anchorPicker, body);
  root.replaceChildren(workspace);
  for (const warning of new Set(session.warnings)) report(warning, "warning");

  function resource(id: string) { return session.forest.resources.find(entry => entry.resourceId === id); }
  function image(id: string) { return session.images?.find(entry => entry.id === id); }
  function chat(id: string) { return summaries.get(id); }
  function sourceId(id: string) {
    const draft = drafts.get(id);
    if (draft?.kind === "unanchored-branch") return draft.chatId;
    if (draft) return draft.kind === "source" ? draft.anchor.source.resourceId : draft.anchor.chatId;
    if (!recoveryDrafts.has(id) && id.startsWith(newChat + "/")) return id.slice(newChat.length + 1);
    const parent = chat(id)?.reference?.parent;
    return parent?.kind !== "chat" ? parent?.id : undefined;
  }
  function isConversation(id: string) { return id === newChat || id.startsWith(newChat + "/") || !!chat(id); }
  function valid(id: string) {
    return !!resource(id) || !!image(id) || !!chat(id) || drafts.has(id) || recoveryDrafts.has(id) || id === newChat ||
      (id.startsWith(newChat + "/") && !!(resource(sourceId(id)!) ?? image(sourceId(id)!)));
  }
  function openDraft(parent: ChatDraft) {
    const id = newChat + "/" + crypto.randomUUID();
    drafts.set(id, parent); open(id);
  }
  async function validateMarkdownAnchor(anchor?: PassageAnchorV1) {
    if (anchor?.kind === "markdown-text") await host.previewMarkdownAnchor(anchor);
  }
  async function explain(owner: HTMLElement, parent: ChatParentV1, { text, signal }: PassageQuestion) {
    if (disposed || signal.aborted) return false;
    const active = dock.activePanel;
    const source = active && panels.get(active.id)?.element === owner ? active : undefined;
    const anchor = parent.kind === "source" ? parent.anchor : undefined;
    await validateMarkdownAnchor(anchor);
    if (signal.aborted || disposed || !owner.isConnected) return false;
    const openedAt = Date.now();
    const receipt = await host.sendQuestion({ target: parent, question: text || "Explain this",
      scope: { maximumSourceContext: "passage", requestWebSearch: false, resourceIds: [] } });
    return { ...receipt, async open() {
      await refresh.readSentConversation(receipt.chatId);
      if (!disposed && !signal.aborted && source && dock.activePanel === source && panels.get(source.id)?.element === owner) {
        openNewConversation(receipt.chatId, openedAt);
      }
    } };
  }
  function openNewConversation(id: string, openedAt: number, peer?: IDockviewPanel, question?: string) {
    // Label generation can begin while the new conversation is still opening.
    conversationStarts.set(id, { openedAt, question });
    try { open(id, peer); }
    finally { conversationStarts.delete(id); }
  }
  function openAddMarkdown(owner: HTMLElement, parent: ForestNodeRef, initialSelection?: ParentAnchorSelection) {
    if (disposed || !owner.isConnected || !host.createMarkdownBranch) return;
    showAddMarkdown(owner, {
      parent, parentTitle: title(parent.id), initialSelection,
      async save(draft) {
        if (parent.kind === "markdown") await markdownWrites.waitFor(parent.id);
        const result = await host.createMarkdownBranch!(draft);
        if (result.status === "anchor-unavailable" || result.status === "parent-unavailable") {
          await update().catch(reason => report(ipcErrorMessage(reason), "error"));
        }
        return result;
      },
      chooseAnchor: chooseParentAnchor,
      async openSaved(id, signal, close) {
        try { await update(); }
        catch (reason) { if (!signal.aborted && !disposed) report(ipcErrorMessage(reason), "error"); }
        if (signal.aborted || disposed) return;
        close();
        window.drawbridgePanels.focus("");
        open(id);
      },
      errorMessage: ipcErrorMessage,
    });
  }
  async function addPassageMarkdown(owner: HTMLElement, anchor: PassageAnchorV1, capture?: Blob) {
    const selected = structuredClone(anchor);
    const { parent } = referenceAt(selected);
    const bytes = capture && new Uint8Array(await capture.arrayBuffer());
    openAddMarkdown(owner, parent, { anchor: selected, capture: bytes });
  }
  const markdownNavigator = createMarkdownNavigator(id => {
    open(id);
    const panel = panels.get(id);
    return panel?.kind === "markdown" ? panel.loading : undefined;
  }, report);
  const imageNavigator = createImageNavigator(id => {
    open(id);
    const panel = panels.get(id);
    return { revision: image(id)?.revision, panel: panel?.kind === "image" ? panel : undefined };
  });
  const pdfNavigator = createPdfNavigator(id => {
    open(id);
    const panel = panels.get(id);
    return panel?.kind === "pdf" ? panel : undefined;
  });
  const conversationNavigator = createConversationNavigator(open, refresh.readTranscript, id => {
    const panel = panels.get(id);
    return panel?.kind === "conversation" ? panel : undefined;
  });

  async function jump(anchor: PassageAnchorV1, options?: AnchorJumpOptions) {
    if (anchor.kind === "markdown-text") return markdownNavigator.jump(anchor, options);
    if (anchor.kind === "image-region") return imageNavigator.jump(anchor, options);
    if (anchor.kind === "chat-text" || anchor.kind === "whole-answer") {
      return conversationNavigator.jump(anchor, options);
    }
    return pdfNavigator.jump(anchor, options);
  }
  function parentIsAvailable(parent: ForestNodeRef) {
    if (parent.kind === "chat") return !!chat(parent.id);
    if (parent.kind === "image") {
      const record = image(parent.id);
      return !!record && (record.storage === "managed" || record.available !== false);
    }
    return resource(parent.id)?.kind === parent.kind && session.availableResourceIds.includes(parent.id);
  }
  function currentReference(childId: string): Partial<ForestReference> | undefined {
    return chat(childId)?.reference ?? session.notes?.find(note => note.id === childId) ?? resource(childId) ?? image(childId);
  }
  async function jumpFromReference(childId: string, reference: Partial<ForestReference>) {
    // Menus and detached panels can hold a Reference from the previous snapshot.
    let { parent, anchor } = currentReference(childId) ?? reference;
    parent ??= anchor && referenceAt(anchor).parent;
    if (!parent) return;
    for (let pass = 0; pass < 2; pass++) {
      if (disposed) return;
      if (parentIsAvailable(parent)) {
        if (!anchor) { open(parent.id); return; }
        try { if (await jump(anchor, { reportFailure: false })) return; }
        catch { /* The Parent or Anchor may have changed on disk. */ }
      }
      if (pass) break;
      await update().catch(() => {});
      if (disposed) return;
      const latest = currentReference(childId);
      if (!latest) break;
      const next = latest.parent ?? (latest.anchor && referenceAt(latest.anchor).parent);
      if (!next) return;
      parent = next;
      anchor = latest.anchor;
    }
    if (disposed) return;
    if (!parentIsAvailable(parent)) {
      if (dock.activePanel?.id === parent.id) open(childId);
      report("The Parent is unavailable.", "warning");
      return;
    }
    open(parent.id);
    const panel = panels.get(parent.id);
    if (panel?.kind === "markdown") {
      const document = await panel.loading.catch(() => undefined);
      if (panels.get(parent.id) === panel && dock.getPanel(parent.id)?.api.isActive) document?.editor.selectRecovery(childId);
    }
    if (!disposed) report("Anchor location unavailable.", "warning");
  }
  function jumpFromNote(note: NoteRecordV1) {
    return jumpFromReference(note.id, note);
  }
  function openRecoveryBranch(owner: HTMLElement, branch: RecoveryBranch) {
    const note = session.notes?.find(note => note.id === branch.node.id);
    if (note && !note.relativePath) openNote(note, owner);
    else navigation.activate(owner, () => open(branch.node.id));
  }
  function openNote(note: NoteRecordV1, dialogRoot = workspace) {
    if (note.relativePath) { open(note.id); return; }
    editLegacyMarkdown(dialogRoot, {
      note,
      openParent() {
        if (dialogRoot === explorer) navigation.activate(explorer, () => jumpFromNote(note));
        else void jumpFromNote(note);
      },
      async save(title, body) {
        if (!host.updateNote) throw new Error("Editing Markdown documents is unavailable.");
        await host.updateNote(note.id, title, body);
        await update();
      },
    });
  }
  function title(id: string) {
    const file = resource(id) ?? image(id);
    if (file) return file.relativePath.split("/").pop()!;
    const conversation = chat(id);
    if (conversation) return chatTitle(conversation);
    if (recoveryDrafts.get(id)?.background) return "Recovered question";
    const draft = drafts.get(id);
    if (draft && draft.kind !== "unanchored-branch") return "Anchored conversation";
    return sourceId(id) ? "Unanchored conversation" : "New chat";
  }
  function add(id: string, position?: AddPanelPositionOptions, inactive = false) {
    return dock.addPanel({
      id, component, inactive, title: title(id), position: position ?? { direction: "right" }, minimumWidth: 120, minimumHeight: 80,
    });
  }
  function open(id: string, sameGroup?: IDockviewPanel) {
    if (!ready || disposed || !valid(id)) return;
    let panel = dock.getPanel(id);
    if (!panel) {
      const parent = sourceId(id);
      let source = parent ? dock.getPanel(parent) : undefined;
      if (parent && !source && resource(parent)) source = add(parent);
      if (source?.group.api.location.type !== "grid") source = undefined;
      const dockedPeer = sameGroup?.group.api.location.type === "grid" ? sameGroup : undefined;
      const peer = dockedPeer ?? (source && chat(source.id) ? source :
        dock.panels.find(other => other.group.api.location.type === "grid" && valid(other.id) &&
          isConversation(other.id) === isConversation(id) && source?.group !== other.group));
      const compactPeer = viewport.clientWidth < 640 ? source ??
        dock.panels.find(other => valid(other.id) && other.group.api.location.type === "grid" && other.group.api.isVisible) : undefined;
      const side = explorerLayout.overviewCompanion;
      const companion = side?.api.location.type === "grid" && side !== source?.group ? side.activePanel : undefined;
      const target = dockedPeer ?? compactPeer ?? companion ?? peer;
      const position: AddPanelPositionOptions | undefined = target ? { referencePanel: target.id }
        : source ? { referencePanel: source.id, direction: "right" } : undefined;
      panel = add(id, position);
    }
    entryWindows.expand(panel.group);
    focusWorkbenchPanel(panel, panels.get(id)!.element);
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
    forestExplorer.updateSelection(unread);
  }
  function renderTree() {
    forestExplorer.render(unread);
    updateControls();
  }

  function persist() {
    if (!ready || disposed || document.fullscreenElement || workspace.querySelector("[data-fullscreen-pending]") || !viewport.clientWidth || !viewport.clientHeight) return;
    const selected = forestExplorer.selected;
    const snapshot: Snapshot = { version: 1, explorerOpen: !!dock.getPanel(explorerId), explorerWidth: explorerLayout.preferredWidth,
      explorerAutomaticallyCollapsed: explorerLayout.automaticallyCollapsed, compactGroups: explorerLayout.compactGroups(), dock: persistentLayout(dock.toJSON(), id => !recoveryDrafts.has(id)),
      selectedEntry: selected && !recoveryDrafts.has(selected) ? selected : undefined, readers: Object.fromEntries(readerState),
      drafts: Object.fromEntries([...drafts].filter(([id]) => dock.getPanel(id))), unread:[...unread], collapsedGroups: entryWindows.collapsedIds() };
    saveQueue = saveQueue.then(() => host.saveLayout(snapshot)).catch(() => {
      if (!disposed) report("The workbench layout could not be saved.");
    });
  }
  function applySnapshot(next: ForestSession) {
    const previous = summaries;
    summaries = new Map(next.chats.map(chat => [chat.id, chat]));
    const removed = new Set<string>(session.chats.filter(c => !summaries.has(c.id)).map(c => c.id));
    let newUnread = false;
    for (const c of next.chats) {
      const latest = c.latestAttempt;
      const prior = previous.get(c.id)?.latestAttempt;
      if (latest?.status === "completed" && (prior?.id !== latest.id || prior.status !== "completed") &&
        (dock.activePanel?.id !== c.id || !isActiveWindow(dock.activePanel.group.api.getWindow()))) {
        unread.add(c.id);
        newUnread = true;
        report("Answer ready in " + chatTitle(c) + ".", "success");
      }
    }
    for (const warning of new Set(next.warnings)) if (!session.warnings.includes(warning)) report(warning, "warning");
    session = next;
    for (const id of removed) unread.delete(id);
    for (const file of next.forest.resources) {
      const panel = dock.getPanel(file.resourceId);
      if (!panel) continue;
      if (file.deleted) { removed.add(file.resourceId); continue; }
      const tabTitle = title(file.resourceId);
      if (panel.title !== tabTitle) panel.api.setTitle(tabTitle);
      const content = panels.get(file.resourceId);
      if (content?.kind === "pdf") content.relocate(file.relativePath);
    }
    for (const [id, view] of panels.entries()) {
      if (view.kind !== "image") continue;
      const file = image(id);
      const panel = dock.getPanel(id);
      if (!file) { removed.add(id); continue; }
      const tabTitle = title(id);
      if (panel && panel.title !== tabTitle) panel.api.setTitle(tabTitle);
      view.update(file);
    }
    workbench.reconcileRemoved(removed);
    renderTree();
    discovery.refresh();
    redrawPdfPanels();
    for (const [, panel] of panels.entries()) if (panel.kind === "markdown" || panel.kind === "conversation") panel.update();
    updateChatBadges();
    if (newUnread) persist();
  }
  function applyProgress(next: ForestSession, changed: ChatSummary[]) {
    // Titles also appear on References in readers, ancestor lists, and the Mind map.
    if (changed.some(chat => chat.title !== summaries.get(chat.id)?.title)) {
      applySnapshot(next);
      return;
    }
    session = next;
    for (const chat of changed) {
      summaries.set(chat.id, chat);
      const panel = panels.get(chat.id);
      if (panel?.kind === "conversation") panel.update();
    }
    renderTree();
    updateChatBadges();
  }
  function redrawPdfPanels() {
    for (const [, panel] of panels.entries()) if (panel.kind === "pdf") panel.draw();
  }

  const sourceActions: SourcePanelActions = {
    ask(id, anchor) {
      if (anchor) openDraft({ kind: "source", anchor });
      else open(sourceDraft(id));
    },
    explain: (owner, anchor, question) => explain(owner, { kind: "source", anchor }, question),
    addMarkdown: addPassageMarkdown,
    canUseParentAnchor: choosingAnchorIn,
    useParentAnchor,
    openAnchors: openAnchoredBranches,
    recognize: host.runMedia ? screenshotId => {
      if (!disposed) tools?.show("ocr", { kind: "ocr", screenshotId });
    } : undefined,
  };

  function makePdf(file: ResourceRecord) {
    const id = file.resourceId;
    return createPdfDocumentPanel(file, host, sourceActions, {
      addMarkdown: owner => openAddMarkdown(owner, { kind: "pdf", id }),
      session: () => session,
      sourceContext: () => resource(id)?.sourceContext,
      refresh: update,
      saved: readerState.get(id),
      save(state) { readerState.set(id, state); persist(); },
      unread: id => unread.has(id),
      previewText,
      open,
      openNote,
      showAnnotations: annotations,
      removePassage: remove,
      report,
    });
  }

  function openModelCalls(selection: ModelCallSelection, source: HTMLElement) {
    void providerTraffic.showFrom(workspace, source, selection, session.sessionId)
      .catch(() => { if (!disposed) report("Could not open Provider traffic."); });
  }

  function makeMarkdown(file: ResourceRecord) {
    return createMarkdownDocumentPanel(file, host, markdownWrites, sourceActions, {
      session: () => session,
      openModelCalls(id, label, source) {
        openModelCalls({ kind: "markdown", id, label, includesConversation: chatId => sourceId(chatId) === id }, source);
      },
      refresh: update,
      isAvailable: navigation.isAvailable,
      open: navigation.open,
      openParent: (owner, id, reference) => navigation.activate(owner, () => { void jumpFromReference(id, reference); }),
      openRecoveryBranch,
      reanchor: (owner, branch) => openParentChange(branch.node, owner, branch.parent),
      report: message => { if (!disposed) report(message); },
      fileActionError: ipcErrorMessage,
    });
  }

  let submittedDraft: string | undefined;
  function finishDraft(id: string, chatId: string, openedAt: number) {
    const active = dock.activePanel;
    const focused = document.activeElement;
    const show = active?.id === id;
    // The composer accepts another question while the admitted Turn is opening.
    // Transfer only that new text, never the previous submitted question.
    const source = panels.get(id);
    const next = source?.kind === "conversation" ? source.questionDraft().text : "";
    if (show || next.trim()) openNewConversation(chatId, openedAt, dock.getPanel(id), next);
    submittedDraft = id;
    // Promotion already transferred the draft. A user-initiated close awaits
    // confirmation and can reactivate the old group after focus was restored.
    try {
      const draft = dock.getPanel(id);
      if (draft) dock.removePanel(draft);
    } finally { submittedDraft = undefined; }
    if (show) open(chatId);
    else if (active && dock.getPanel(active.id)) {
      active.api.setActive();
      if (focused instanceof HTMLElement && focused.isConnected) focused.focus({ preventScroll: true });
    }
    drafts.delete(id);
  }

  function makeConversation(id: string) {
    return createConversationPanel(id, host, refresh, {
      session: () => session,
      summary: chat,
      draft: drafts.get(id),
      initialQuestion: conversationStarts.get(id)?.question ?? recoveryDrafts.get(id)?.text,
      recoverQuestion(question, background = false) {
        const draftId = newChat + "/" + crypto.randomUUID();
        recoveryDrafts.set(draftId, { text: question, background });
        if (background && dock.getPanel(id)) {
          add(draftId, { referencePanel: id }, true);
          report("The earlier question was not sent. Its text is in the Recovered question tab.", "warning");
        } else open(draftId);
      },
      sourceId: () => sourceId(id),
      sourcePage: id => readerState.get(id)?.page,
      openedAt: conversationStarts.get(id)?.openedAt ?? Date.now(),
      title: title(id),
      unread: id => unread.has(id),
      open,
      jump,
      openParent: (owner, reference) => navigation.activate(owner, () => { void jumpFromReference(id, reference); }),
      openAnchors: openAnchoredBranches,
      openModelCalls,
      openDraft,
      explain,
      validateMarkdownAnchor,
      finishDraft: (chatId, openedAt) => finishDraft(id, chatId, openedAt),
      async saveMarkdownParent() {
        const parent = sourceId(id);
        if (!parent || resource(parent)?.kind !== "markdown") return;
        await markdownWrites.settle([parent]);
        if (markdownWrites.draft(parent)) throw new Error("Save your Markdown changes before continuing.");
      },
      transcriptChanged: () => { previewSession = undefined; },
      addMarkdown: addPassageMarkdown,
      removePassage: remove,
      canUseParentAnchor: () => choosingAnchorIn(id),
      useParentAnchor,
      deletionContext,
      removeConversation: (id, owner) => remove({ kind: "conversation", id }, owner),
      previewText,
    });
  }

  const panelFactories: ForestPanelFactories = {
    pdf: replacements?.pdf ?? makePdf,
    markdown: replacements?.markdown ?? makeMarkdown,
    image: replacements?.image ?? (file => createForestImagePanel(file, host, sourceActions, () => savedPassages().values())),
    conversation: replacements?.conversation ?? makeConversation,
  };

  function dirtyQuestions(entries: readonly IDockviewPanel[]) {
    return entries.filter(({ id }) => {
      const panel = panels.get(id);
      return id !== submittedDraft && panel?.kind === "conversation" && panel.questionDraft().dirty;
    }).length;
  }

  const workbench = mountWorkbenchDock(workspace, viewport, collapsedWindows, {
    dirtyQuestions,
    unsaved: entries => entries.some(panel => !!markdownWrites.draft(panel.id)),
    beforeClose: entries => {
      const owner = entries.find(panel => markdownWrites.draft(panel.id)) ?? entries[0];
      return confirmSavedChanges(owner?.group.element ?? workspace, entries.map(panel => panel.id), markdownWrites);
    },
    defaultTabComponent: "forest-save-state",
    createTabComponent({ id }) {
      const tab = new DefaultTab();
      // The tab already handles Delete and Backspace. Keep its pointer shortcut
      // without nesting a second interactive control inside role="tab".
      const close = tab.element.querySelector(".dv-default-tab-action");
      close?.removeAttribute("tabindex");
      close?.removeAttribute("role");
      close?.setAttribute("aria-hidden", "true");
      const update = () => {
        tab.element.querySelector(".wb-save-indicator")?.remove();
        const state = markdownWrites.state(id);
        if (state) tab.element.prepend(saveIndicator(state));
      };
      const unsubscribe = markdownWrites.subscribe(update);
      return { element: tab.element, init(params) { tab.init(params); update(); },
        dispose() { unsubscribe(); tab.dispose(); } };
    },
    onManualExpand: group => explorerLayout.manualExpand(group),
    getAnnouncement: ({ kind, panel }) => kind === "close" && panel.id === submittedDraft
      ? "Conversation started" : undefined,
    createWatermarkComponent: () => ({ element: element("p", "wb-empty", "Open a file in Explorer or start a chat."), init() {} }),
    createComponent({ id }) {
      if (id === explorerId) return { element: explorer, init() {} };
      const file = resource(id);
      const imageFile = image(id);
      const panel = file?.kind === "pdf" || file?.kind === "markdown" ? panelFactories[file.kind](file)
        : imageFile ? panelFactories.image(imageFile) : panelFactories.conversation(id);
      return panels.mount(id, panel);
    },
  }, persist, report);
  dock = workbench.dock;
  const releaseSavedRemovals = markdownWrites.subscribe(() => workbench.retrySavedRemovals(id => !markdownWrites.draft(id)));
  const removedPanelListener = dock.onDidRemovePanel(({ id }) => recoveryDrafts.delete(id));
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
    if (id && valid(id)) forestExplorer.select(id);
    if (dock.activePanel && unread.delete(dock.activePanel.id)) {
      redrawPdfPanels();
      for (const [, panel] of panels.entries()) if (panel.kind === "conversation") panel.update();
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
          Object.entries(layout.dock.panels).some(([id, panel]) => panel?.id !== id || panel.contentComponent !== component)) {
          throw new Error("Invalid forest layout");
        }
        // Older builds saved recovery tabs without the corresponding in-memory question.
        const restored = persistentLayout(layout.dock, id => !id.startsWith(newChat + "/") || valid(id));
        if (Object.keys(restored.panels).some(id => id !== explorerId && !valid(id))) throw new Error("Invalid forest layout");
        if (layout.selectedEntry && valid(layout.selectedEntry)) forestExplorer.select(layout.selectedEntry);
        const explorerState = restored.panels[explorerId];
        if (explorerState) explorerState.minimumWidth = explorerMinimumWidth;
        dock.fromJSON(restored);
        await dock.popoutRestorationPromise;
        if (disposed) return;
        entryWindows.restore(layout.collapsedGroups);
        explorerLayout.restore(layout.explorerWidth, layout.explorerAutomaticallyCollapsed, layout.compactGroups);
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
        if (replacements?.overview) {
          if (explorerLayout.canShowOverview) {
            // Settle the Explorer split before Dockview divides the remaining width.
            dock.getPanel(explorerId)?.group.api.setSize({ width: explorerLayout.preferredWidth });
            const overviewMap = discovery.showDockedMap();
            explorerLayout.showOverview(dock.getPanel(first)!.group, dock.getPanel(overviewMap)!.group);
            dock.getPanel(first)?.api.setActive();
          }
        } else if (linked) { open(linked.id); dock.getPanel(first)?.api.setActive(); }
      }
    }
    explorerLayout.update();
    updateControls();
    discovery.enable();
    refresh.start();
  }
  const initialized = restore();
  const tools = host.runMedia && host.cancelMedia && host.saveMediaMarkdown ? forestProviderTools(workspace, initial.sessionId, {
    run: host.runMedia,
    cancel: host.cancelMedia,
    async save(path, text) { await host.saveMediaMarkdown!(path, text); await update(); },
  }, report) : undefined;
  return { showExplorer, unsaved: markdownWrites.unsaved, showProviderTools: (page?: ProviderToolPage) => tools?.show(page),
    closeProviderTools: () => tools?.close(), dirtyForms: workbench.dirtyForms, dirtyQuestions: () => dirtyQuestions(dock.panels), initialized, async flush(retry = false) {
    if (retry) await markdownWrites.retry();
    await markdownWrites.flush();
    await saveQueue;
  }, dispose() {
    if (disposed) return;
    persist();
    disposed = true;
    lifetime.abort();
    tools?.close();
    refresh.dispose();
    anchorControls.dispose();
    forestExplorer.dispose();
    explorerLayout.dispose();
    releaseSavedRemovals();
    layoutListener.dispose(); activeListener.dispose(); removedPanelListener.dispose(); workbench.dispose(); workspace.remove();
  } };
}

