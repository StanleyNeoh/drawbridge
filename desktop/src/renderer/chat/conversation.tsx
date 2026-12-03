import { DropdownMenu } from "radix-ui";
import { MoreHorizontalIcon } from "lucide-react";
import { MarkdownText } from "@/renderer/components/markdown-text";
import { ActionBarMorePrimitive, useAuiState, type TextMessagePartProps, type ThreadMessageLike } from "@assistant-ui/react";
import { createContext, useCallback, useContext, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Thread, type ThreadComponents } from "@/renderer/components/thread.aui";
import type { ChatAttemptV1, ChatRecordV1, ChatTextAnchorV1, ForestManifestV1, NoteRecordV1, PassageAnchorV1, ResourceRecord, WholeAnswerAnchorV1 } from "../../shared/forest-contracts";
import type { HostOperations } from "../../shared/host-contracts";
import { visiblePassageText, type ChatRequestSnapshot, type DeletionTarget } from "../../shared/forest-contracts";
import { exactRange, selectedQuote } from "../workbench/selection";
import { previewRange, trackMarkdownPreview, selectedPreviewQuote } from "../markdown/preview";
import { passageHover } from "../workbench/passage-hover";
import { passageActions, passageKeyboard } from "../workbench/passage-actions";
import { button, element } from "../workbench/elements";
import type { ForestSettings, ResearchPrompt, ResearchDecision, ResearchScope } from "../../shared/forest-contracts";
import { evidenceView, type ResearchControls } from "./evidence";
import { mountAssistantThread } from "./assistant-thread";

import { inspectRaw } from "./raw-inspector";

export interface DeletionPlan { notes: string[]; chats: string[]; anchors: string[]; revision: string }

export interface ForestSession {
  sessionId: string;
  name: string;
  forest: ForestManifestV1;
  chats: ChatRecordV1[];
  warnings: string[];
  availableResourceIds: string[];
  notes?: NoteRecordV1[];
  prompts?: ResearchPrompt[];
  anchors?: Array<{id:string; anchor:PassageAnchorV1}>;
}

export interface ForestWorkbenchApi {
  rasterise(chatId: string, command: string): Promise<ResourceRecord>;
  organizeTree(treeId: string, title: string, folder: string): Promise<void>;
  cheatsheetLinks(): Promise<{resourceId: string; chatId: string}[]>;
  prepareLibrary(): Promise<void>;
  complete(prefix: string): Promise<string>;
  writeMarkdown(id: string, revision: ResourceRecord["revision"], text: string): Promise<ResourceRecord["revision"]>;
  recoverMarkdown(id: string, text: string): Promise<ResourceRecord>;
  proposeMarkdown(id: string, revision: ResourceRecord["revision"], quote: string, instruction: string, requestId: string): Promise<import("../../shared/provider-contracts").MarkdownProviderAnswer>;
  cancelProposal(requestId: string): Promise<void>;
  refresh(): Promise<ForestSession>;
  readResource(id: string): Promise<{ resource: ResourceRecord; content: string | Uint8Array }>;
  ask(resourceId: string | null, question: string, chatId?: string, scope?: ResearchScope): Promise<{ chatId: string; attemptId: string }>;
  decide(prompt: string, decision: ResearchDecision): Promise<void>;
  researchSettings(tree: string | null, patch: Partial<ForestSettings>, revoke?: boolean): Promise<void>;
  openWebEvidence(chat: string, attempt: string, source: string): Promise<void>;
  cancel(attemptId: string): Promise<void>;
  loadLayout(): Promise<unknown>;
  saveLayout(layout: object): Promise<void>;
  askTarget?(target: HostOperations["chat.ask"]["input"]["target"], question: string, scope?: ResearchScope): Promise<{ chatId: string; attemptId: string }>;
  saveRegion?(screenshotId: string, png: Uint8Array): Promise<void>;
  saveNote?(anchor: PassageAnchorV1, title: string, body: string): Promise<unknown>;
  retry?(chatId: string, questionId: string, expectedAttemptId: string): Promise<unknown>;
  updateChat?(id:string,label:string,bookmarked:boolean): Promise<unknown>;
  updateNote?(id:string,title:string,body:string): Promise<unknown>;
  saveHighlight?(anchor:PassageAnchorV1): Promise<unknown>;
  planDeletion?(target:DeletionTarget): Promise<DeletionPlan>;
  confirmDeletion?(target:DeletionTarget, plan:DeletionPlan): Promise<unknown>;
}

export function chatTitle(chat: ChatRecordV1) {
  return chat.label || chat.turns[0]?.question.text.slice(0, 56) || "Conversation";
}

