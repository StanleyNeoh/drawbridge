import { DropdownMenu } from "radix-ui";
import { MoreHorizontalIcon, RotateCwIcon, SquareIcon } from "lucide-react";
import { MarkdownText } from "@/renderer/components/markdown-text";
import { ActionBarMorePrimitive, useAuiState, type TextMessagePartProps, type ThreadMessageLike } from "@assistant-ui/react";
import { createContext, useContext, useLayoutEffect, useRef, useState } from "react";
import { Thread, type ThreadComponents } from "@/renderer/components/thread.aui";
import type { ChatAttemptV1, ChatRecordV1, ChatTextAnchorV1, ForestManifestV1, ForestNodeRef, NoteRecordV1, PassageAnchorV1, ResourceRecord, WholeAnswerAnchorV1 } from "../../shared/forest-contracts";
import type { HostOperations } from "../../shared/host-contracts";
import type { ConversationContextMode, PdfAnchorContext } from "../../shared/nodes";
import { conversationContextLabels, isConversationContextMode } from "../../shared/nodes/conversation";
import type { ImageRecord } from "../../shared/image-records";
import type { MarkdownTaskAnswer, MarkdownTaskSelection } from "../../shared/provider-contracts";
import { visiblePassageText, type DeletionTarget, type ParentChange, type ParentChangePreview, type PdfRegionAnchorV1 } from "../../shared/forest-contracts";
import { containsPoint, exactRange, selectedQuote } from "../workbench/selection";
import { previewRange, trackMarkdownPreview, selectedPreviewQuote } from "../markdown/preview";
import { passageHover } from "../workbench/passage-hover";
import { passageActions, passageKeyboard } from "../workbench/passage-actions";
import { contextMenu, contextPoint } from "../workbench/context-menu";
import { button, element, iconButton, labelIconButton, setButtonIcon } from "../workbench/elements";
import type { ForestSettings, ResearchScope } from "../../shared/forest-contracts";
import { chatTitle, type ChatSummary } from "../../shared/chat-summary";
import type { SearchMatch } from "../../research/discovery/index-data";
import { AnswerEvidence, ResearchActivity, type ResearchControls } from "./evidence";
import type { InlineCitations } from "./inline-citations";
import { pulseRange } from "../workbench/evidence-pulse";
import { watchPanelDocument } from "../workbench/panel-document";
import { mountAssistantThread } from "./assistant-thread";

import { savedCallSelection, type ModelCallSelection } from "./model-calls";

export interface DeletionPlan { notes: string[]; chats: string[]; anchors: string[]; revision: string }

export interface ForestSession {
  sessionId: string;
  name: string;
  directory: string;
  forest: ForestManifestV1;
  chats: ChatSummary[];
  warnings: string[];
  availableResourceIds: string[];
  folders: string[];
  otherFiles: string[];
  images?: ImageRecord[];
  notes?: NoteRecordV1[];
  links?: import("../../shared/forest-contracts").ForestLinks;
  anchors?: Array<{id:string; anchor:PassageAnchorV1}>;
}

