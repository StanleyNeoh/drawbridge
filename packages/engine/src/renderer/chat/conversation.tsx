import type { SentQuestion } from "./sent-question";
import { ipcErrorMessage } from "../ipc-error";
import { providerForModel } from "../../shared/model-catalog";
import { Button, Checkbox, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle, DialogTrigger, Field, Input, Menu, MenuItem, MenuList, MenuPopover, MenuTrigger, MessageBar, MessageBarBody, Select, Tag } from "@fluentui/react-components";
import { ArrowClockwiseRegular, BookmarkFilled, BookmarkRegular, BugRegular, CheckmarkRegular, CopyRegular, DeleteRegular, DocumentRegular, EditRegular, LinkRegular, MoreHorizontalRegular, SettingsRegular, StopRegular } from "@fluentui/react-icons";
import { FluentSurface } from "../components/fluent/theme";
import { LoadingIndicator } from "../components/fluent/loading-indicator";
import { messageModelFiles, type ConversationRetryResult, type ModelFileSelection, type UploadedModelFile } from "../../shared/model-files";
import { MarkdownText } from "@/renderer/components/markdown-text";
import { ActionBarPrimitive, useAuiState, type TextMessagePartProps, type ThreadMessageLike } from "@assistant-ui/react";
import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Thread, type ThreadComponents } from "@/renderer/components/thread.aui";
import { visiblePassageText, type ChatAttemptV1, type ChatRecordV1, type ChatTextAnchorV1, type PassageAnchorV1,
  type DeletionTarget, type WholeAnswerAnchorV1 } from "../../shared/forest-contracts";
import { conversationContextLabels, isConversationContextMode, type ConversationContextMode } from "../../nodes/shared";
import { containsPoint, eventElement, exactRange, selectedQuote } from "../workbench/selection";
import { previewRange, trackMarkdownPreview, selectedPreviewQuote } from "../markdown/preview";
import { passageHover } from "../workbench/passage-hover";
import { selectionMenuTakesFocus } from "../workbench/selection-menu";
import { passageActions, passageKeyboard, type PassageQuestion } from "../workbench/passage-actions";
import type { AnchorJumpOptions } from "../workbench/anchor-navigation";
import { contextMenu, contextPoint } from "../workbench/context-menu";
import { element } from "../workbench/elements";
import { hasLegacyReply } from "../../shared/model-calls";
import { chatTitle, type ChatSummary } from "../../shared/chat-summary";
import { AnswerEvidence, ResearchActivity, type ResearchControls } from "./evidence";
import type { InlineCitations } from "./inline-citations";
import { pulseRange } from "../workbench/evidence-pulse";
import { watchPanelDocument } from "../workbench/panel-document";
import { mountAssistantThread } from "./assistant-thread";
import { ConversationAttachments } from "./attachment-picker";
import "./conversation.css";

import { savedCallSelection, type ModelCallSelection } from "./model-call-selection";

function pendingStatus(status: ChatAttemptV1["status"] | undefined) {
  return status === "queued" || status === "running";
}

export function pending(chat: ChatRecordV1) {
  return chat.turns.some(({ attempt }) => pendingStatus(attempt.status));
}

interface ConversationOptions {
  signal: AbortSignal;
  previewText?(anchor: PassageAnchorV1): string;
  onDeletionContext?(event: MouseEvent, target: DeletionTarget): void;
  removeConversation?(id: string, owner: HTMLElement): void;
  removePassage?(anchor:PassageAnchorV1):void;
  canUseParentAnchor?(): boolean;
  useParentAnchor?(anchor: PassageAnchorV1): void;
  chat?: ChatRecordV1;
  summary?: ChatSummary;
  open(id: string): void;
  openSource(anchor?: PassageAnchorV1): void;
  related(): {
    hasParent: boolean;
    anchor?: PassageAnchorV1;
    source?: { id: string; label: string };
    unavailable: boolean;
    ancestors: ChatSummary[];
  };
  openedAt: number;
  sessionId: string;
  openModelCalls(selection: ModelCallSelection, source: HTMLElement): void;
  branch?(anchor: ChatTextAnchorV1): void;
  explain?(anchor: ChatTextAnchorV1, question: PassageQuestion): Promise<SentQuestion | false>;
  addMarkdown?(owner: HTMLElement, anchor: PassageAnchorV1): Promise<void>;
  reviewMarkdownEdit(attemptId: string, decision: "accept" | "discard"): Promise<void>;
  retry?(questionId: string, attemptId: string): Promise<ConversationRetryResult>;
  recoverQuestion(question: string, background?: boolean): void;
  initialQuestion?: string;
  updateDetails?(label?: string, bookmarked?: boolean): Promise<void>;
  updateSourceContext(mode: ConversationContextMode | null): Promise<void>;
  draftTitle: string;
  branches?(): Array<{chat: ChatSummary; unread:boolean}>;
  marks?(): Array<ChatTextAnchorV1|WholeAnswerAnchorV1>;
  openAnchors?(anchors: readonly PassageAnchorV1[], owner: HTMLElement): boolean;
  research?: ResearchControls;
  webPolicy?(): "ask" | "automatic" | "off";
  ask(question: string, attachments: ModelFileSelection[], requestWebSearch: boolean): Promise<SentQuestion | false>;
  cancel(id: string): Promise<void>;
}

