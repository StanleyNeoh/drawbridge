import type { ChatRecordV1, ChatTextAnchorV1, ForestManifestV1, NoteRecordV1, PassageAnchorV1, ResourceRecord, WholeAnswerAnchorV1 } from "../shared/forest-contracts";
import type { HostOperations } from "../shared/host-contracts";
import { exactRange, selectedQuote } from "./selection";
import { researchPreview } from "../markdown/preview";
import { button, element } from "./elements";
import type { ForestSettings, ResearchPrompt, ResearchDecision, ResearchScope } from "../shared/forest-contracts";
import { scopeControls, evidenceView, permissionControls, type ResearchControls } from "../evidence/controls";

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
  planDeletion?(anchor:PassageAnchorV1): Promise<DeletionPlan>;
  confirmDeletion?(anchor:PassageAnchorV1, plan:DeletionPlan): Promise<unknown>;
}

export function chatTitle(chat: ChatRecordV1) {
  return chat.label || chat.turns[0]?.question.text.slice(0, 56) || "Conversation";
}

export function pending(chat: ChatRecordV1) {
  return chat.turns.some(({ attempt }) => attempt.status === "queued" || attempt.status === "running");
}

interface ConversationOptions {
  chat?: ChatRecordV1;
  source?: ResourceRecord;
  open(id: string): void;
  openSource?(): void;
  sourceUnavailable?: boolean;
  branch?(anchor: ChatTextAnchorV1): void;
  explain?(anchor:ChatTextAnchorV1): Promise<void>;
  note?(anchor: PassageAnchorV1): void;
  highlight?(anchor:PassageAnchorV1): Promise<void>;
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
    excerpt.append(element("summary",undefined,"Original excerpt"),element("blockquote","wb-chat-excerpt",anchor.text.quote));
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
  function rememberSelection() {
    const selection = window.getSelection();
    const owner = selection?.anchorNode?.parentElement?.closest<HTMLElement>("[data-message-id]");
    if (!owner || !history.contains(owner) || !latest) return;
    const text = selectedQuote(owner);
    if (!text) return;
    const message = latest.turns.flatMap(({question,attempt}) => attempt.status==="completed" ? [question,attempt.answer] : [question])
      .find(message => message.id === owner.dataset.messageId);
    if (!message) return;
    lastSelection = { version:1, kind:"chat-text", chatId:latest.id, messageId:message.id, revision:message.revision, text };
    for (const group of history.querySelectorAll(".wb-chat-message")) group.toggleAttribute("data-passage",group.contains(owner));
  }
  document.addEventListener("selectionchange", rememberSelection);
  history.setAttribute("aria-live", "polite");
  const form = element("form", "wb-composer");
  const input = element("textarea");
  input.rows = 2;
  input.placeholder = "Ask a question";
  input.setAttribute("aria-label", "Question");
  const send = element("button", "wb-button", "Send");
  send.type = "submit";
  send.title = "Send question (Ctrl+Enter)";
  send.setAttribute("aria-label", "Send question");
  const error = element("p", "wb-action-error");
  error.setAttribute("role", "alert");
  error.hidden = true;
  form.append(input, send, error);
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
      input.value = "";
    } catch (reason) {
      showError(reason);
    } finally {
      busy = false;
      controls();
    }
  });
  input.addEventListener("input", controls);
  input.addEventListener("keydown", event => {
    if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      form.requestSubmit();
    }
  });
  let signature: string | undefined;
  const highlights: Array<{ name:string; range:Range }> = [];
  function clearHighlights() {
    for (const {name,range} of highlights) CSS.highlights.get(name)?.delete(range);
    highlights.length=0;
  }
  function update(chat?: ChatRecordV1) {
    latest = chat;
    const prompts = options.research?.session().prompts?.filter(item => item.chatId === chat?.id) ?? [];
    const children = options.branches?.() ?? [];
    const marks=options.marks?.() ?? [];
    const next = JSON.stringify([chat ?? null, prompts, children.map(c=>[c.chat.id,chatTitle(c.chat),c.unread]),marks]);
    if (next === signature) return;
    signature = next;
    clearHighlights();
    history.replaceChildren();
    active = chat ? pending(chat) : false;
    controls();
    for (const { question, attempt } of chat?.turns ?? []) {
      const group = element("article", "wb-chat-content wb-turn");
      const prompt = element("div", "wb-chat-message wb-chat-question");
      const questionText = element("p", undefined, question.text);
      questionText.dataset.messageId = question.id;
      prompt.append(element("h3", undefined, "You"), questionText);
      function questionPassage() {
        const text = selectedQuote(questionText);
        if (!text && lastSelection?.messageId===question.id) return lastSelection;
        if (!text || !chat) return;
        return { version:1 as const, kind:"chat-text" as const, chatId:chat.id, messageId:question.id, revision:question.revision,text };
      }
      if (options.branch || options.note) {
        const actions=element("span","wb-question-actions");
        const branch=button("Branch from question",()=>{
          const anchor=questionPassage(); if(anchor) options.branch?.(anchor);
          else showError(new Error("Select text in the question first."));
        });
        const note=button("Note on question",()=>{
          const anchor=questionPassage(); if(anchor) options.note?.(anchor);
          else showError(new Error("Select text in the question first."));
        });
        for(const action of [branch,note]) action.addEventListener("pointerdown",e=>e.preventDefault());
        if(options.branch) actions.append(branch);
        if(options.note) actions.append(note);
        prompt.append(actions);
      }
      const reply = element("div", "wb-chat-message");
      reply.append(element("h3", undefined, "Assistant"));
      if (attempt.status === "completed") {
        const answer = element("p", undefined, attempt.answer.text);
        answer.dataset.messageId = attempt.answer.id;
        reply.append(answer);
        if (/\$[^$]+\$|\*\*[^*]+\*\*|^#{1,6}\s/m.test(attempt.answer.text)) {
          const formatted = document.createElement("details");
          const summary = element("summary", undefined, "Formatted answer");
          formatted.append(summary, researchPreview(attempt.answer.text));
          reply.append(formatted);
        }
        const whole = { version: 1 as const, kind: "whole-answer" as const, chatId: chat!.id, messageId: attempt.answer.id, revision: attempt.answer.revision };
        function passage() {
          const text = selectedQuote(answer);
          return text ? { ...whole, kind: "chat-text" as const, text } :
            lastSelection?.messageId === whole.messageId ? lastSelection : undefined;
        }
        if (options.branch) {
          let pointerAnchor: ChatTextAnchorV1 | undefined;
          const branch = button("Branch from passage", () => {
            const anchor = pointerAnchor ?? passage();
            pointerAnchor = undefined;
            if (anchor) options.branch!(anchor);
            else showError(new Error("Select a passage in this answer first."));
          });
          branch.addEventListener("pointerdown", event => { pointerAnchor = passage(); event.preventDefault(); });
          branch.classList.add("wb-passage-action");
          reply.append(branch);
        }
        if (options.explain) {
          const explain = button("Explain this", async () => {
            const anchor = passage();
            if (!anchor) { showError(new Error("Select a passage in this answer first.")); return; }
            explain.disabled=true;
            try { await options.explain!(anchor); }
            catch (reason) { showError(reason); }
            finally { explain.disabled=false; }
          });
          explain.addEventListener("pointerdown", event=>event.preventDefault()); reply.append(explain);
          explain.classList.add("wb-passage-action");
        }
        if (options.note) {
          const note = button("Add note", () => options.note!(passage() ?? whole));
          note.addEventListener("pointerdown", event => event.preventDefault());
          reply.append(note);
        }
        if (options.highlight) {
          const highlight = button("Highlight answer passage", async () => {
            const anchor=passage();
            if (!anchor) {showError(new Error("Select a passage in this answer first.")); return;}
            try {await options.highlight!(anchor);} catch(reason) {showError(reason);}
          });
          highlight.addEventListener("pointerdown",event=>event.preventDefault());
          highlight.classList.add("wb-passage-action");
          reply.append(highlight);
        }
        for (const child of children) {
          if (child.chat.parent?.kind !== "branch" || child.chat.parent.anchor.messageId !== whole.messageId) continue;
          const marker = button(chatTitle(child.chat),() => options.open(child.chat.id),"wb-source-link wb-branch-marker");
          marker.title = child.chat.parent.anchor.text.quote;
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
      else range=exactRange(node,anchor.text);
      if(!range) continue;
      const name="wb-chatmark-"+(anchor.kind==="chat-text" ? anchor.text.from%3 : 0);
      if(!CSS.highlights.has(name)) CSS.highlights.set(name,new Highlight());
      CSS.highlights.get(name)!.add(range); highlights.push({name,range});
    }
  }
  update(options.chat);
  return { element: panel, update, dispose() { clearHighlights();document.removeEventListener("selectionchange",rememberSelection); }, jump(anchor: ChatTextAnchorV1|WholeAnswerAnchorV1) {
    const answer = Array.from(history.querySelectorAll<HTMLElement>("[data-message-id]")).find(node => node.dataset.messageId === anchor.messageId);
    if (anchor.kind==="whole-answer" && answer) { answer.scrollIntoView({block:"center"}); return; }
    const range = answer && anchor.kind==="chat-text" && exactRange(answer, anchor.text);
    if (!range) { showError(new Error("Could not locate the saved parent passage.")); return; }
    const selection = window.getSelection();
    selection?.removeAllRanges(); selection?.addRange(range);
    answer.scrollIntoView({ block: "nearest" });
  } };
}