export interface ForestWorkbenchApi {
  moveEntry(path: string, folder: string, kind: "file" | "folder"): Promise<void>;
  renameFile(path: string, name: string): Promise<void>;
  planEntryDeletion(path: string, kind: "file" | "folder"): Promise<{ version: string; research?: DeletionPlan }>;
  deleteEntry(path: string, kind: "file" | "folder", version: string): Promise<void>;
  moveChat(id: string, folder: string): Promise<void>;
  previewParentChange(change: ParentChange): Promise<ParentChangePreview>;
  confirmParentChange(change: ParentChange, version: string): Promise<void>;
  createEntry(folder: string, name: string, kind: "file" | "folder"): Promise<void>;
  readChat(id: string): Promise<ChatRecordV1>;
  search(query: string, resourceId: string, kind: string, unavailable: boolean): Promise<SearchMatch[]>;
  organizeTree(treeId: string, title: string, folder: string): Promise<void>;
  cheatsheetLinks(): Promise<{resourceId: string; chatId: string}[]>;
  prepareLibrary(): Promise<void>;
  complete(prefix: string, suffix?: string): Promise<string>;
  writeMarkdown(id: string, revision: ResourceRecord["revision"], text: string): Promise<ResourceRecord["revision"]>;
  reviewMarkdownEdit(chatId: string, attemptId: string, decision: "accept" | "discard"): Promise<void>;
  recoverMarkdown(id: string, text: string): Promise<ResourceRecord>;
  proposeMarkdown(id: string, revision: ResourceRecord["revision"], selection: MarkdownTaskSelection | string, instruction: string, requestId: string): Promise<MarkdownTaskAnswer>;
  cancelProposal(requestId: string): Promise<void>;
  refresh(): Promise<ForestSession>;
  readResource(id: string): Promise<{ resource: ResourceRecord; content: string | Uint8Array }>;
  resolveNodePath(path: string): Promise<ForestNodeRef | undefined>;
  resolveMarkdownRedirect(path: string): Promise<{ path: string; node?: ForestNodeRef }[]>;
  previewMarkdownAnchor(anchor: import("../../shared/forest-contracts").MarkdownAnchorV1): Promise<import("../../shared/markdown-anchors").MarkdownAnchorReview | undefined>;
  setPdfSourceContext(id: string, context: PdfAnchorContext | null): Promise<void>;
  setConversationSourceContext(id: string, mode: ConversationContextMode | null): Promise<void>;
  readImage?(id: string): Promise<{ bytes: Uint8Array; mediaType: string }>;
  ask(resourceId: string | null, question: string, chatId?: string, scope?: ResearchScope, modelFileId?: string): Promise<{ chatId: string; attemptId: string }>;
  researchSettings(tree: string | null, patch: Partial<ForestSettings>, revoke?: boolean): Promise<void>;
  openWebEvidence(chat: string, attempt: string, source: string, kind?: "image-result"): Promise<void>;
  cancel(attemptId: string): Promise<void>;
  loadLayout(): Promise<unknown>;
  saveLayout(layout: object): Promise<void>;
  askTarget?(target: HostOperations["chat.ask"]["input"]["target"], question: string, scope?: ResearchScope, modelFileId?: string,
    markdownApproval?: string): Promise<{ chatId: string; attemptId: string }>;
  saveRegion?(screenshotId: string, png: Uint8Array, anchor: PdfRegionAnchorV1 | import("../../shared/forest-contracts").ImageRegionAnchorV1): Promise<void>;
  runMedia?(id: string, request: import("../../shared/model-media").MediaRequest): Promise<import("../../shared/model-media").MediaResult | null>;
  cancelMedia?(id: string): Promise<void>;
  saveMediaMarkdown?(path: string, text: string): Promise<unknown>;
  saveNote?(anchor: PassageAnchorV1, title: string, body: string, markdownApproval?: string): Promise<string>;
  saveNodeNote?(parent: import("../../shared/forest-contracts").ForestNodeRef, title: string, body: string): Promise<string>;
  retry?(chatId: string, questionId: string, expectedAttemptId: string): Promise<unknown>;
  updateChat?(id:string,label?:string,bookmarked?:boolean): Promise<unknown>;
  updateNote?(id:string,title:string,body:string): Promise<unknown>;
  planDeletion?(target:DeletionTarget): Promise<DeletionPlan>;
  confirmDeletion?(target:DeletionTarget, plan:DeletionPlan): Promise<unknown>;
}

export { chatTitle };

export function pending(chat: ChatRecordV1) {
  return chat.turns.some(({ attempt }) => attempt.status === "queued" || attempt.status === "running");
}

interface ConversationOptions {
  previewText?(anchor: PassageAnchorV1): string;
  onPassageContext?(event: MouseEvent, anchor: PassageAnchorV1): void;
  removePassage?(anchor:PassageAnchorV1):void;
  canUseParentAnchor?(): boolean;
  useParentAnchor?(anchor: PassageAnchorV1): void;
  chat?: ChatRecordV1;
  summary?: ChatSummary;
  open(id: string): void;
  openSource(anchor: PassageAnchorV1): void;
  related(): {
    anchor?: PassageAnchorV1;
    source?: { id: string; label: string };
    unavailable: boolean;
    ancestors: ChatSummary[];
  };
  openedAt: number;
  sessionId: string;
  openModelCalls(selection: ModelCallSelection): void;
  branch?(anchor: ChatTextAnchorV1): void;
  explain?(anchor:ChatTextAnchorV1, question:string): Promise<void>;
  note?(anchor: PassageAnchorV1, body:string): Promise<void>;
  reviewMarkdownEdit(attemptId: string, decision: "accept" | "discard"): Promise<void>;
  retry?(questionId: string, attemptId: string): Promise<void>;
  updateDetails?(label?: string, bookmarked?: boolean): Promise<void>;
  updateSourceContext(mode: ConversationContextMode | null): Promise<void>;
  draftTitle: string;
  branches?(): Array<{chat: ChatSummary; unread:boolean}>;
  marks?(): Array<ChatTextAnchorV1|WholeAnswerAnchorV1>;
  openAnchors?(anchors: readonly PassageAnchorV1[], owner: HTMLElement): boolean;
  research?: ResearchControls;
  ask(question: string, scope?: ResearchScope, modelFileId?: string): Promise<void | false>;
  cancel(id: string): Promise<void>;
}

type Turn = ChatRecordV1["turns"][number];
type Branches = ReturnType<NonNullable<ConversationOptions["branches"]>>;

interface ConversationThreadView {
  chatId: string | undefined;
  turns: Map<string, Turn>;
  branches: Branches;
  options: ConversationOptions;
  inspect(attempt: ChatAttemptV1, payload: "Request" | "Response"): void;
  report(reason: unknown): void;
}

