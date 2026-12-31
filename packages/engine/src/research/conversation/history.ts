import type { ModelProviderId } from "../../shared/model-catalog";
import { researchNodes } from "../../nodes/research";
import type { ChatRecordV1, ForestManifestV1, ResourceRecord, UUID } from "../../shared/forest-contracts";
import { messageModelFiles } from "../../shared/model-files";
import { allowsLocalEvidence, type ResearchStore } from "../context/local-evidence";

interface ConversationHistoryStore extends Pick<ResearchStore, "readManifest"> {
  readChat(id: string): Promise<ChatRecordV1>;
}

export function conversationParentContext(branch: Pick<ChatRecordV1, "id" | "reference" | "parentHistoryThrough">,
  parent: ChatRecordV1, forest: ForestManifestV1) {
  const source = researchNodes.chat.resolveAnchorContext({ saved: parent.sourceContext, defaults: forest.settings,
    hasAnchor: Boolean(branch.reference?.anchor) });
  return { source, messages: researchNodes.chat.inheritedContext(branch, parent, source.mode) };
}

export async function projectConversationHistory(store: ConversationHistoryStore, chat: ChatRecordV1, questionId: UUID,
  { parent, manifest }: { parent?: ChatRecordV1; manifest?: ForestManifestV1 } = {}) {
  const forest = manifest ?? await store.readManifest();
  const { reference } = chat;
  let context = researchNodes.chat.context(chat, questionId);
  let source: ReturnType<typeof researchNodes.chat.resolveAnchorContext> | undefined;
  let parentDocument: ResourceRecord | undefined;
  const parentProviders = new Set<ModelProviderId | undefined>();
  if (reference?.parent.kind === "chat") {
    const { id } = reference.parent;
    const parentChat = parent?.id === id ? parent : await store.readChat(id);
    const inherited = conversationParentContext(chat, parentChat, forest);
    // Limit provenance to the messages actually included at the fork. A later
    // Turn in the Parent can have a different Provider.
    const included = new Set(inherited.messages.map(message => message.record.id));
    for (const { question, attempt } of parentChat.turns) {
      if (included.has(question.id) || (attempt.status === "completed" && included.has(attempt.answer.id))) {
        parentProviders.add(attempt.requests?.at(-1)?.provider ?? attempt.provider);
      }
    }
    source = inherited.source;
    context = [...inherited.messages, ...context];
  } else if (reference) {
    const { id, kind } = reference.parent;
    const file = forest.resources.find(item => item.resourceId === id && item.kind === kind && !item.deleted);
    const tree = forest.trees.find(tree => tree.id === chat.treeId);
    if (file && allowsLocalEvidence(file, forest.settings, tree)) parentDocument = file;
  }
  const messages = context.map(item => ({ ...item, modelFiles: item.role === "user" ? messageModelFiles(item.record) : [] }));
  return { source, messages, parentDocument, parentProviders: [...parentProviders] };
}

export type ConversationHistory = Awaited<ReturnType<typeof projectConversationHistory>>;
