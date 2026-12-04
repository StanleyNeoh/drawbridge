import type { ChatMessage, UUID } from "../../shared/forest-contracts";
import { createMarkdownFile } from "../../shared/tools/create-markdown-file";
import type { ResearchToolCall } from "../prompts/research-reply";
import { cheatsheetContent } from "../writing/cheatsheet";

export interface CheatsheetStore {
  publishCheatsheet(chatId: UUID, attemptId: UUID, path: string, content: string, answer: ChatMessage): Promise<void>;
}

export function publishCheatsheet(store: CheatsheetStore, call: ResearchToolCall | undefined,
  chatId: UUID, attemptId: UUID, filename: string, answer: ChatMessage) {
  if (call?.name !== createMarkdownFile.name) throw new Error("The model did not return a cheat sheet.");
  return store.publishCheatsheet(chatId, attemptId, filename, cheatsheetContent(call.title, call.markdown, chatId), answer);
}
