import { conversationWebPolicy } from "../../../shared/forest-contracts";
import { locateMarkdownCitation } from "../../../shared/markdown-anchors";
import type { SentQuestion } from "../../chat/sent-question";
import type { ChatSummary } from "../../../shared/chat-summary";
import type { AnchorJumpOptions } from "../anchor-navigation";
import type { ChatDraft, ChatParentV1, ChatTextAnchorV1, DeletionTarget, ForestReference, PassageAnchorV1, WholeAnswerAnchorV1 } from "../../../shared/forest-contracts";
import type { ForestSession, ForestWorkbenchApi } from "../../../shared/host-contracts";
import { createConversation } from "../../chat/conversation";
import type { ModelCallSelection } from "../../chat/model-call-selection";
import { anchoredFileEntries } from "../annotations";
import type { mountForestRefresh } from "../forest-refresh";
import type { ForestPanel } from "../forest-panels";
import type { PassageQuestion } from "../passage-actions";

type ConversationHost = Pick<ForestWorkbenchApi, "readChat" | "readResource" | "sendQuestion" | "updateChat" |
  "setConversationSourceContext" | "reviewMarkdownEdit" | "retry" | "openWebEvidence" | "cancel">;

interface ConversationPanelOptions {
  session(): ForestSession;
  summary(id: string): ChatSummary | undefined;
  draft?: ChatDraft;
  initialQuestion?: string;
  recoverQuestion(question: string, background?: boolean): void;
  sourceId(): string | undefined;
  sourcePage(id: string): number | undefined;
  title: string;
  openedAt: number;
  unread(id: string): boolean;
  open(id: string): void;
  openParent(owner: HTMLElement, reference: ForestReference): void;
  jump(anchor: PassageAnchorV1, options?: AnchorJumpOptions): Promise<boolean>;
  openAnchors(anchors: readonly PassageAnchorV1[], owner: HTMLElement): boolean;
  openModelCalls(selection: ModelCallSelection, source: HTMLElement): void;
  openDraft(parent: ChatDraft): void;
  explain(owner: HTMLElement, parent: ChatParentV1, question: PassageQuestion): Promise<SentQuestion | false>;
  validateMarkdownAnchor(anchor?: PassageAnchorV1): Promise<void>;
  finishDraft(chatId: string, openedAt: number): void;
  saveMarkdownParent(): Promise<void>;
  transcriptChanged(): void;
  addMarkdown(owner: HTMLElement, anchor: PassageAnchorV1): Promise<void>;
  removePassage(anchor: PassageAnchorV1): void;
  canUseParentAnchor(): boolean;
  useParentAnchor(anchor: PassageAnchorV1): void;
  deletionContext(event: MouseEvent, target: DeletionTarget): void;
  removeConversation(id: string, owner: HTMLElement): void;
  previewText(anchor: PassageAnchorV1): string;
}

