import { researchNodes } from "../../nodes/research";
import type { ChatRecordV1, ForestSettings } from "../../shared/forest-contracts";
import { suggestionContext, type WritingContext } from "../../shared/markdown-suggestions";
import { messageModelFiles } from "../../shared/model-files";
import { allowsLocalEvidence, emptyResearch, retrieve, type ResearchStore } from "../context/local-evidence";
import { textFocus } from "../context/ranges";
import { conversationParentContext } from "../conversation/history";

interface WritingStore extends ResearchStore {
  readChat(id: string): Promise<ChatRecordV1>;
  readSettings(): Promise<ForestSettings>;
}

export async function prepareWritingContext(store: WritingStore, markdownId: string | undefined, prefix: string,
  suffix: string | undefined, signal: AbortSignal): Promise<WritingContext> {
  const { markdownSuggestion } = await store.readSettings();
  const context = suggestionContext(prefix, suffix, markdownSuggestion);
  if (!markdownSuggestion?.includeParent || !markdownId) return context;

  const forest = await store.readManifest();
  const document = forest.resources.find(file => file.resourceId === markdownId && file.kind === "markdown" && !file.deleted);
  if (!document?.anchor || !document.parent) return context;
  const { parent, anchor } = document;
  if (parent.kind === "chat") {
    const chat = await store.readChat(parent.id);
    const inherited = conversationParentContext({ id: document.resourceId, reference: { parent, anchor } }, chat, forest);
    context.parent = {
      instructions: researchNodes.chat.anchorContextInstructions(inherited.source),
      messages: inherited.messages.map(({ role, record, selection }) => ({
        role, text: record.text, ...(selection && { focus: textFocus(selection) }),
        ...(role === "user" && { modelFiles: messageModelFiles(record) }),
      })),
      evidence: [],
    };
    return context;
  }

  const file = forest.resources.find(item => item.resourceId === parent.id && item.kind === parent.kind && !item.deleted);
  const tree = forest.trees.find(item => item.root.kind !== "chat" && item.root.resourceId === parent.id);
  if (!file || !("source" in anchor) || anchor.source.resourceId !== parent.id ||
      !allowsLocalEvidence(file, forest.settings, tree)) return context;
  const node = researchNodes[file.kind];
  const source = node.resolveAnchorContext({ saved: file.sourceContext, defaults: forest.settings, hasAnchor: true });
  const research = emptyResearch();
  await retrieve(store, research, file, anchor, "resource", "", signal, undefined, undefined, source);
  if (research.payload.length) {
    context.parent = { instructions: node.anchorContextInstructions(source), messages: [], evidence: research.payload };
  }
  return context;
}