const ConversationThreadContext = createContext<ConversationThreadView | null>(null);

function useConversationTurn() {
  const view = useContext(ConversationThreadContext)!;
  const id = useAuiState(state => state.message.id);
  return { view, turn: view.turns.get(id) };
}

function attemptText(attempt: ChatAttemptV1) {
  if (attempt.status === "completed") return attempt.answer.text;
  if (attempt.statusMessage) return attempt.statusMessage;
  if (attempt.status === "failed" && attempt.code === "content-filter") return "DeepSeek declined this request.";
  return attempt.status === "failed" ? `Failed (${attempt.code})` : attempt.status;
}

function conversationSnapshot(chat: ChatRecordV1 | undefined, options: ConversationOptions) {
  const branches = options.branches?.() ?? [];
  const marks = options.marks?.() ?? [];
  const signature = JSON.stringify([chat, branches.map(({chat, unread}) => [chat.id, chatTitle(chat), unread, chat.reference]), marks]);
  return { chat, branches, marks, signature };
}

function AnswerText({ messageId, text, citations }: { messageId: string; text: string; citations?: InlineCitations }) {
  const preview = useRef<HTMLElement>(null);
  useLayoutEffect(() => { trackMarkdownPreview(preview.current!, text); }, [text]);
  return <article className="md-preview" data-passage-message="" data-message-id={messageId} ref={preview}><MarkdownText sourceOffsets inlineCitations={citations} /></article>;
}

function ConversationQuestion({ text }: TextMessagePartProps) {
  const { view, turn } = useConversationTurn();
  const attempt = turn?.attempt;
  return <div className="wb-question-row">
    <p className="wb-sent-question" data-passage-message={turn ? "" : undefined} data-message-id={turn?.question.id}>{text}</p>
    {turn?.question.modelFile && <span className="wb-model-file-reference">Model file · {turn.question.modelFile.filename}</span>}
    {attempt?.requests?.length ? <DropdownMenu.Root>
      <DropdownMenu.Trigger className="wb-raw-trigger" aria-label="Question options" data-icon-tooltip="Question options"><MoreHorizontalIcon size={16} aria-hidden="true" /></DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content className="wb-raw-menu" align="end" sideOffset={4} collisionPadding={8}>
          <DropdownMenu.Item onSelect={() => setTimeout(() => view.inspect(attempt, "Request"), 0)}>View raw request</DropdownMenu.Item>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root> : null}
  </div>;
}

function ConversationAnswer({ text }: TextMessagePartProps) {
  const { turn, view } = useConversationTurn();
  if (turn?.attempt.status !== "completed") return <p className="wb-reply-status">{text}</p>;
  const { id, answer, evidence } = turn.attempt;
  const { chatId, options } = view;
  if (evidence && chatId && options.research) return <AnswerEvidence history={evidence} text={text}
    renderAnswer={citations => <AnswerText messageId={answer.id} text={text} citations={citations} />}
    openSource={source => options.research!.openSource(source, chatId, id)}
    openImage={url => options.research!.openImage(url, chatId, id)} />;
  return <AnswerText messageId={answer.id} text={text} />;
}

function ConversationResponseMenu() {
  const { view, turn } = useConversationTurn();
  const attempt = turn?.attempt;
  if (!attempt || (attempt.status !== "completed" && !attempt.requests?.some(request => request.response !== undefined))) return null;
  return <ActionBarMorePrimitive.Item className="wb-raw-item"
    onSelect={() => setTimeout(() => view.inspect(attempt, "Response"), 0)}>View raw response</ActionBarMorePrimitive.Item>;
}

