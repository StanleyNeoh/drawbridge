import type { ChatRecordV1 } from "../shared/forest-contracts";
import { chatTitle } from "../shared/chat-summary";
import type { ModelProvider } from "../shared/provider-contracts";
import type { ConversationTurns } from "./conversation-turns";
import type { Job } from "./job-group";

export class ConversationLabelJob implements Job<void> {
  constructor(private readonly turns: Pick<ConversationTurns, "updateLabel">,
    private readonly generate: NonNullable<ModelProvider["generateLabel"]>,
    private readonly chat: ChatRecordV1, private readonly root?: string) {}

  get id() { return this.chat.id; }

  async execute(signal: AbortSignal) {
    let generated: string | undefined;
    try {
      signal.throwIfAborted();
      generated = await this.generate(this.chat.turns[0].question.text, signal,
        { id: this.chat.id, label: chatTitle(this.chat) }, this.root);
    } catch { /* The saved first question already supplies a label. */ }
    await this.turns.updateLabel(this.chat.id, signal, generated);
  }
}
