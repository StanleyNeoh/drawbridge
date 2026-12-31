import { conversationWebPolicy, type ChatRecordV1, type UUID } from "../../shared/forest-contracts";
import { providerToolDefinitions, type ChatProviderRequest, type ProviderMessage } from "../../shared/provider-contracts";
import type { ConversationToolRegistry } from "../tools";
import type { ConversationToolSource } from "../tools/conversation-tool";
import type { RequestedPdfPages } from "../../shared/tool-contracts/request-anchor-context";
import type { MessageEvidence } from "../context/citations";
import { allowsLocalEvidence, emptyResearch, retrieve, type ResearchStore } from "../context/local-evidence";
import { textFocus } from "../context/ranges";
import { researchNodes } from "../../nodes/research";
import { projectConversationHistory, type ConversationHistory } from "./history";

interface RequestStore extends ResearchStore {
  readChat(id: string): Promise<ChatRecordV1>;
}

export type ConversationRequestInput = {
  readonly chat: ChatRecordV1;
  readonly history?: ConversationHistory;
  readonly requestWebSearch?: boolean;
};

export async function prepareConversationRequest(store: RequestStore, { chat, history: admittedHistory, requestWebSearch }: ConversationRequestInput,
  questionId: UUID, signal: AbortSignal, { tools, canRecognizeImage, requestedPages }: {
    tools: ConversationToolRegistry; canRecognizeImage: boolean; requestedPages?: RequestedPdfPages;
  }) {
  const turn = chat.turns.find(item => item.question.id === questionId)!;
  const research = emptyResearch();
  const manifest = await store.readManifest();
  const tree = manifest.trees.find(tree => tree.id === chat.treeId);
  const { reference } = chat;
  const kind = reference?.parent.kind ?? "chat";
  const anchor = reference?.anchor;
  if (admittedHistory && reference?.parent.kind === "chat") {
    researchNodes.chat.validateParentContext(chat, await store.readChat(reference.parent.id));
  }
  const history = admittedHistory ?? await projectConversationHistory(store, chat, questionId, { manifest });
  const { parentDocument } = history;
  const file = parentDocument && manifest.resources.find(item => item.resourceId === parentDocument.resourceId &&
    item.kind === parentDocument.kind && !item.deleted);
  const source = history.source ?? researchNodes[kind].resolveAnchorContext({
    saved: file?.sourceContext,
    defaults: manifest.settings,
    hasAnchor: Boolean(anchor),
    requestedPages,
  });
  let documentEvidence: Awaited<ReturnType<typeof retrieve>>;
  if (parentDocument) {
    try {
      if (!file) throw new Error("Source is unavailable");
      if (allowsLocalEvidence(file, manifest.settings, tree)) {
        const selection = anchor && "source" in anchor ? anchor : undefined;
        const sourcePage = turn.sourcePage ?? chat.turns[0]?.sourcePage ?? chat.turns[0]?.scope?.sourcePage;
        documentEvidence = await retrieve(store, research, file, selection, "resource", turn.question.text, signal, undefined,
          sourcePage, source);
      }
    } catch {
      signal.throwIfAborted();
      research.history.skipped.push(parentDocument.relativePath + " (unavailable)");
    }
  }
  const refs = new Map<string, MessageEvidence>();
  const messages: ProviderMessage[] = history.messages.map(({ modelFiles, ...item }, i) => {
    const { role, record, selection } = item;
    const messageRef = i < history.messages.length - 1 ? "msg-" + (i + 1) : undefined;
    if (messageRef) refs.set(messageRef, item);
    return { role, text: record.text, ...(selection && { focus: textFocus(selection) }),
      ...(modelFiles.length && { modelFiles }),
      ...(messageRef && { messageRef }),
    };
  });
  const toolSource: ConversationToolSource = { reference, ...documentEvidence, canRecognizeImage };
  const toolDefinitions = tools.available(kind, manifest.settings.toolPreferences, toolSource);
  const parentMarkdown = file && documentEvidence?.parentMarkdown
    ? { relativePath: file.relativePath, sourceId: research.payload[0]?.id }
    : undefined;
  const request: ChatProviderRequest & { research: NonNullable<ChatProviderRequest["research"]> } = {
    messages, evidence: research.payload,
    research: { kind, source, ...(parentMarkdown && { parentMarkdown }), tools: toolDefinitions.map(tool => tool.name) },
    [providerToolDefinitions]: toolDefinitions,
  };
  const policy = conversationWebPolicy(manifest.settings, tree);
  const allowWeb = policy === "automatic" || (policy === "ask" && requestWebSearch === true);
  return { request, messageEvidence: refs, research, toolSource, history, allowWeb };
}