export function createConversationPanel(id: string, host: ConversationHost,
  refresh: Pick<ReturnType<typeof mountForestRefresh>, "mountConversation" | "readTranscript" | "readSentConversation" | "refresh" | "transcript">,
  options: ConversationPanelOptions) {
  const conversation = options.summary(id);
  const draft = options.draft;
  const parent = options.sourceId();
  const lifetime = new AbortController();
  const { signal } = lifetime;

  function related() {
    const session = options.session();
    const reference = options.summary(id)?.reference;
    const parent = options.sourceId();
    const file = session.forest.resources.find(entry => entry.resourceId === parent);
    const source = file ?? session.images?.find(entry => entry.id === parent);
    const ancestors: ChatSummary[] = [];
    const parentChatId = draft?.kind === "unanchored-branch" ? draft.chatId
      : draft?.kind === "branch" ? draft.anchor.chatId
      : reference?.parent.kind === "chat" ? reference.parent.id : undefined;
    let ancestor = parentChatId ? options.summary(parentChatId) : undefined;
    while (ancestor && !ancestors.includes(ancestor)) {
      ancestors.unshift(ancestor);
      const next = ancestor.reference?.parent;
      ancestor = next?.kind === "chat" ? options.summary(next.id) : undefined;
    }
    return {
      anchor: (draft && "anchor" in draft ? draft.anchor : undefined) ?? reference?.anchor,
      hasParent: !!reference,
      source: parent && source ? { id: parent, label: source.relativePath } : undefined,
      unavailable: !!file && !session.availableResourceIds.includes(file.resourceId),
      ancestors,
    };
  }

  const view = createConversation({
    signal,
    summary: conversation, related, open: options.open,
    openSource(anchor) {
      const reference = options.summary(id)?.reference;
      if (reference) options.openParent(view.element, reference);
      else if (anchor) void options.jump(anchor);
    },
    openedAt: options.openedAt, draftTitle: options.title,
    sessionId: options.session().sessionId,
    initialQuestion: options.initialQuestion,
    recoverQuestion: options.recoverQuestion,
    openModelCalls: options.openModelCalls,
    branch: anchor => options.openDraft({ kind: "branch", anchor }),
    explain: (anchor, question) => options.explain(view.element, { kind: "branch", anchor }, question),
    addMarkdown: options.addMarkdown,
    removePassage: options.removePassage,
    canUseParentAnchor: options.canUseParentAnchor,
    useParentAnchor: options.useParentAnchor,
    onDeletionContext: options.deletionContext,
    removeConversation: options.removeConversation,
    previewText: options.previewText,
    openAnchors: options.openAnchors,
    branches: () => options.session().chats.filter(chat => chat.reference?.parent.kind === "chat" && chat.reference.parent.id === id)
      .map(chat => ({ chat, unread: options.unread(chat.id) })),
    marks() {
      const session = options.session();
      return [
        ...session.chats.map(chat => chat.reference?.anchor),
        ...(session.notes ?? []).map(note => note.anchor),
        ...anchoredFileEntries(session).map(file => file.anchor),
        ...(session.anchors ?? []).map(mark => mark.anchor),
      ].filter((anchor): anchor is ChatTextAnchorV1 | WholeAnswerAnchorV1 =>
        (anchor?.kind === "chat-text" || anchor?.kind === "whole-answer") && anchor.chatId === id);
    },
    updateDetails: host.updateChat ? async (label, bookmarked) => {
      await host.updateChat!(id, label, bookmarked);
      await refresh.refresh();
    } : undefined,
    async updateSourceContext(mode) {
      await host.setConversationSourceContext(id, mode);
      await refresh.refresh();
    },
    async reviewMarkdownEdit(attemptId, decision) {
      if (decision === "accept") await options.saveMarkdownParent();
      if (signal.aborted) return;
      await host.reviewMarkdownEdit(id, attemptId, decision);
      await refresh.refresh();
      if (!signal.aborted) await refresh.readTranscript(id, true);
    },
    retry: conversation && host.retry ? async (questionId, attemptId) => {
      const result = await host.retry!(id, questionId, attemptId);
      if (result.kind === "started") await refresh.refresh();
      return result;
    } : undefined,
    research: {
      openImage: (url, chatId, attemptId) => host.openWebEvidence(chatId, attemptId, url, "image-result"),
      async openSource(source, chatId, attemptId) {
        if (source.kind === "web") return host.openWebEvidence(chatId, attemptId, source.id);
        if (source.kind === "unavailable") throw new Error("Exact location unavailable");
        let targetAnchor = source.anchor;
        if (source.kind === "chat") {
          const record = await host.readChat(source.anchor.chatId).catch(() => undefined);
          if (signal.aborted) return;
          const target = record?.turns.flatMap(({ question, attempt }) => attempt.status === "completed" ? [question, attempt.answer] : [question])
            .find(message => message.id === source.anchor.messageId && message.revision === source.anchor.revision);
          if (!target || target.text.slice(source.anchor.text.from, source.anchor.text.to) !== source.anchor.text.quote)
            throw new Error("Exact location unavailable");
        } else if (source.anchor.kind !== "image-region") {
          const id = source.anchor.source.resourceId;
          const session = options.session();
          if (!session.forest.resources.some(file => file.resourceId === id) || !session.availableResourceIds.includes(id))
            throw new Error("Exact location unavailable");
          const current = await host.readResource(id);
          if (signal.aborted) return;
          if (current.resource.revision !== source.anchor.revision) {
            const anchor = source.anchor;
            if (anchor.kind !== "markdown-text" || typeof current.content !== "string") throw new Error("Exact location unavailable");
            const range = locateMarkdownCitation(current.content, anchor.text.quote);
            if (!range) throw new Error("Exact location unavailable");
            targetAnchor = { ...anchor, revision: current.resource.revision, text: { ...anchor.text, ...range } };
          }
        }
        if (!await options.jump(targetAnchor, { pulse: true })) throw new Error("Exact location unavailable");
      },
    },
    webPolicy() {
      const { forest } = options.session();
      const branch = draft?.kind === "branch" ? draft.anchor.chatId : draft?.kind === "unanchored-branch" ? draft.chatId : undefined;
      const treeId = conversation?.treeId ?? (branch && options.summary(branch)?.treeId);
      const tree = forest.trees.find(tree => treeId ? tree.id === treeId : tree.root.kind !== "chat" && tree.root.resourceId === parent);
      return conversationWebPolicy(forest.settings, tree);
    },
    async ask(question, attachments, requestWebSearch) {
      await options.saveMarkdownParent();
      if (signal.aborted) return false;
      const page = parent ? options.sourcePage(parent) : undefined;
      const sourcePage = page && !conversation && !draft ? page - 1 : undefined;
      const location = requestWebSearch || sourcePage !== undefined
        ? { maximumSourceContext: "resource" as const, requestWebSearch, resourceIds: [], sourcePage }
        : undefined;
      await options.validateMarkdownAnchor(draft?.kind === "source" ? draft.anchor : undefined);
      if (signal.aborted) return false;
      const target = draft ?? (conversation ? { kind: "continue" as const, chatId: conversation.id }
        : parent ? { kind: "document" as const, resourceId: parent } : { kind: "standalone" as const });
      const receipt = await host.sendQuestion({ target, question, scope: location, attachments });
      return { ...receipt, async open() {
        await refresh.readSentConversation(receipt.chatId);
        if (!signal.aborted && !conversation) options.finishDraft(receipt.chatId, options.openedAt);
      } };
    },
    async cancel(attemptId) { await host.cancel(attemptId); await refresh.refresh(); },
  });
  const detach = conversation ? refresh.mountConversation(id, {
    update(record) { options.transcriptChanged(); view.loaded(record); },
    failed: view.failed,
  }) : undefined;
  return {
    kind: "conversation" as const, element: view.element, jump: view.jump, questionDraft: view.questionDraft,
    refreshDocument: view.refreshDocument,
    update() {
      const summary = options.summary(id);
      if (summary) view.updateSummary(summary);
      view.update(refresh.transcript(id));
    },
    dispose() { lifetime.abort(); detach?.(); view.dispose(); },
  } satisfies ForestPanel & { kind: "conversation"; update(): void; jump: typeof view.jump; questionDraft: typeof view.questionDraft };
}
