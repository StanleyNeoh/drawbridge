import type { ChatRecordV1, ChatTextAnchorV1, ForestManifestV1, NoteRecordV1, PassageAnchorV1, ResourceRecord, WholeAnswerAnchorV1 } from "../shared/forest-contracts";
import type { HostOperations } from "../shared/host-contracts";
import { visiblePassageText, type ChatRequestSnapshot, type DeletionTarget } from "../shared/forest-contracts";
import { exactRange, selectedQuote } from "./selection";
import { previewRange, researchPreview, selectedPreviewQuote } from "../markdown/preview";
import { passageHover } from "./passage-hover";
import { passageActions, passageKeyboard } from "./passage-actions";
import { button, element } from "./elements";
import type { ForestSettings, ResearchPrompt, ResearchDecision, ResearchScope } from "../shared/forest-contracts";
import { scopeControls, evidenceView, permissionControls, type ResearchControls } from "../evidence/controls";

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
  const history = element("div", "wb-history");
  let lastSelection: ChatTextAnchorV1 | undefined;
  let latest = options.chat;
  const quoteOf = (node: HTMLElement) => node.classList.contains("md-preview") ? selectedPreviewQuote(node) : selectedQuote(node);
  const rangeOf = (node: HTMLElement, saved: ChatTextAnchorV1["text"]) => node.classList.contains("md-preview")
    ? previewRange(node, saved) : exactRange(node, saved);
  function clearPassage() {
    lastSelection = undefined;
    for (const group of history.querySelectorAll("[data-passage]")) group.removeAttribute("data-passage");
  }
  function rememberSelection() {
    const selection = window.getSelection();
    const owner = selection?.anchorNode?.parentElement?.closest<HTMLElement>("[data-message-id]");
    if (!owner || !history.contains(owner) || !latest || selection?.isCollapsed) {
      clearPassage();
      return;
    }
    const text = quoteOf(owner);
    if (!text) return;
    const message = latest.turns.flatMap(({question,attempt}) => attempt.status==="completed" ? [question,attempt.answer] : [question])
      .find(message => message.id === owner.dataset.messageId);
    if (!message) return;
    lastSelection = { version:1, kind:"chat-text", chatId:latest.id, messageId:message.id, revision:message.revision, text };
    for (const group of history.querySelectorAll(".wb-chat-message")) group.toggleAttribute("data-passage",group.contains(owner));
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
  history.setAttribute("aria-live", "polite");
  const form = element("form", "wb-composer");
  form.setAttribute("aria-label", "Conversation message");
  const input = element("textarea");
  input.rows = 2;
  input.id = "question-" + crypto.randomUUID();
  const label = element("label", "wb-question-label", "Question");
  label.htmlFor = input.id;
  const send = element("button", "wb-button", "Send");
  send.type = "submit";
  send.title = "Send question (Enter). Shift+Enter adds a new line.";
  send.setAttribute("aria-label", "Send question");
  const error = element("p", "wb-action-error");
  error.setAttribute("role", "alert");
  error.hidden = true;
  form.append(label, input, send, error);
  const scope = options.research && scopeControls(options.research, showError);
  if (scope) form.append(scope.element);
  panel.append(history, form);
  let busy = false;
  let active = false;
  function controls() {
    send.disabled = busy || active || !input.value.trim();
  }
  function showError(reason: unknown) {
    error.textContent = reason instanceof Error ? reason.message : String(reason);
    error.hidden = false;
  }
  form.addEventListener("submit", async event => {
    event.preventDefault();
    const question = input.value.trim();
    if (busy || active || !question) return;
    busy = true;
    controls();
    error.hidden = true;
    try {
      await options.ask(question, scope?.value());
      if (input.value.trim() === question) input.value = "";
    } catch (reason) {
      showError(reason);
    } finally {
      busy = false;
      controls();
    }
  });
  input.addEventListener("input", controls);
  input.addEventListener("keydown", event => {
    if (event.key === "Enter" && !event.shiftKey && !event.altKey && !event.isComposing && event.keyCode !== 229) {
      event.preventDefault();
      if (!event.repeat) form.requestSubmit();
    }
  });
  let signature: string | undefined;
  const highlights: Array<{ name:string; range:Range; anchor:PassageAnchorV1 }> = [];
  const hover = passageHover(panel);
  function markedAt(event: MouseEvent) {
    const message = event.target instanceof Element && event.target.closest("[data-message-id]");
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
    const owner = event.target instanceof Element && event.target.closest<HTMLElement>("[data-message-id]");
    if (owner && latest && options.note && options.explain) {
      const text = quoteOf(owner);
      const message = latest.turns.flatMap(turn => turn.attempt.status === "completed" ? [turn.question, turn.attempt.answer] : [turn.question])
        .find(message => message.id === owner.dataset.messageId);
      if (text && message) {
        const anchor: ChatTextAnchorV1 = {version:1, kind:"chat-text", chatId:latest.id, messageId:message.id, revision:message.revision, text};
        const range = rangeOf(owner,text);
        const rect = range?.getBoundingClientRect();
        event.preventDefault(); hover.hide();
        passageActions(panel, event.clientX || rect?.left || 0, event.clientY || rect?.bottom || 0, {
          note: body => options.note!(anchor, body),
          explain: question => options.explain!(anchor, question),
          more: saved && options.removePassage ? [{label:"Delete passage",run:()=>options.removePassage!(saved)}] : [],
        });
        return;
      }
    }
    if (saved) options.onPassageContext?.(event, saved);
  });
  function clearHighlights() {
    for (const {name,range} of highlights) CSS.highlights.get(name)?.delete(range);
    highlights.length=0;
  }
  function update(chat?: ChatRecordV1) {
    latest = chat;
    input.placeholder = chat?.turns.length ? "Ask a follow-up…" : "Ask a question…";
    const prompts = options.research?.session().prompts?.filter(item => item.chatId === chat?.id) ?? [];
    const children = options.branches?.() ?? [];
    const marks=options.marks?.() ?? [];
    const next = JSON.stringify([chat ?? null, prompts, children.map(c=>[c.chat.id,chatTitle(c.chat),c.unread]),marks]);
    if (next === signature) return;
    signature = next;
    hover.hide();
    clearPassage();
    clearHighlights();
    history.replaceChildren();
    active = chat ? pending(chat) : false;
    controls();
    for (const { question, attempt } of chat?.turns ?? []) {
      const group = element("article", "wb-chat-content wb-turn");
      const prompt = element("div", "wb-chat-message wb-chat-question");
      const questionText = element("p", undefined, question.text);
      questionText.dataset.messageId = question.id;
      const promptHeader = element("header", "wb-prompt-header");
      promptHeader.append(element("h3", undefined, "You"));
      const requests = attempt.requests;
      const sent = requests?.at(-1)?.prompt;
      if (requests?.length) promptHeader.append(button("Request body", () => inspectRequests(panel, requests)));
      prompt.append(promptHeader, questionText);
      if (sent !== undefined && sent !== question.text) {
        if (sent.startsWith(question.text)) prompt.append(element("pre", "wb-sent-passage", sent.slice(question.text.length).trimStart()));
        else { questionText.textContent = sent; delete questionText.dataset.messageId; }
      }
      const reply = element("div", "wb-chat-message");
      reply.append(element("h3", undefined, "Assistant"));
      if (attempt.status === "completed") {
        const answer = researchPreview(attempt.answer.text);
        answer.dataset.messageId = attempt.answer.id;
        reply.append(answer);
        const whole = { version: 1 as const, kind: "whole-answer" as const, chatId: chat!.id, messageId: attempt.answer.id, revision: attempt.answer.revision };
        for (const child of children) {
          if (child.chat.parent?.kind !== "branch" || child.chat.parent.anchor.messageId !== whole.messageId) continue;
          const marker = button(chatTitle(child.chat),() => options.open(child.chat.id),"wb-source-link wb-branch-marker");
          marker.title = visiblePassageText(child.chat.parent.anchor.text);
          const childAnchor = child.chat.parent.anchor;
          marker.addEventListener("contextmenu", event => options.onPassageContext?.(event, childAnchor));
          marker.toggleAttribute("data-unread",child.unread);
          reply.append(marker);
        }
      } else {
        reply.append(element("p", undefined, attempt.status === "failed" ? "Failed (" + attempt.code + ")" : attempt.status));
        if (attempt.status === "queued" || attempt.status === "running") {
          const cancel = button("Cancel", async () => {
            cancel.disabled = true;
            try { await options.cancel(attempt.id); }
            catch (reason) { cancel.disabled = false; showError(reason); }
          });
          reply.append(cancel);
        } else if (options.retry) {
          const retry = button("Retry", async () => {
            retry.disabled = true;
            try { await options.retry!(question.id, attempt.id); }
            catch (reason) { retry.disabled = false; showError(reason); }
          });
          reply.append(retry);
        }
      }
      if (attempt.evidence && options.research && (attempt.evidence.sources?.length || attempt.evidence.searches?.length || attempt.evidence.skipped?.length)) {
        reply.append(evidenceView(attempt.evidence, attempt.status === "completed" ? attempt.answer.text : "", source => {
          void options.research!.openSource(source, chat!.id, attempt.id).catch(showError);
        }));
      }
      const permission = prompts.find(item => item.attemptId === attempt.id);
      if (permission && options.research) reply.append(permissionControls(permission, options.research, showError));
      group.append(prompt, reply);
      history.append(group);
    }
    for (const anchor of marks) {
      const node = Array.from(history.querySelectorAll<HTMLElement>("[data-message-id]")).find(node=>node.dataset.messageId===anchor.messageId);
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
  update(options.chat);
  return { element: panel, update, dispose() {
    releaseKeys();
    clearHighlights(); hover.dispose();
    document.removeEventListener("selectionchange", rememberSelection);
    document.removeEventListener("pointerdown", clickAway, true);
  }, jump(anchor: ChatTextAnchorV1|WholeAnswerAnchorV1) {
    const answer = Array.from(history.querySelectorAll<HTMLElement>("[data-message-id]")).find(node => node.dataset.messageId === anchor.messageId);
    if (anchor.kind==="whole-answer" && answer) { answer.scrollIntoView({block:"center"}); return; }
    const range = answer && anchor.kind==="chat-text" && rangeOf(answer, anchor.text);
    if (!range) { showError(new Error("Could not locate the saved parent passage.")); return; }
    const selection = window.getSelection();
    selection?.removeAllRanges(); selection?.addRange(range);
    answer.scrollIntoView({ block: "nearest" });
  } };
}
