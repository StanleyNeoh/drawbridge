import { randomUUID } from "node:crypto";
import type { ModelCall, ModelCallConversation, ModelCallSummary } from "../shared/model-calls";
import type { ModelProvider } from "../shared/provider-contracts";

type Inspect = NonNullable<Parameters<ModelProvider["answer"]>[2]>;
const historyLimit = 100;

export class ModelCallHistory {
  private readonly entries = new Map<string, { summary: ModelCallSummary; snapshot: NonNullable<ModelCall["snapshot"]> }>();

  constructor(private readonly changed = () => {}) {}

  list() { return Array.from(this.entries.values(), entry => entry.summary).reverse(); }

  read(id: string): ModelCall | undefined {
    const entry = this.entries.get(id);
    if (entry) return { ...entry.summary, snapshot: entry.snapshot };
  }

  clear() {
    this.entries.clear();
    this.changed();
  }

  capture(feature: string, conversation?: ModelCallConversation, inspect?: Inspect): Inspect {
    const id = randomUUID();
    const startedAt = Date.now();
    return async (payload, received = false) => {
      const snapshot = { ...payload, callId: id, calledAt: startedAt };
      if (!received || this.entries.has(id)) {
        const { provider, endpoint, response } = snapshot;
        const summary = { id, startedAt, feature, conversation, provider, endpoint, hasResponse: response !== undefined };
        this.entries.set(id, { summary, snapshot });
        if (this.entries.size > historyLimit) this.entries.delete(this.entries.keys().next().value!);
        this.changed();
      }
      await inspect?.(snapshot, received);
    };
  }
}
