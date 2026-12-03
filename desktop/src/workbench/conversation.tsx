import { ComposerPrimitive, MessagePrimitive, ThreadPrimitive, type ThreadMessageLike } from "@assistant-ui/react";
import { useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { ChatAttemptV1, ChatMessage, ChatRecordV1, ChatTextAnchorV1, ForestManifestV1, NoteRecordV1, PassageAnchorV1, ResourceRecord, WholeAnswerAnchorV1 } from "../shared/forest-contracts";
import type { HostOperations } from "../shared/host-contracts";
import { visiblePassageText, type ChatRequestSnapshot, type DeletionTarget } from "../shared/forest-contracts";
import { exactRange, selectedQuote } from "./selection";
import { previewRange, renderResearchPreview, selectedPreviewQuote } from "../markdown/preview";
import { passageHover } from "./passage-hover";
import { passageActions, passageKeyboard } from "./passage-actions";
import { button, element } from "./elements";
import type { ForestSettings, ResearchPrompt, ResearchDecision, ResearchScope } from "../shared/forest-contracts";
import { scopeControls, evidenceView, permissionControls, type ResearchControls } from "../evidence/controls";
import { mountAssistantThread } from "./assistant-thread";

function inspectRequests(root: HTMLElement, requests: ChatRequestSnapshot[]) {
  const dialog = element("dialog", "wb-note-dialog wb-request-dialog");
  dialog.setAttribute("aria-label", "Request body");
  const heading = element("h2", "wb-bar-title", "Request body");
  const requestNumber = element("select");
  requestNumber.setAttribute("aria-label", "Request");
  for (let i = 0; i < requests.length; i++) requestNumber.add(new Option("Request " + (i + 1), String(i)));
  requestNumber.selectedIndex = requests.length - 1;
  const provider = element("p"), payload = element("pre");
  function display() {
    const request = requests[requestNumber.selectedIndex];
    provider.textContent = request.provider === "mock" ? "Local mock input" : "DeepSeek · POST /chat/completions";
    payload.textContent = JSON.stringify(request.body, null, 2);
  }
  display();
  requestNumber.addEventListener("change", display);
  dialog.append(heading);
  if (requests.length > 1) dialog.append(requestNumber);
  dialog.append(provider, payload, button("Close", () => dialog.close()));
  root.append(dialog);
  dialog.addEventListener("close", () => dialog.remove(), {once:true});
  dialog.showModal();
}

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
  proposeMarkdown(id: string, revision: ResourceRecord["revision"], quote: string, instruction: string, requestId: string): Promise<import("../shared/provider-contracts").MarkdownProviderAnswer>;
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

function attemptText(attempt: ChatAttemptV1) {
  if (attempt.status === "completed") return attempt.answer.text;
  return attempt.status === "failed" ? `Failed (${attempt.code})` : attempt.status;
}

function conversationSnapshot(chat: ChatRecordV1 | undefined, options: ConversationOptions) {
  const prompts = options.research?.session().prompts?.filter(item => item.chatId === chat?.id) ?? [];
  const branches = options.branches?.() ?? [];
  const marks = options.marks?.() ?? [];
  const signature = JSON.stringify([chat, prompts, branches.map(({chat, unread}) => [chat.id, chatTitle(chat), unread, chat.parent]), marks]);
  return { chat, prompts, branches, marks, signature };
}

function DomContent({ node, className }: { node: HTMLElement; className?: string }) {
  const attach = useCallback((host: HTMLDivElement | null) => { host?.replaceChildren(node); }, [node]);
  return <div className={className} ref={attach} />;
}

function AnswerText({ answer }: { answer: ChatMessage }) {
  const preview = useRef<HTMLElement>(null);
  useLayoutEffect(() => { renderResearchPreview(preview.current!, answer.text); }, [answer.text]);
  return <article className="md-preview" data-message-id={answer.id} ref={preview} />;
}

function ConversationQuestion({ turn: { question, attempt }, inspect }: { turn: Turn; inspect(requests: ChatRequestSnapshot[]): void }) {
  const requests = attempt.requests;
  const sent = requests?.at(-1)?.prompt ?? question.text;
  const keepsQuestion = sent.startsWith(question.text);
  const passage = keepsQuestion && sent.slice(question.text.length).trimStart();
  return <MessagePrimitive.Root className="wb-chat-message wb-chat-question">
    <header className="wb-prompt-header">
      <h3>You</h3>
      {requests?.length ? <button type="button" className="wb-button" onClick={() => inspect(requests)}>Request body</button> : null}
    </header>
    <p data-message-id={keepsQuestion ? question.id : undefined}>{keepsQuestion ? question.text : sent}</p>
    {passage ? <pre className="wb-sent-passage">{passage}</pre> : null}
  </MessagePrimitive.Root>;
}

interface ConversationReplyProps {
  chatId: string;
  turn: Turn;
  options: ConversationOptions;
  branches: Branches;
  permission?: ResearchPrompt;
  report(reason: unknown): void;
}

function ConversationReply({ chatId, turn: { question, attempt }, options, branches, permission, report }: ConversationReplyProps) {
  const research = options.research;
  const answer = attempt.status === "completed" ? attempt.answer : undefined;
  const pending = attempt.status === "queued" || attempt.status === "running";
  const [changing, setChanging] = useState(false);
  const evidence = useMemo(() => {
    const history = attempt.evidence;
    if (!research || !history || !(history.sources?.length || history.searches?.length || history.skipped?.length)) return;
    return evidenceView(history, answer?.text ?? "", source => {
      void research.openSource(source, chatId, attempt.id).catch(report);
    });
  }, [attempt.evidence, attempt.id, answer?.text, chatId, research, report]);
  const approval = useMemo(() => permission && research && permissionControls(permission, research, report), [permission, research, report]);

  async function changeAttempt(action: () => Promise<void>) {
    setChanging(true);
    try { await action(); }
    catch (reason) { report(reason); }
    finally { setChanging(false); }
  }

  return <MessagePrimitive.Root className="wb-chat-message">
    <h3>Assistant</h3>
    {answer ? <AnswerText answer={answer} /> : <p>{attemptText(attempt)}</p>}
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
      onClick={() => void changeAttempt(() => options.retry!(question.id, attempt.id))}>Retry</button> : null}
    {evidence ? <DomContent node={evidence} /> : null}
    {approval ? <DomContent node={approval} /> : null}
  </MessagePrimitive.Root>;
}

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
  const inputId = "question-" + crypto.randomUUID();
  const scope = options.research && scopeControls(options.research, showError);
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
    try { await options.ask(question, scope?.value()); }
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
    const { chat, prompts, branches } = snapshot;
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
      className: "wb-thread",
      messages,
      isRunning: !!chat && pending(chat),
      isSendDisabled: sending,
      onSend: send,
      children: <>
        <ThreadPrimitive.Viewport className="wb-history" role="log" aria-label="Conversation history"
          scrollToBottomOnInitialize={false} scrollToBottomOnRunStart={false}>
          <ThreadPrimitive.Messages>
            {({ message }) => {
              const turn = turns.get(message.id);
              if (!chat || !turn) return null;
              if (message.role === "user") {
                return <ConversationQuestion turn={turn} inspect={requests => inspectRequests(panel, requests)} />;
              }
              return <ConversationReply chatId={chat.id} turn={turn} options={options} branches={branches} report={showError}
                permission={prompts.find(item => item.attemptId === turn.attempt.id)} />;
            }}
          </ThreadPrimitive.Messages>
        </ThreadPrimitive.Viewport>
        <ComposerPrimitive.Root className="wb-composer" aria-label="Conversation message">
          <label className="wb-question-label" htmlFor={inputId}>Question</label>
          <ComposerPrimitive.Input id={inputId} asChild placeholder={chat?.turns.length ? "Ask a follow-up…" : "Ask a question…"}>
            <textarea rows={2} />
          </ComposerPrimitive.Input>
          <ComposerPrimitive.Send className="wb-button" aria-label="Send question" title="Send question (Enter). Shift+Enter adds a new line.">
            Send
          </ComposerPrimitive.Send>
          <p className="wb-action-error" role="alert" hidden={error === undefined}>{error}</p>
          {scope ? <DomContent className="wb-composer-scope" node={scope.element} /> : null}
        </ComposerPrimitive.Root>
      </>,
    });
  }

  render();
  const history = container.querySelector<HTMLElement>(".wb-history")!;
  // The library also sets message IDs on the message wrappers. Passage offsets belong to the text and preview nodes.
  const passageMessage = ".wb-chat-message > [data-message-id]";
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
    for (const group of history.querySelectorAll(".wb-chat-message")) group.toggleAttribute("data-passage",group.contains(owner));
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
    const keep = event.target.closest(".wb-chat-message[data-passage] button");
    if (keep && history.contains(keep)) return;
    const selection = window.getSelection();
    if (selection?.rangeCount && history.contains(selection.anchorNode)) selection.removeAllRanges();
    clearPassage();
  }
  document.addEventListener("pointerdown", clickAway, true);
  const highlights: Array<{ name:string; range:Range; anchor:PassageAnchorV1 }> = [];
  const hover = passageHover(panel);
  function markedAt(event: MouseEvent) {
    const message = event.target instanceof Element && event.target.closest(passageMessage);
    if (!message) return;
    return highlights.find(({range}) => message.contains(range.commonAncestorContainer) &&
      Array.from(range.getClientRects()).some(rect => event.clientX >= rect.left && event.clientX < rect.right &&
        event.clientY >= rect.top && event.clientY < rect.bottom))?.anchor;
  }
  history.addEventListener("pointermove", event => {
    const anchor = markedAt(event);
    const preview = anchor && options.previewText?.(anchor);
    if (preview) hover.show(preview, event.clientX, event.clientY);
    else hover.hide();
  });
  history.addEventListener("pointerleave", () => hover.hide());
  history.addEventListener("contextmenu", event => {
    const saved = markedAt(event);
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