function ConversationReplyDetails() {
  const { view: { branches, options, report }, turn } = useConversationTurn();
  const attempt = turn?.attempt;
  const answer = attempt?.status === "completed" ? attempt.answer : undefined;
  const pending = attempt?.status === "queued" || attempt?.status === "running";
  const [changing, setChanging] = useState(false);

  async function changeAttempt(action: () => Promise<void>) {
    setChanging(true);
    try { await action(); }
    catch (reason) { report(reason); }
    finally { setChanging(false); }
  }

  if (!turn || !attempt) return null;
  const proposal = attempt.status === "completed" ? attempt.markdownEdit : undefined;
  const savedFile = attempt.status === "completed" ? attempt.markdownFile ?? attempt.cheatsheet : undefined;
  return <>
    {savedFile ? <div className="wb-cheatsheet-result">
      <span>{savedFile.relativePath.split("/").at(-1)}</span>
      <button type="button" className="wb-source-link" onClick={() => options.open(savedFile.resourceId)}>
        {attempt.status === "completed" && attempt.markdownFile ? "Open Markdown document" : "Open cheat sheet"}
      </button>
    </div> : null}
    {proposal?.status === "pending" ? <section className="md-proposal wb-inline-edit" aria-label="Proposed Markdown edits">
      <h4>Proposed Markdown edits</h4>
      {proposal.edits.map(edit => {
        const { before, replacement } = edit.preview ?? edit;
        return <div className="wb-inline-edit-diff" key={edit.from}>
          <del aria-label="Original text">{before}</del>
          {replacement && <ins aria-label="Proposed replacement">{replacement}</ins>}
        </div>;
      })}
      <div className="md-proposal-actions">
        <button type="button" className="wb-button" disabled={changing}
          onClick={() => void changeAttempt(() => options.reviewMarkdownEdit(attempt.id, "accept"))}>Accept edits</button>
        <button type="button" className="wb-button" disabled={changing}
          onClick={() => void changeAttempt(() => options.reviewMarkdownEdit(attempt.id, "discard"))}>Discard edits</button>
      </div>
    </section> : proposal ? <p className="wb-reply-status" role="status">
      {proposal.status === "accepted" ? "Markdown edits accepted." : "Markdown edits discarded."}
    </p> : null}
    {answer ? branches.map(({ chat, unread }) => {
      const anchor = chat.reference?.anchor;
      if (!anchor || !("messageId" in anchor) || anchor.messageId !== answer.id) return null;
      return <button key={chat.id} type="button" className="wb-source-link wb-branch-marker"
        title={anchor.kind === "chat-text" ? visiblePassageText(anchor.text) : undefined} data-unread={unread ? "" : undefined}
        onClick={() => options.open(chat.id)} onContextMenu={event => options.onPassageContext?.(event.nativeEvent, anchor)}>
        {chatTitle(chat)}
      </button>;
    }) : null}
    {pending ? <button type="button" className="wb-button wb-icon-button" disabled={changing} aria-label="Cancel" data-icon-tooltip="Cancel"
      onClick={() => void changeAttempt(() => options.cancel(attempt.id))}><SquareIcon size={16} aria-hidden="true" /></button> : null}
    {!pending && !answer && options.retry ? <button type="button" className="wb-button wb-icon-button" disabled={changing} aria-label="Retry" data-icon-tooltip="Retry"
      onClick={() => void changeAttempt(() => options.retry!(turn.question.id, attempt.id))}><RotateCwIcon size={16} aria-hidden="true" /></button> : null}
    {!answer ? <ResearchActivity history={attempt.evidence} /> : null}
  </>;
}

const researchThreadComponents: ThreadComponents = {
  UserText: ConversationQuestion,
  AssistantText: ConversationAnswer,
  AssistantDetails: ConversationReplyDetails,
  AssistantMore: ConversationResponseMenu,
};