type Turn = ChatRecordV1["turns"][number];
type TranscriptTurn = Turn & { attemptNumber: number; canRetry: boolean };
type Branches = ReturnType<NonNullable<ConversationOptions["branches"]>>;

interface ConversationThreadView {
  chatId: string | undefined;
  turns: Map<string, TranscriptTurn>;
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
  if (attempt.partialText) return attempt.partialText;
  return attemptStatus(attempt);
}

function attemptStatus(attempt: ChatAttemptV1) {
  if (attempt.statusMessage) return attempt.statusMessage;
  if (attempt.status === "failed") return {
    "content-filter": "The Provider declined this request. Revise the question before retrying.",
    "invalid-key": "The Provider rejected access. Check your API key and account permissions in Settings and your Provider account, then retry.",
    "rate-limit": "The Provider limited this request. Wait before retrying, or check usage limits and credits in your Provider account.",
    "timeout": "The Provider request timed out. Retry, or choose another Model in Settings.",
    "unavailable": "The Provider could not complete the request. Check your connection and Provider service status, then retry. If it persists, review the request in Debug.",
  }[attempt.code];
  if (attempt.status === "canceled") return attempt.partialText
    ? "Cancelled. Partial output is retained. Retry to start a new Attempt."
    : "Cancelled. Retry to start a new Attempt.";
  if (attempt.status === "interrupted") return "Interrupted before completion. Retry to start a new Attempt.";
  if (attempt.status === "queued") return "Request queued";
  const request = attempt.requests?.at(-1);
  if (!request) return "Preparing request";
  if (request.response !== undefined) return "Finishing response";
  return attempt.partialText ? "Receiving response" : "Waiting for Provider response";
}