export function pending(chat: ChatRecordV1) {
  return chat.turns.some(({ attempt }) => attempt.status === "queued" || attempt.status === "running");
}

interface ConversationOptions {
  previewText?(anchor: PassageAnchorV1): string;
  onPassageContext?(event: MouseEvent, anchor: PassageAnchorV1): void;
  removePassage?(anchor:PassageAnchorV1):void;
  chat?: ChatRecordV1;
  source?: ResourceRecord;
  open(id: string): void;
  openSource?(): void;
  sourceUnavailable?: boolean;
  branch?(anchor: ChatTextAnchorV1): void;
  explain?(anchor:ChatTextAnchorV1, question:string): Promise<void>;
  note?(anchor: PassageAnchorV1, body:string): Promise<void>;
  retry?(questionId: string, attemptId: string): Promise<void>;
  ancestors?: ChatRecordV1[];
  details?(chat:ChatRecordV1): void;
  branches?(): Array<{chat:ChatRecordV1; unread:boolean}>;
  marks?(): Array<ChatTextAnchorV1|WholeAnswerAnchorV1>;
  research?: ResearchControls;
  ask(question: string, scope?: ResearchScope): Promise<void>;
  cancel(id: string): Promise<void>;
}

type Turn = ChatRecordV1["turns"][number];
type Branches = ReturnType<NonNullable<ConversationOptions["branches"]>>;

interface ConversationThreadView {
  chatId: string | undefined;
  turns: Map<string, Turn>;
  branches: Branches;
  options: ConversationOptions;
  inspect(requests: ChatRequestSnapshot[], response?: boolean, fallback?: string): void;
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
  return attempt.status === "failed" ? `Failed (${attempt.code})` : attempt.status;
}

function conversationSnapshot(chat: ChatRecordV1 | undefined, options: ConversationOptions) {
  const branches = options.branches?.() ?? [];
  const marks = options.marks?.() ?? [];
  const signature = JSON.stringify([chat, branches.map(({chat, unread}) => [chat.id, chatTitle(chat), unread, chat.parent]), marks]);
  return { chat, branches, marks, signature };
}

function DomContent({ node }: { node: HTMLElement }) {
  const attach = useCallback((host: HTMLDivElement | null) => { host?.replaceChildren(node); }, [node]);
  return <div ref={attach} />;
}

function AnswerText({ messageId, text }: { messageId: string; text: string }) {
  const preview = useRef<HTMLElement>(null);
  useLayoutEffect(() => { trackMarkdownPreview(preview.current!, text); }, [text]);
  return <article className="md-preview" data-passage-message="" data-message-id={messageId} ref={preview}><MarkdownText sourceOffsets /></article>;
}

function ConversationQuestion({ text }: TextMessagePartProps) {
  const { view, turn } = useConversationTurn();
  if (!turn) return <p className="wb-sent-question">{text}</p>;
  const { question, attempt } = turn;
  const requests = attempt.requests;
  return <>
    <p className="wb-sent-question" data-passage-message="" data-message-id={question.id}>{text}</p>
    {requests?.length ? <DropdownMenu.Root>
      <DropdownMenu.Trigger className="wb-raw-trigger" aria-label="Question options"><MoreHorizontalIcon size={16} /></DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content className="wb-raw-menu" sideOffset={4}>
          <DropdownMenu.Item onSelect={() => setTimeout(() => view.inspect(requests), 0)}>View raw</DropdownMenu.Item>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root> : null}
  </>;
}

function ConversationAnswer({ text }: TextMessagePartProps) {
  const { turn } = useConversationTurn();
  return turn?.attempt.status === "completed"
    ? <AnswerText messageId={turn.attempt.answer.id} text={text} />
    : <p className="wb-reply-status">{text}</p>;
}

function ConversationResponseMenu() {
  const { view, turn } = useConversationTurn();
  const attempt = turn?.attempt;
  const answer = attempt?.status === "completed" ? attempt.answer.text : undefined;
  const requests = attempt?.requests ?? [];
  if (!answer && !requests.some(request => request.response !== undefined)) return null;
  return <ActionBarMorePrimitive.Item className="wb-raw-item"
    onSelect={() => setTimeout(() => view.inspect(requests, true, answer), 0)}>View raw</ActionBarMorePrimitive.Item>;
}

