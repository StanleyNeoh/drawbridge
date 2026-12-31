import { v4 as uuid } from "uuid";
import type { Anchor, Conversation, Document, Forest } from "./forest.ts";

export interface ConversationProvider {
  readonly id: Conversation["turns"][number]["provider"];
  answer(question: string, parent: Document, anchor?: Anchor): string;
}

/** The preview is deliberately local. Never send a document or a question
 * over the network when demonstrating the Conversation workflow. */
export const localMock: ConversationProvider = {
  id: "mock",
  answer(question, parent, anchor) {
    if (anchor) {
      return `Your question is linked to page ${anchor.page} of ${parent.name}. Try comparing “${anchor.quote.slice(0, 180)}” with the surrounding paragraph. What evidence would help answer your question?`;
    }
    if (parent.kind === "markdown") {
      const lines = new TextDecoder().decode(parent.bytes).split("\n").filter(line => line.trim());
      const terms = question.toLowerCase().split(/\s+/).filter(term => term.length > 3);
      const match = lines.find(line => terms.some(term => line.toLowerCase().includes(term)));
      if (match) return `A line in ${parent.name} shares words with your question.\n\n“${match.slice(0, 300)}”`;
    }
    return `Your question is saved with ${parent.name}. This offline demonstration keeps your research on this device. A useful next step is to write down one observation that would help answer it.`;
  },
};

export function ask(
  forest: Forest,
  target: { parentId: string; conversationId?: string; anchor?: Anchor },
  question: string,
  provider: ConversationProvider,
): { forest: Forest; conversation: Conversation } {
  const parent = forest.files.find(file => file.id === target.parentId);
  const current = forest.conversations.find(item => item.id === target.conversationId);
  if (!parent || (target.conversationId && current?.parentId !== parent.id)) {
    throw new Error("The Conversation no longer belongs to this document.");
  }
  question = question.trim();
  if (!question || question.length > 8000) throw new Error("Enter a question of up to 8,000 characters.");
  const existing = current ?? {
    id: uuid(), parentId: parent.id, title: question.slice(0, 64),
    anchor: target.anchor, turns: [],
  };
  const turn = { question, answer: provider.answer(question, parent, existing.anchor), provider: provider.id };
  const conversation = { ...existing, turns: [...existing.turns, turn] };
  const conversations = current
    ? forest.conversations.map(item => item === current ? conversation : item)
    : [...forest.conversations, conversation];
  return { forest: { ...forest, conversations }, conversation };
}