function RequestProgress({ attempt }: { attempt: ChatAttemptV1 }) {
  const [clock, setClock] = useState(Date.now);
  const active = pendingStatus(attempt.status);
  useEffect(() => {
    if (!active) return;
    setClock(Date.now());
    const timer = setInterval(() => setClock(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [active, attempt.id]);
  const seconds = Math.max(0, Math.floor((("finishedAt" in attempt ? Date.parse(attempt.finishedAt) : clock) - Date.parse(attempt.startedAt)) / 1000));
  const elapsed = seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
  const status = attemptStatus(attempt);
  return <div className="wb-request-progress">
    <p className="wb-reply-status" role={active ? undefined : "status"}>{active ? <LoadingIndicator label={status} /> : null}<span>{status}</span></p>
    {Number.isFinite(seconds) ? <span className="wb-request-elapsed" aria-live="off">Elapsed {elapsed}</span> : null}
  </div>;
}

function projectTranscript(chat: ChatRecordV1 | undefined) {
  const turns = new Map<string, TranscriptTurn>();
  const messages = chat?.turns.flatMap((turn): ThreadMessageLike[] => {
    const { question } = turn;
    const attempts = [...turn.previousAttempts ?? [], turn.attempt];
    const projected = attempts.map((attempt, index) => {
      const entry = { ...turn, attempt, attemptNumber: index + 1,
        canRetry: turn === chat.turns.at(-1) && attempt.id === turn.attempt.id };
      turns.set(attempt.id, entry);
      return { id: attempt.id, role: "assistant" as const, content: attemptText(attempt) };
    });
    turns.set(question.id, turns.get(turn.attempt.id)!);
    return [
      { id: question.id, role: "user", content: question.text },
      ...projected,
    ];
  }) ?? [];
  return { turns, messages };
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
  const files = turn ? messageModelFiles(turn.question) : [];
  return <div className="wb-question-row">
    <div className="wb-question-content">
      <p className="wb-sent-question" data-passage-message={turn ? "" : undefined} data-message-id={turn?.question.id}>{text}</p>
      {files.length ? <ul className="wb-attachment-tags" aria-label="Attached files">{files.map((file, index) =>
        <li key={file.provider + "/" + file.id + "/" + index}><Tag size="small" shape="rounded" icon={<DocumentRegular />}
          title={file.filename}>{file.filename}</Tag></li>)}</ul> : null}
    </div>
    {attempt?.requests?.length ? <Menu positioning="below-end">
      <MenuTrigger disableButtonEnhancement>
        <Button appearance="subtle" size="small" icon={<MoreHorizontalRegular />} className="wb-raw-trigger"
          aria-label="Question options" data-icon-tooltip="Question options" />
      </MenuTrigger>
      <MenuPopover className="wb-conversation-menu"><MenuList><MenuItem onClick={() => setTimeout(() => view.inspect(attempt, "Request"), 0)}>
        View raw request
      </MenuItem></MenuList></MenuPopover>
    </Menu> : null}
  </div>;
}

function ConversationAnswer({ text }: TextMessagePartProps) {
  const { turn, view } = useConversationTurn();
  if (turn?.attempt.status !== "completed") return <>
    {turn ? <RequestProgress attempt={turn.attempt} /> : <p className="wb-reply-status">{text}</p>}
    {turn?.attempt.partialText ? <article className="md-preview"><MarkdownText sourceOffsets /></article> : null}
  </>;
  const { id, answer, evidence } = turn.attempt;
  const { chatId, options } = view;
  if (evidence && chatId && options.research) return <AnswerEvidence history={evidence} text={text}
    renderAnswer={citations => <AnswerText messageId={answer.id} text={text} citations={citations} />}
    openSource={source => options.research!.openSource(source, chatId, id)}
    openImage={url => options.research!.openImage(url, chatId, id)} />;
  return <AnswerText messageId={answer.id} text={text} />;
}

function ConversationResponseActions() {
  const { view, turn } = useConversationTurn();
  const attempt = turn?.attempt;
  const canInspect = attempt && (hasLegacyReply(attempt) || attempt.requests?.some(request => request.response !== undefined));
  const copied = useAuiState(state => state.message.isCopied);
  return <ActionBarPrimitive.Root className="aui-assistant-action-bar-root wb-response-actions" hideWhenRunning autohide="not-last">
    <ActionBarPrimitive.Copy asChild>
      <Button size="small" appearance="subtle" icon={copied ? <CheckmarkRegular /> : <CopyRegular />} aria-label="Copy" data-icon-tooltip="Copy" />
    </ActionBarPrimitive.Copy>
    <Menu positioning="below-start">
      <MenuTrigger disableButtonEnhancement>
        <Button size="small" appearance="subtle" icon={<MoreHorizontalRegular />} aria-label="More" data-icon-tooltip="More" />
      </MenuTrigger>
      <MenuPopover className="wb-conversation-menu"><MenuList>
        {canInspect ? <MenuItem onClick={() => setTimeout(() => view.inspect(attempt, "Response"), 0)}>View raw response</MenuItem> : null}
        <ActionBarPrimitive.ExportMarkdown asChild><MenuItem>Export as Markdown</MenuItem></ActionBarPrimitive.ExportMarkdown>
      </MenuList></MenuPopover>
    </Menu>
  </ActionBarPrimitive.Root>;
}

function ConversationReplyDetails() {
  const { view: { branches, options, report }, turn } = useConversationTurn();
  const attempt = turn?.attempt;
  const answer = attempt?.status === "completed" ? attempt.answer : undefined;
  const pending = attempt?.status === "queued" || attempt?.status === "running";
  const [changing, setChanging] = useState(false);
  const [retryIssue, setRetryIssue] = useState<string>();

  async function changeAttempt(action: () => Promise<void>) {
    setChanging(true);
    try { await action(); }
    catch (reason) { report(reason); }
    finally { setChanging(false); }
  }

  if (!turn || !attempt) return null;
  const proposal = attempt.status === "completed" ? attempt.markdownEdit : undefined;
  const savedFile = attempt.status === "completed" ? attempt.markdownFile : undefined;
  return <>
    {turn.previousAttempts?.length ? <p className="wb-reply-status">Attempt {turn.attemptNumber}</p> : null}
    {savedFile ? <div className="wb-markdown-file-result">
      <span>{savedFile.relativePath.split("/").at(-1)}</span>
      <Button appearance="subtle" size="small" onClick={() => options.open(savedFile.resourceId)}>
        Open Markdown document
      </Button>
    </div> : null}
    {proposal?.status === "pending" ? <section className="wb-inline-edit" aria-label="Proposed Markdown edits">
      <h4>Proposed Markdown edits</h4>
      {proposal.edits.map(edit => {
        const { before, replacement } = edit.preview ?? edit;
        return <div className="wb-inline-edit-diff" key={edit.from}>
          {before ? <del aria-label="Original text">{before}</del> : null}
          {replacement && <ins aria-label="Proposed replacement">{replacement}</ins>}
        </div>;
      })}
      <div className="wb-inline-edit-actions">
        <Button size="small" appearance="primary" disabled={changing}
          onClick={() => void changeAttempt(() => options.reviewMarkdownEdit(attempt.id, "accept"))}>Accept edits</Button>
        <Button size="small" appearance="secondary" disabled={changing}
          onClick={() => void changeAttempt(() => options.reviewMarkdownEdit(attempt.id, "discard"))}>Discard edits</Button>
      </div>
    </section> : proposal ? <p className="wb-reply-status" role="status">
      {proposal.status === "accepted" ? "Markdown edits accepted." : "Markdown edits discarded."}
    </p> : null}
    {answer ? branches.map(({ chat, unread }) => {
      const anchor = chat.reference?.anchor;
      if (!anchor || !("messageId" in anchor) || anchor.messageId !== answer.id) return null;
      return <Button key={chat.id} appearance="subtle" size="small" className="wb-branch-marker"
        title={anchor.kind === "chat-text" ? visiblePassageText(anchor.text) : undefined} data-unread={unread ? "" : undefined}
        onClick={() => options.open(chat.id)} onContextMenu={event => options.onDeletionContext?.(event.nativeEvent, { kind: "conversation", id: chat.id })}>
        {chatTitle(chat)}
      </Button>;
    }) : null}
    {pending ? <Button appearance="subtle" size="small" icon={<StopRegular />} disabled={changing}
      onClick={() => void changeAttempt(() => options.cancel(attempt.id))}>Cancel</Button> : null}
    {!pending && !answer && turn.canRetry && options.retry ? <div className="wb-retry-actions" data-attempt-id={attempt.id}>
      <Button appearance="secondary" size="small" icon={<ArrowClockwiseRegular />} disabled={changing}
        onClick={() => void changeAttempt(async () => {
          const result = await options.retry!(turn.question.id, attempt.id);
          setRetryIssue(result.kind === "attachment-unavailable" ? result.message : undefined);
        })}>Retry</Button>
      {retryIssue || attempt.attachmentUnavailable ? <Button appearance="subtle" size="small"
        onClick={() => options.recoverQuestion(turn.question.text)}>Copy question to new draft</Button> : null}
    </div> : null}
    {retryIssue ? <MessageBar intent="warning"><MessageBarBody>{retryIssue}</MessageBarBody></MessageBar> : null}
    {!answer ? <ResearchActivity history={attempt.evidence} /> : null}
  </>;
}

const researchThreadComponents: ThreadComponents = {
  UserText: ConversationQuestion,
  AssistantText: ConversationAnswer,
  AssistantDetails: ConversationReplyDetails,
  AssistantActions: ConversationResponseActions,
};

function ConversationHeader({ summary, draftTitle, options, owner, report }: {
  summary?: ChatSummary;
  draftTitle: string;
  options: ConversationOptions;
  owner: HTMLElement;
  report(error: unknown): void;
}) {
  const title = summary ? chatTitle(summary) : draftTitle;
  const { anchor, hasParent, source, ancestors, unavailable } = options.related();
  const sourceAction = anchor ? "Jump to anchor" : "Open parent";
  const [name, setName] = useState<string>();
  const [renaming, setRenaming] = useState(false);
  const [bookmarking, setBookmarking] = useState(false);
  const [compact, setCompact] = useState(false);
  useLayoutEffect(() => {
    const resize = new ResizeObserver(([entry]) => setCompact(entry.contentRect.width < 340));
    resize.observe(owner);
    return () => resize.disconnect();
  }, [owner]);
  const rename = useRef<HTMLButtonElement>(null);
  const nameInput = useRef<HTMLInputElement>(null);
  const wasRenaming = useRef(false);
  useLayoutEffect(() => {
    if (name !== undefined && !wasRenaming.current) {
      nameInput.current?.focus();
      nameInput.current?.select();
    } else if (name === undefined && wasRenaming.current) rename.current?.focus();
    wasRenaming.current = name !== undefined;
  }, [name]);

  async function saveName(event: React.FormEvent) {
    event.preventDefault();
    const value = name?.trim();
    if (!value || renaming) return;
    setRenaming(true);
    try { await options.updateDetails?.(value); setName(undefined); }
    catch (error) { report(error); }
    finally { setRenaming(false); }
  }

  async function bookmark() {
    if (!summary || bookmarking) return;
    setBookmarking(true);
    try { await options.updateDetails?.(undefined, !summary.bookmarked); }
    catch (error) { report(error); }
    finally { setBookmarking(false); }
  }

  return <>
    <header className="wb-panel-bar wb-conversation-header">
      {name === undefined ? <span className="wb-conversation-label" title={title}>{title}</span> :
        <form className="wb-conversation-rename" onSubmit={event => void saveName(event)} onKeyDown={event => {
          if (event.key === "Escape" && !renaming) { event.preventDefault(); setName(undefined); }
        }}>
          <Input ref={nameInput} size="small" aria-label="Conversation label" maxLength={160} required
            disabled={renaming} value={name} onChange={(_event, data) => setName(data.value)} />
          <Button type="submit" size="small" appearance="primary" icon={<CheckmarkRegular />} aria-label="Save conversation label"
            disabled={renaming || !name.trim()} />
        </form>}
      {unavailable ? <span className="wb-page-number">Source unavailable</span> : null}
      <div className="wb-conversation-actions">
        {anchor || hasParent && !source && !ancestors.length ? <Button appearance="subtle" size="small" icon={<LinkRegular />}
          aria-label={sourceAction} data-icon-tooltip={sourceAction} disabled={unavailable && !hasParent}
          onClick={() => options.openSource(anchor)} /> : null}
        {summary && compact ? <Menu>
          <MenuTrigger disableButtonEnhancement><Button ref={rename} size="small" appearance="subtle" icon={<MoreHorizontalRegular />}
            aria-label="Conversation actions" /></MenuTrigger>
          <MenuPopover className="wb-conversation-menu"><MenuList>
            {options.updateDetails && <>
              <MenuItem icon={<EditRegular />} onClick={() => setName(title.slice(0, 160))}>Rename conversation</MenuItem>
              <MenuItem icon={<BookmarkRegular />} disabled={bookmarking} onClick={() => void bookmark()}>
                {summary.bookmarked ? "Remove conversation bookmark" : "Bookmark conversation"}
              </MenuItem>
            </>}
            <MenuItem icon={<BugRegular />} onClick={() => options.openModelCalls({ kind: "conversation",
              conversation: { id: summary.id, label: chatTitle(summary) }, openedAt: options.openedAt }, owner)}>Debug</MenuItem>
            {hasParent && options.removeConversation && <MenuItem icon={<DeleteRegular />}
              onClick={() => options.removeConversation?.(summary.id, owner)}>Delete conversation</MenuItem>}
          </MenuList></MenuPopover>
        </Menu> : null}
        {!compact && summary ? <Button appearance="subtle" size="small" icon={<BugRegular />} aria-label="Debug" data-icon-tooltip="Debug"
          onClick={() => options.openModelCalls({ kind: "conversation", conversation: { id: summary.id, label: chatTitle(summary) },
            openedAt: options.openedAt }, owner)} /> : null}
        {!compact && summary && options.updateDetails ? <>
          <Button appearance="subtle" size="small" icon={summary.bookmarked ? <BookmarkFilled /> : <BookmarkRegular />}
            aria-label="Bookmark conversation" data-icon-tooltip={summary.bookmarked ? "Remove conversation bookmark" : "Bookmark conversation"}
            aria-pressed={summary.bookmarked} disabled={bookmarking} onClick={() => void bookmark()} />
          <Button ref={rename} appearance="subtle" size="small" icon={<EditRegular />} aria-label="Rename conversation"
            data-icon-tooltip="Rename conversation" onClick={() => setName(title.slice(0, 160))} />
        </> : null}
        {!compact && summary && hasParent && options.removeConversation ? <Button appearance="subtle" size="small" icon={<DeleteRegular />}
          aria-label="Delete conversation" data-icon-tooltip="Delete conversation"
          onClick={() => options.removeConversation?.(summary.id, owner)} /> : null}
        {summary ? <ConversationSourceContext summary={summary} save={options.updateSourceContext} /> : null}
      </div>
    </header>
    {(!anchor && source) || ancestors.length ? <div className="wb-panel-bar wb-conversation-related">
      {!anchor && source ? <Button appearance="subtle" size="small" className="wb-source-link" disabled={unavailable && !hasParent}
        onClick={() => hasParent ? options.openSource() : options.open(source.id)}>{source.label}</Button> : null}
      {ancestors.length ? <details className="wb-ancestors">
        <summary>Ancestor path</summary>
        {ancestors.map(chat => <Button key={chat.id} appearance="subtle" size="small" className="wb-source-link"
          onClick={() => options.open(chat.id)}>{chatTitle(chat)}</Button>)}
      </details> : null}
    </div> : null}
  </>;
}

function ConversationSourceContext({ summary, save }: {
  summary: ChatSummary;
  save(mode: ConversationContextMode | null): Promise<void>;
}) {
  const title = "Conversation Anchor Context";
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<ConversationContextMode | "">(summary.sourceContext?.mode ?? "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string>();
  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (saving) return;
    setSaving(true);
    setError(undefined);
    try { await save(mode || null); setOpen(false); }
    catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); }
    finally { setSaving(false); }
  }
  return <Dialog open={open} onOpenChange={(_event, data) => {
    if (saving) return;
    if (data.open) { setMode(summary.sourceContext?.mode ?? ""); setError(undefined); }
    setOpen(data.open);
  }}>
    <DialogTrigger disableButtonEnhancement>
      <Button appearance="subtle" size="small" icon={<SettingsRegular />} aria-label={title} data-icon-tooltip={title} />
    </DialogTrigger>
    <DialogSurface><form onSubmit={event => void submit(event)}>
      <DialogBody>
        <DialogTitle>{title}</DialogTitle>
        <DialogContent>
          <Field label="Anchor Context for branches">
            <Select autoFocus value={mode} disabled={saving} onChange={(_event, data) => {
              if (data.value === "" || isConversationContextMode(data.value)) setMode(data.value);
            }}>
              <option value="">Use forest defaults</option>
              {Object.entries(conversationContextLabels).map(([value, text]) => <option key={value} value={value}>{text}</option>)}
            </Select>
          </Field>
          {error ? <MessageBar intent="error"><MessageBarBody>{error}</MessageBarBody></MessageBar> : null}
        </DialogContent>
        <DialogActions>
          <Button type="button" onClick={() => setOpen(false)} disabled={saving}>Cancel</Button>
          <Button appearance="primary" type="submit" disabled={saving}>Save Anchor Context</Button>
        </DialogActions>
      </DialogBody>
    </form></DialogSurface>
  </Dialog>;
}

export function createConversation(options: ConversationOptions) {
  const panel = element("section", "wb-panel wb-chat-panel");
  let summary = options.summary;
  let draftTitle = options.draftTitle;
  function updateSummary(next: ChatSummary) {
    summary = next;
    render();
  }
  const container = element("div", "wb-thread-host");
  const loading = element("p", "wb-reply-status", "Loading conversation…");
  loading.setAttribute("role", "status");
  loading.hidden = !options.summary || !!options.chat;
  panel.append(loading, container);
  const thread = mountAssistantThread(container);
  let snapshot = conversationSnapshot(options.chat, options);
  let transcript = projectTranscript(snapshot.chat);
  let threadView = conversationThreadView();
  let sending = false;
  let draftText = "";
  const onDraftChange = (text: string) => { draftText = text; };
  let sent: SentQuestion | undefined;
  let openError: string | undefined;
  let disposed = false;
  let error: string | undefined;
  let transcriptError: string | undefined;
  let attachments: UploadedModelFile[] = [];
  let pickerOpen = false;
  let requestWebSearch = false;
  let supportsWeb = false;
  let modelRead = 0;
  function loadWebCapability() {
    const version = ++modelRead;
    requestWebSearch = supportsWeb = false;
    if (!options.webPolicy || !window.drawbridge.getModel) return;
    void window.drawbridge.getModel().then(status => {
      if (disposed || version !== modelRead) return;
      supportsWeb = providerForModel(status.model) === "deepseek";
      render();
    }).catch(() => {});
  }
  loadWebCapability();
  const releaseAccount = window.drawbridge.onConversationFilesAccountChanged(() => {
    if (disposed) return;
    loadWebCapability();
    if (!attachments.length && !pickerOpen) { render(); return; }
    attachments = [];
    pickerOpen = false;
    error = "The Provider account or Model changed. Select the files again.";
    render();
  });

  function inspect(attempt: ChatAttemptV1, payload: "Request" | "Response") {
    if (disposed || !summary) return;
    const selection = savedCallSelection(attempt, { id: summary.id, label: chatTitle(summary) }, payload);
    if (selection) options.openModelCalls(selection, panel);
  }

  function showError(reason: unknown) {
    if (disposed) return;
    error = reason instanceof Error ? reason.message : String(reason);
    render();
  }
  async function openSentConversation(receipt: SentQuestion) {
    openError = undefined;
    if (!disposed) render();
    try {
      await receipt.open();
      sent = undefined;
    } catch (reason) {
      openError = ipcErrorMessage(reason);
    } finally { if (!disposed) render(); }
  }
  async function send(question: string) {
    if (sending || sent || pickerOpen || running() || (summary && !snapshot.chat)) return false;
    sending = true;
    error = undefined;
    if (!summary) draftTitle = question.trim();
    render();
    try {
      const files = attachments.map(({ id, provider, revision }) => ({ id, provider, revision }));
      const receipt = await options.ask(question, files, supportsWeb && options.webPolicy?.() === "ask" && requestWebSearch);
      if (!receipt) {
        if (!disposed && !summary) draftTitle = options.draftTitle;
        return false;
      }
      attachments = [];
      requestWebSearch = false;
      sent = receipt;
      void openSentConversation(receipt);
    }
    catch (reason) {
      if (disposed) return;
      if (!summary) draftTitle = options.draftTitle;
      error = reason instanceof Error ? reason.message : String(reason);
      return false;
    } finally {
      sending = false;
      if (!disposed) render();
    }
  }
  function conversationThreadView(): ConversationThreadView {
    return { chatId: snapshot.chat?.id, turns: transcript.turns, branches: snapshot.branches, options, inspect, report: showError };
  }

  function running() {
    return pendingStatus(summary?.latestAttempt?.status) || (snapshot.chat !== undefined && pending(snapshot.chat));
  }

  function render() {
    const { chat } = snapshot;
    thread.render({
      messages: transcript.messages,
      isRunning: running(),
      isSendDisabled: sending || !!sent || pickerOpen || (!!options.summary && !chat),
      initialQuestion: options.initialQuestion,
      onSend: send,
      onDraftChange,
      onDraftConflict: text => { if (!disposed) options.recoverQuestion(text, true); },
      children: <FluentSurface className="wb-conversation-thread" targetDocument={panel.ownerDocument}>
        <ConversationHeader summary={summary} draftTitle={draftTitle} options={options} owner={panel} report={showError} />
        {sent && openError === undefined ? <p className="wb-request-submitting" role="status">Question sent. Opening Conversation…</p>
          : sending && !running() ? <p className="wb-request-submitting"><LoadingIndicator label="Submitting question" />Submitting question…</p> : null}
        <ConversationThreadContext.Provider value={threadView}>
          <Thread autoFocus={Boolean(options.initialQuestion)} components={researchThreadComponents} messagesLabel="Conversation history"
          viewport={{ className: "wb-history scroll-auto", turnAnchor: "bottom", scrollToBottomOnInitialize: false, scrollToBottomOnRunStart: false }}
          composer={{
            input: {
              "aria-label": "Question",
              placeholder: chat?.turns.length ? "Ask a follow-up…" : "Ask a question…",
            },
            sendLabel: "Send question",
            footer: <div className="wb-composer">
              {supportsWeb && (options.webPolicy?.() === "ask"
                ? <Checkbox label="Allow web research for this question" checked={requestWebSearch} disabled={sending || !!sent}
                  onChange={(_, data) => { requestWebSearch = data.checked === true; render(); }} />
                : <span>Web research {options.webPolicy?.() === "automatic" ? "is automatic" : "is off"}</span>)}
              <ConversationAttachments owner={panel} sessionId={options.sessionId} attachments={attachments}
                disabled={sending || !!sent} open={pickerOpen} onChange={files => { attachments = files; error = undefined; render(); }}
                onPickerOpen={open => { pickerOpen = open; if (open) error = undefined; render(); }} />
              {error || transcriptError ? <MessageBar intent="error"><MessageBarBody>{error ?? transcriptError}</MessageBarBody></MessageBar> : null}
              {sent && openError !== undefined ? <MessageBar intent="warning"><MessageBarBody>
                Question sent. Could not open the Conversation. {openError}
                <Button size="small" onClick={() => { if (sent && openError !== undefined) void openSentConversation(sent); }}>Open sent Conversation</Button>
              </MessageBarBody></MessageBar> : null}
            </div>,
          }} />
        </ConversationThreadContext.Provider>
      </FluentSurface>,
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
    const target = eventElement(event.target);
    if (event.button !== 0 || !target) return;
    const keep = target.closest("button")?.closest(messageRoot);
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
    const message = eventElement(target)?.closest(passageMessage);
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
    const target = eventElement(event.target);
    if (event.defaultPrevented || !target ||
        target.closest("button, a, input, textarea") || panel.ownerDocument.getSelection()?.isCollapsed === false) return;
    const anchors = markedAt(event.target, event.clientX, event.clientY);
    if (anchors.length && options.openAnchors?.(anchors, panel)) hover.hide();
  });
  history.addEventListener("contextmenu", event => {
    if (event.defaultPrevented || eventElement(event.target)?.closest(".wb-branch-marker")) return;
    const [saved] = markedAt(event.target, event.clientX, event.clientY);
    const owner = eventElement(event.target)?.closest<HTMLElement>(passageMessage);
    const anchor = owner && selectedAnchor(owner);
    const picked = owner && options.canUseParentAnchor?.() && (anchor || messageAnchor(owner));
    const useAnchor = picked && options.useParentAnchor
      ? { label: "Use as destination Anchor", run: () => options.useParentAnchor!(picked) } : undefined;
    if (owner && anchor && (options.addMarkdown || options.explain)) {
      const rect = rangeOf(owner, anchor.text)?.getBoundingClientRect();
      event.preventDefault(); hover.hide();
      passageActions(panel, event.clientX || rect?.left || 0, event.clientY || rect?.bottom || 0, {
        addMarkdown: options.addMarkdown && (() => options.addMarkdown!(panel, anchor)),
        signal: options.signal,
        takeFocus: selectionMenuTakesFocus(event),
        explain: options.explain && (question => options.explain!(anchor, question)),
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
    if (saved) options.onDeletionContext?.(event, saved);
  });
  function clearHighlights() {
    for (const {name,range} of highlights) registry?.get(name)?.delete(range);
    highlights.length=0;
  }
  function update(chat?: ChatRecordV1) {
    if (chat) loading.hidden = true;
    const next = conversationSnapshot(chat, options);
    if (next.signature === snapshot.signature) return;
    if (next.chat !== snapshot.chat) transcript = projectTranscript(next.chat);
    snapshot = next;
    threadView = conversationThreadView();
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
    render();
    const releaseKeys = passageKeyboard(history, () => {
      rememberSelection();
      if (lastSelection) options.branch?.(lastSelection);
    }, panel);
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
  return { element: panel, update, updateSummary, refreshDocument: ownerEvents.refresh,
    questionDraft: () => ({ text: draftText, dirty: !!draftText.trim() || sending || !!attachments.length }),
    loaded(record: ChatRecordV1) {
      if (transcriptError !== undefined) {
        transcriptError = undefined;
        render();
      }
      update(record);
    },
    failed(reason: unknown) {
      loading.hidden = true;
      transcriptError = reason instanceof Error ? reason.message : String(reason);
      render();
    },
    dispose() {
    disposed = true;
      releaseAccount();
    renderObserver.disconnect();
    cancelAnimationFrame(pendingHighlights);
    ownerEvents.dispose();
    hover.dispose();
    thread.dispose();
  }, async jump(anchor: ChatTextAnchorV1 | WholeAnswerAnchorV1, { pulse = false, reportFailure = true }: AnchorJumpOptions = {}) {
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
        if (!pulse && reportFailure) showError(new Error("Could not locate the saved parent passage."));
        return false;
      }
      await new Promise(requestAnimationFrame);
    }
    return false;
  } };
}