function ConversationReplyDetails() {
  const { view: { chatId, branches, options, report }, turn } = useConversationTurn();
  const attempt = turn?.attempt;
  const research = options.research;
  const answer = attempt?.status === "completed" ? attempt.answer : undefined;
  const pending = attempt?.status === "queued" || attempt?.status === "running";
  const [changing, setChanging] = useState(false);
  const evidence = useMemo(() => {
    const history = attempt?.evidence;
    const attemptId = attempt?.id;
    if (!chatId || !attemptId || !research || !history || !(history.sources?.length || history.searches?.length || history.skipped?.length)) return;
    return evidenceView(history, answer?.text ?? "", source => {
      void research.openSource(source, chatId, attemptId).catch(report);
    });
  }, [attempt?.evidence, attempt?.id, answer?.text, chatId, research, report]);

  async function changeAttempt(action: () => Promise<void>) {
    setChanging(true);
    try { await action(); }
    catch (reason) { report(reason); }
    finally { setChanging(false); }
  }

  if (!turn || !attempt) return null;
  return <>
    {answer ? branches.map(({ chat, unread }) => {
      const parent = chat.parent;
      if (parent?.kind !== "branch" || parent.anchor.messageId !== answer.id) return null;
      return <button key={chat.id} type="button" className="wb-source-link wb-branch-marker"
        title={visiblePassageText(parent.anchor.text)} data-unread={unread ? "" : undefined}
        onClick={() => options.open(chat.id)} onContextMenu={event => options.onPassageContext?.(event.nativeEvent, parent.anchor)}>
        {chatTitle(chat)}
      </button>;
    }) : null}
    {pending ? <button type="button" className="wb-button" disabled={changing}
      onClick={() => void changeAttempt(() => options.cancel(attempt.id))}>Cancel</button> : null}
    {!pending && !answer && options.retry ? <button type="button" className="wb-button" disabled={changing}
      onClick={() => void changeAttempt(() => options.retry!(turn.question.id, attempt.id))}>Retry</button> : null}
    {evidence ? <DomContent node={evidence} /> : null}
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
  const sourceBar = element("header", "wb-panel-bar");
  if (options.source) {
    const source = options.source;
    const link = button(source.relativePath, () => options.openSource ? options.openSource() : options.open(source.resourceId), "wb-source-link");
    link.disabled = !!options.sourceUnavailable;
    sourceBar.append(link);
    if (link.disabled) sourceBar.append(element("span","wb-page-number","Source unavailable"));
    panel.append(sourceBar);
  } else if (options.chat?.parent?.kind === "branch") {
    const parentId = options.chat.parent.anchor.chatId;
    sourceBar.append(button("Parent conversation", () => options.openSource ? options.openSource() : options.open(parentId), "wb-source-link"));
    panel.append(sourceBar);
  }
  const anchor=options.chat?.parent?.anchor;
  if (anchor && "text" in anchor) {
    const excerpt=element("details","wb-ancestors");
    excerpt.append(element("summary",undefined,"Original excerpt"),element("blockquote","wb-chat-excerpt",visiblePassageText(anchor.text)));
    sourceBar.append(excerpt);
  }
  if (options.ancestors?.length) {
    const path = element("details","wb-ancestors");
    path.append(element("summary",undefined,"Ancestor path"));
    for (const entry of options.ancestors) path.append(button(chatTitle(entry), () => options.open(entry.id), "wb-source-link"));
    sourceBar.append(path);
  }
  if (options.chat && options.details) {
    sourceBar.append(button("Chat details", () => options.details!(options.chat!)));
    if (!panel.contains(sourceBar)) panel.prepend(sourceBar);
  }
  const container = element("div", "wb-thread-host");
  panel.append(container);
  const thread = mountAssistantThread(container);
  let snapshot = conversationSnapshot(options.chat, options);
  let sending = false;
  let disposed = false;
  let error: string | undefined;

  function showError(reason: unknown) {
    if (disposed) return;
    error = reason instanceof Error ? reason.message : String(reason);
    render();
  }
  async function send(question: string) {
    if (sending || (snapshot.chat && pending(snapshot.chat))) return false;
    sending = true;
    error = undefined;
    render();
    try { await options.ask(question); }
    catch (reason) {
      if (disposed) return;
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
      isSendDisabled: sending,
      onSend: send,
      children: <ConversationThreadContext.Provider value={{
        chatId: chat?.id, turns, branches, options, inspect: (requests, response = false, fallback) => inspectRaw(panel, requests, response, fallback), report: showError,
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
    const selection = window.getSelection();
    const owner = selection?.anchorNode?.parentElement?.closest<HTMLElement>(passageMessage);
    const anchor = owner && history.contains(owner) && selectedAnchor(owner);
    if (!anchor) {
      clearPassage();
      return;
    }
    lastSelection = anchor;
    for (const group of history.querySelectorAll(messageRoot)) group.toggleAttribute("data-passage",group.contains(owner));
  }
  function selectedAnchor(owner: HTMLElement): ChatTextAnchorV1 | undefined {
    const chat = snapshot.chat;
    const text = quoteOf(owner);
    if (!chat || !text) return;
    for (const { question, attempt } of chat.turns) {
      const answer = attempt.status === "completed" ? attempt.answer : undefined;
      const message = question.id === owner.dataset.messageId ? question : answer?.id === owner.dataset.messageId ? answer : undefined;
      if (message) return { version: 1, kind: "chat-text", chatId: chat.id, messageId: message.id, revision: message.revision, text };
    }
  }
  document.addEventListener("selectionchange", rememberSelection);
  const releaseKeys = passageKeyboard(history, () => {
    rememberSelection();
    if (lastSelection) options.branch?.(lastSelection);
  });
  function clickAway(event: PointerEvent) {
    if (event.button !== 0 || !(event.target instanceof Element)) return;
    const keep = event.target.closest("button")?.closest(messageRoot);
    if (keep?.hasAttribute("data-passage") && history.contains(keep)) return;
    const selection = window.getSelection();
    if (selection?.rangeCount && history.contains(selection.anchorNode)) selection.removeAllRanges();
    clearPassage();
  }
  document.addEventListener("pointerdown", clickAway, true);
  const highlights: Array<{ name:string; range:Range; anchor:PassageAnchorV1 }> = [];
  const hover = passageHover(panel);
  let hoverPoint: { x: number; y: number } | undefined;
  function markedAt(target: EventTarget | null, x: number, y: number) {
    const message = target instanceof Element && target.closest(passageMessage);
    if (!message) return;
    return highlights.find(({range}) => message.contains(range.commonAncestorContainer) &&
      Array.from(range.getClientRects()).some(rect => x >= rect.left && x < rect.right && y >= rect.top && y < rect.bottom))?.anchor;
  }
  function updateHover() {
    if (!hoverPoint) return;
    const { x, y } = hoverPoint;
    const anchor = markedAt(document.elementFromPoint(x, y), x, y);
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
  history.addEventListener("contextmenu", event => {
    const saved = markedAt(event.target, event.clientX, event.clientY);
    const owner = event.target instanceof Element && event.target.closest<HTMLElement>(passageMessage);
    const anchor = owner && selectedAnchor(owner);
    if (owner && anchor && options.note && options.explain) {
      const rect = rangeOf(owner, anchor.text)?.getBoundingClientRect();
      event.preventDefault(); hover.hide();
      passageActions(panel, event.clientX || rect?.left || 0, event.clientY || rect?.bottom || 0, {
        note: body => options.note!(anchor, body),
        explain: question => options.explain!(anchor, question),
        more: saved && options.removePassage ? [{label:"Delete passage",run:()=>options.removePassage!(saved)}] : [],
      });
      return;
    }
    if (saved) options.onPassageContext?.(event, saved);
  });
  function clearHighlights() {
    for (const {name,range} of highlights) CSS.highlights.get(name)?.delete(range);
    highlights.length=0;
  }
  function update(chat?: ChatRecordV1) {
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
    for (const anchor of snapshot.marks) {
      const node = passageNode(anchor.messageId);
      if (!node) continue;
      let range:Range|undefined;
      if(anchor.kind==="whole-answer") {range=document.createRange();range.selectNodeContents(node);}
      else range=rangeOf(node,anchor.text);
      if(!range) continue;
      const name="wb-chatmark-"+(anchor.kind==="chat-text" ? anchor.text.from%3 : 0);
      if(!CSS.highlights.has(name)) CSS.highlights.set(name,new Highlight());
      CSS.highlights.get(name)!.add(range); highlights.push({name,range,anchor});
    }
  }
  refreshHighlights();
  return { element: panel, update, dispose() {
    disposed = true;
    releaseKeys();
    clearHighlights(); hover.dispose();
    document.removeEventListener("selectionchange", rememberSelection);
    document.removeEventListener("pointerdown", clickAway, true);
    thread.dispose();
  }, jump(anchor: ChatTextAnchorV1|WholeAnswerAnchorV1) {
    const answer = passageNode(anchor.messageId);
    if (anchor.kind==="whole-answer" && answer) { answer.scrollIntoView({block:"center"}); return; }
    const range = answer && anchor.kind==="chat-text" && rangeOf(answer, anchor.text);
    if (!range) { showError(new Error("Could not locate the saved parent passage.")); return; }
    const selection = window.getSelection();
    selection?.removeAllRanges(); selection?.addRange(range);
    answer.scrollIntoView({ block: "nearest" });
  } };
}