export function createConversation(options: ConversationOptions) {
  const panel = element("section", "wb-panel wb-chat-panel");
  const sourceBar = element("header", "wb-panel-bar wb-conversation-header");
  let summary = options.summary;
  const label = element("span", "wb-conversation-label", summary ? chatTitle(summary) : options.draftTitle);
  const renameButton = iconButton("Rename conversation", "edit", editLabel);
  renameButton.hidden = true;
  const rename = element("form", "wb-conversation-rename");
  const input = element("input");
  input.setAttribute("aria-label", "Conversation label");
  input.maxLength = 160;
  input.required = true;
  const save = element("button", "app-icon");
  save.type = "submit";
  labelIconButton(save, "Save conversation label");
  setButtonIcon(save, "save");
  rename.append(input, save);
  rename.hidden = true;
  function editLabel() {
    if (!summary || !options.updateDetails) return;
    input.value = chatTitle(summary).slice(0, input.maxLength);
    label.hidden = true;
    rename.hidden = false;
    input.focus();
    input.select();
  }
  function finishRename() {
    rename.hidden = true;
    label.hidden = false;
    renameButton.focus();
  }
  rename.addEventListener("keydown", event => {
    if (event.key !== "Escape") return;
    event.preventDefault();
    finishRename();
  });
  rename.addEventListener("submit", async event => {
    event.preventDefault();
    const value = input.value.trim();
    if (!value || save.disabled) return;
    input.disabled = save.disabled = true;
    try { await options.updateDetails?.(value); finishRename(); }
    catch (error) { showError(error); }
    finally { input.disabled = save.disabled = false; }
  });
  const sourceStatus = element("span", "wb-page-number", "Source unavailable");
  const actions = element("div", "wb-conversation-actions");
  sourceBar.append(label, rename, sourceStatus, actions);
  const source = iconButton("Jump to anchor", "link", () => {
    const { anchor } = options.related();
    if (anchor) options.openSource(anchor);
  });
  actions.append(source);
  const debug = iconButton("Debug", "debug", () => {
    if (summary) options.openModelCalls({ kind: "conversation", conversation: { id: summary.id, label: chatTitle(summary) }, openedAt: options.openedAt });
  });
  debug.hidden = true;
  const contextButton = iconButton("Conversation source context", "settings", () => {
    if (!summary) return;
    const dialog = element("dialog", "wb-note-dialog wb-chat-details");
    dialog.setAttribute("aria-label", "Conversation source context");
    const form = element("form");
    const mode = element("select");
    mode.setAttribute("aria-label", "Context for branches");
    mode.add(new Option("Use forest defaults", ""));
    for (const [value, text] of Object.entries(conversationContextLabels)) mode.add(new Option(text, value));
    mode.value = summary.sourceContext?.mode ?? "";
    const submit = element("button", "wb-button", "Save source context");
    submit.type = "submit";
    const cancel = button("Cancel", () => dialog.close());
    const actions = element("div", "wb-passage-buttons");
    actions.append(submit, cancel);
    const message = element("p");
    message.setAttribute("role", "alert");
    form.append(mode, actions, message);
    form.addEventListener("submit", async event => {
      event.preventDefault();
      const value = mode.value;
      if (submit.disabled || (value !== "" && !isConversationContextMode(value))) return;
      mode.disabled = submit.disabled = cancel.disabled = true;
      message.textContent = "";
      try { await options.updateSourceContext(value || null); dialog.close(); }
      catch (error) {
        message.textContent = error instanceof Error ? error.message : String(error);
        mode.disabled = submit.disabled = cancel.disabled = false;
      }
    });
    dialog.append(element("h2", undefined, "Conversation source context"), form);
    dialog.addEventListener("cancel", event => { if (submit.disabled) event.preventDefault(); });
    dialog.addEventListener("close", () => dialog.remove(), { once: true });
    panel.append(dialog);
    dialog.showModal(); mode.focus();
  });
  contextButton.hidden = true;
  const bookmark = iconButton("Bookmark conversation", "bookmark", async () => {
    if (!summary || !options.updateDetails) return;
    bookmark.disabled = true;
    try { await options.updateDetails(undefined, !summary.bookmarked); }
    catch (error) { showError(error); }
    finally { bookmark.disabled = false; }
  });
  function updateSummary(next: ChatSummary) {
    summary = next;
    label.textContent = chatTitle(next);
    label.title = chatTitle(next);
    debug.hidden = false;
    contextButton.hidden = false;
    renameButton.hidden = !options.updateDetails;
    bookmark.hidden = !options.updateDetails;
    bookmark.setAttribute("aria-pressed", String(next.bookmarked));
    setButtonIcon(bookmark, next.bookmarked ? "bookmark-remove" : "bookmark");
    labelIconButton(bookmark, "Bookmark conversation", next.bookmarked ? "Remove conversation bookmark" : "Bookmark conversation");
    updateRelated();
  }
  bookmark.hidden = true;
  actions.append(debug, bookmark, renameButton, contextButton);
  panel.append(sourceBar);
  const relatedBar = element("div", "wb-panel-bar wb-conversation-related");
  let relatedSignature: string | undefined;
  function updateRelated() {
    const { anchor, source: file, unavailable, ancestors } = options.related();
    source.hidden = !anchor;
    source.disabled = unavailable;
    sourceStatus.hidden = !unavailable;
    const activeFile = anchor ? undefined : file;
    const links = ancestors.map(entry => [entry.id, chatTitle(entry)] as const);
    const signature = JSON.stringify([activeFile, unavailable, links]);
    if (signature === relatedSignature) return;
    relatedSignature = signature;
    const expanded = relatedBar.querySelector("details")?.open ?? false;
    relatedBar.replaceChildren();
    if (activeFile) {
      const link = button(activeFile.label, () => options.open(activeFile.id), "wb-source-link");
      link.disabled = unavailable;
      relatedBar.append(link);
    }
    if (links.length) {
      const path = element("details", "wb-ancestors");
      path.open = expanded;
      path.append(element("summary", undefined, "Ancestor path"));
      for (const [id, title] of links) path.append(button(title, () => options.open(id), "wb-source-link"));
      relatedBar.append(path);
    }
    relatedBar.hidden = !relatedBar.childElementCount;
  }
  panel.append(relatedBar);
  updateRelated();
  if (summary) updateSummary(summary);
  const container = element("div", "wb-thread-host");
  const loading = element("p", "wb-reply-status", "Loading conversation…");
  loading.setAttribute("role", "status");
  loading.hidden = !options.summary || !!options.chat;
  panel.append(loading, container);
  const thread = mountAssistantThread(container);
  let snapshot = conversationSnapshot(options.chat, options);
  let sending = false;
  let disposed = false;
  let error: string | undefined;
  let modelFile: import("../../shared/model-files").ModelFileReference | undefined;
  let choosingFile = false;
  let picker: HTMLDialogElement | undefined;

  async function chooseModelFile() {
    if (choosingFile || disposed) return;
    choosingFile = true;
    render();
    const host = window.drawbridge;
    try {
      if ((await host.getModel()).model !== "deepseek-flash") throw new Error("Choose DeepSeek Flash in Settings to attach a model file.");
      const account = await host.getModelFilesAccount();
      if (disposed) return;
      const dialog = element("dialog", "wb-model-file-picker");
      picker = dialog;
      dialog.setAttribute("aria-label", "Attach model file");
      const selection = element("select");
      selection.setAttribute("aria-label", "DeepSeek file");
      const status = element("p", undefined, "Loading model files…");
      status.setAttribute("role", "status");
      const files = new Map<string, import("../../shared/model-files").ModelFileReference>();
      const attach = button("Attach selected file", () => {
        modelFile = files.get(selection.value);
        dialog.close();
        render();
      });
      attach.disabled = true;
      dialog.append(selection, status, attach, button("Cancel", () => dialog.close()));
      dialog.addEventListener("close", () => { dialog.remove(); if (picker === dialog) picker = undefined; }, { once: true });
      panel.append(dialog);
      dialog.showModal();
      const seen = new Set<string>();
      let after: string | undefined;
      do {
        const page = await host.listConversationModelFiles(options.sessionId, account.revision, { after, order: "desc", limit: 100 });
        if (disposed || picker !== dialog) return;
        for (const file of page.files) {
          if (files.has(file.id)) continue;
          files.set(file.id, file);
          const option = element("option", undefined, file.filename + " · " + file.id);
          option.value = file.id;
          selection.append(option);
        }
        after = page.nextCursor;
        if (after && seen.has(after)) throw new Error("The model file list is incomplete.");
        if (after) seen.add(after);
      } while (after);
      status.textContent = files.size ? "" : "No model files are available.";
      attach.disabled = !files.size;
    } catch (reason) {
      picker?.close();
      showError(reason);
    } finally {
      choosingFile = false;
      if (!disposed) render();
    }
  }

  function inspect(attempt: ChatAttemptV1, payload: "Request" | "Response") {
    if (disposed || !summary) return;
    options.openModelCalls(savedCallSelection(attempt, { id: summary.id, label: chatTitle(summary) }, payload));
  }

  function showError(reason: unknown) {
    if (disposed) return;
    error = reason instanceof Error ? reason.message : String(reason);
    render();
  }
  async function send(question: string) {
    if (sending || (snapshot.chat && pending(snapshot.chat))) return false;
    sending = true;
    error = undefined;
    if (!summary) label.textContent = question.trim();
    render();
    try {
      if (await options.ask(question, undefined, modelFile?.id) === false) {
        if (!summary) label.textContent = options.draftTitle;
        return false;
      }
      modelFile = undefined;
    }
    catch (reason) {
      if (disposed) return;
      if (!summary) label.textContent = options.draftTitle;
      error = reason instanceof Error ? reason.message : String(reason);
      return false;
    } finally {
      sending = false;
      if (!disposed) render();
    }
  }
  function render() {
    const { chat, branches } = snapshot;
    const turns = new Map<string, Turn>();
    const messages = chat?.turns.flatMap((turn): ThreadMessageLike[] => {
      const { question, attempt } = turn;
      turns.set(question.id, turn);
      turns.set(attempt.id, turn);
      return [
        { id: question.id, role: "user", content: question.text },
        { id: attempt.id, role: "assistant", content: attemptText(attempt) },
      ];
    }) ?? [];
    thread.render({
      messages,
      isRunning: !!chat && pending(chat),
      isSendDisabled: sending || (!!options.summary && !chat),
      onSend: send,
      children: <ConversationThreadContext.Provider value={{
        chatId: chat?.id, turns, branches, options, inspect, report: showError,
      }}>
        <Thread autoFocus={false} components={researchThreadComponents} messagesLabel="Conversation history"
          viewport={{ className: "wb-history scroll-auto", turnAnchor: "bottom", scrollToBottomOnInitialize: false, scrollToBottomOnRunStart: false }}
          composer={{
            input: {
              "aria-label": "Question",
              placeholder: chat?.turns.length ? "Ask a follow-up…" : "Ask a question…",
            },
            sendLabel: "Send question",
            footer: <div className="wb-composer">
              {modelFile ? <div className="wb-model-file-reference">
                <span>{modelFile.filename}</span>
                <button type="button" disabled={sending} onClick={() => { modelFile = undefined; render(); }}>Remove attachment</button>
              </div> : <button className="wb-button" type="button" disabled={sending || choosingFile} onClick={() => void chooseModelFile()}>Attach model file</button>}
              <p className="wb-action-error" role="alert" hidden={error === undefined}>{error}</p>
            </div>,
          }} />
      </ConversationThreadContext.Provider>,
    });
  }

  render();
  const history = container.querySelector<HTMLElement>(".wb-history")!;
  const passageMessage = "[data-passage-message]";
  const messageRoot = '[data-slot="aui_user-message-root"], [data-slot="aui_assistant-message-root"]';
  function passageNode(messageId: string) {
    return Array.from(history.querySelectorAll<HTMLElement>(passageMessage)).find(node => node.dataset.messageId === messageId);
  }
  let lastSelection: ChatTextAnchorV1 | undefined;
  const quoteOf = (node: HTMLElement) => node.classList.contains("md-preview") ? selectedPreviewQuote(node) : selectedQuote(node);
  const rangeOf = (node: HTMLElement, saved: ChatTextAnchorV1["text"]) => node.classList.contains("md-preview")
    ? previewRange(node, saved) : exactRange(node, saved);
  function clearPassage() {
    lastSelection = undefined;
    for (const group of history.querySelectorAll("[data-passage]")) group.removeAttribute("data-passage");
  }
  function rememberSelection() {
    const selection = panel.ownerDocument.getSelection();
    const owner = selection?.anchorNode?.parentElement?.closest<HTMLElement>(passageMessage);
    const anchor = owner && history.contains(owner) && selectedAnchor(owner);
    if (!anchor) {
      clearPassage();
      return;
    }
    lastSelection = anchor;
    for (const group of history.querySelectorAll(messageRoot)) group.toggleAttribute("data-passage",group.contains(owner));
  }
  function messageAt(owner: HTMLElement) {
    for (const { question, attempt } of snapshot.chat?.turns ?? []) {
      if (question.id === owner.dataset.messageId) return { message: question, answer: false };
      if (attempt.status === "completed" && attempt.answer.id === owner.dataset.messageId) return { message: attempt.answer, answer: true };
    }
  }
  function selectedAnchor(owner: HTMLElement): ChatTextAnchorV1 | undefined {
    const chatId = snapshot.chat?.id;
    const text = quoteOf(owner);
    const entry = messageAt(owner);
    if (chatId && text && entry) return { version: 1, kind: "chat-text", chatId, messageId: entry.message.id, revision: entry.message.revision, text };
  }
  function messageAnchor(owner: HTMLElement): ChatTextAnchorV1 | WholeAnswerAnchorV1 | undefined {
    const chatId = snapshot.chat?.id;
    const entry = messageAt(owner);
    if (!chatId || !entry) return;
    const { message, answer } = entry;
    const common = { version: 1 as const, chatId, messageId: message.id, revision: message.revision };
    if (answer) return { ...common, kind: "whole-answer" };
    if (message.text.length) return { ...common, kind: "chat-text", text: { from: 0, to: message.text.length, quote: message.text, prefix: "", suffix: "" } };
  }
  function clickAway(event: PointerEvent) {
    if (event.button !== 0 || !(event.target instanceof Element)) return;
    const keep = event.target.closest("button")?.closest(messageRoot);
    if (keep?.hasAttribute("data-passage") && history.contains(keep)) return;
    const selection = panel.ownerDocument.getSelection();
    if (selection?.rangeCount && history.contains(selection.anchorNode)) selection.removeAllRanges();
    clearPassage();
  }
  const highlights: Array<{ name:string; range:Range; anchor:PassageAnchorV1 }> = [];
  let registry: HighlightRegistry | undefined;
  const hover = passageHover(panel);
  let hoverPoint: { x: number; y: number } | undefined;
  function markedAt(target: EventTarget | null, x: number, y: number) {
    const message = target instanceof Element && target.closest(passageMessage);
    if (!message) return [];
    return highlights.filter(({range}) => message.contains(range.commonAncestorContainer) &&
      Array.from(range.getClientRects()).some(rect => containsPoint(rect, x, y))).map(({anchor}) => anchor);
  }
  function updateHover() {
    if (!hoverPoint) return;
    const { x, y } = hoverPoint;
    const [anchor] = markedAt(panel.ownerDocument.elementFromPoint(x, y), x, y);
    const preview = anchor && options.previewText?.(anchor);
    if (preview) hover.show(preview, x, y);
    else hover.hide();
  }
  history.addEventListener("pointermove", event => {
    hoverPoint = { x: event.clientX, y: event.clientY };
    updateHover();
  });
  history.addEventListener("scroll", updateHover);
  history.addEventListener("pointerleave", () => {
    hoverPoint = undefined;
    hover.hide();
  });
  history.addEventListener("click", event => {
    if (event.defaultPrevented || !(event.target instanceof Element) ||
        event.target.closest("button, a, input, textarea") || panel.ownerDocument.getSelection()?.isCollapsed === false) return;
    const anchors = markedAt(event.target, event.clientX, event.clientY);
    if (anchors.length && options.openAnchors?.(anchors, panel)) hover.hide();
  });
  history.addEventListener("contextmenu", event => {
    const [saved] = markedAt(event.target, event.clientX, event.clientY);
    const owner = event.target instanceof Element && event.target.closest<HTMLElement>(passageMessage);
    const anchor = owner && selectedAnchor(owner);
    const picked = owner && options.canUseParentAnchor?.() && (anchor || messageAnchor(owner));
    const useAnchor = picked && options.useParentAnchor
      ? { label: "Use as destination Anchor", run: () => options.useParentAnchor!(picked) } : undefined;
    if (owner && anchor && options.note && options.explain) {
      const rect = rangeOf(owner, anchor.text)?.getBoundingClientRect();
      event.preventDefault(); hover.hide();
      passageActions(panel, event.clientX || rect?.left || 0, event.clientY || rect?.bottom || 0, {
        note: body => options.note!(anchor, body),
        explain: question => options.explain!(anchor, question),
        more: [
          ...(useAnchor ? [useAnchor] : []),
          ...(saved && options.removePassage ? [{label:"Delete passage",run:()=>options.removePassage!(saved)}] : []),
        ],
      });
      return;
    }
    if (useAnchor) {
      event.preventDefault(); hover.hide();
      contextMenu(panel, contextPoint(event), "Conversation message", [useAnchor]);
      return;
    }
    if (saved) options.onPassageContext?.(event, saved);
  });
  function clearHighlights() {
    for (const {name,range} of highlights) registry?.get(name)?.delete(range);
    highlights.length=0;
  }
  function update(chat?: ChatRecordV1) {
    if (chat) loading.hidden = true;
    const next = conversationSnapshot(chat, options);
    if (next.signature === snapshot.signature) return;
    snapshot = next;
    hover.hide();
    clearPassage();
    render();
    refreshHighlights();
  }
  function refreshHighlights() {
    clearHighlights();
    const owner = panel.ownerDocument;
    const view = owner.defaultView as typeof window | null;
    if (!view) return;
    registry = view.CSS.highlights;
    for (const anchor of snapshot.marks) {
      const node = passageNode(anchor.messageId);
      if (!node) continue;
      let range:Range|undefined;
      if(anchor.kind==="whole-answer") {range=owner.createRange();range.selectNodeContents(node);}
      else range=rangeOf(node,anchor.text);
      if(!range) continue;
      const name="wb-chatmark-"+(anchor.kind==="chat-text" ? anchor.text.from%3 : 0);
      if(!registry.has(name)) registry.set(name,new view.Highlight());
      registry.get(name)!.add(range); highlights.push({name,range,anchor});
    }
  }
  const ownerEvents = watchPanelDocument(panel, owner => {
    const releaseKeys = passageKeyboard(history, () => {
      rememberSelection();
      if (lastSelection) options.branch?.(lastSelection);
    });
    owner.addEventListener("selectionchange", rememberSelection);
    owner.addEventListener("pointerdown", clickAway, true);
    refreshHighlights();
    return () => {
      releaseKeys();
      clearHighlights();
      owner.removeEventListener("selectionchange", rememberSelection);
      owner.removeEventListener("pointerdown", clickAway, true);
    };
  });
  let pendingHighlights = 0;
  const renderObserver = new MutationObserver(() => {
    if (pendingHighlights) return;
    pendingHighlights = requestAnimationFrame(() => {
      pendingHighlights = 0;
      if (!disposed) refreshHighlights();
    });
  });
  renderObserver.observe(history, { childList: true, subtree: true });
  return { element: panel, update, updateSummary, refreshDocument: ownerEvents.refresh, failed(reason: unknown) { loading.hidden = true; showError(reason); },
    dispose() {
    picker?.close();
    disposed = true;
    renderObserver.disconnect();
    cancelAnimationFrame(pendingHighlights);
    ownerEvents.dispose();
    hover.dispose();
    thread.dispose();
  }, async jump(anchor: ChatTextAnchorV1|WholeAnswerAnchorV1, pulse = false) {
    const deadline = performance.now() + 1000;
    while (!disposed) {
      const answer = passageNode(anchor.messageId);
      if (anchor.kind === "whole-answer" && answer) { answer.scrollIntoView({ block: "center" }); return true; }
      const range = answer && anchor.kind === "chat-text" && rangeOf(answer, anchor.text);
      if (range) {
        if (pulse) {
          const passage = [...range.getClientRects()].find(rect => rect.width > 0 && rect.height > 0);
          if (passage) {
            const viewport = history.getBoundingClientRect();
            history.scrollBy({ top: passage.top - viewport.top - (viewport.height - passage.height) / 2 });
          }
          pulseRange(range);
        }
        else {
          const selection = panel.ownerDocument.getSelection();
          selection?.removeAllRanges(); selection?.addRange(range);
          answer!.scrollIntoView({ block: "nearest" });
        }
        return true;
      }
      if (performance.now() >= deadline) {
        if (!pulse) showError(new Error("Could not locate the saved parent passage."));
        return false;
      }
      await new Promise(requestAnimationFrame);
    }
    return false;
  } };
}
