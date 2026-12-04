import type { ChatRequestSnapshot } from "./forest-contracts";

export interface ModelCallConversation {
  id: string;
  label: string;
}

export interface ModelCallSummary {
  id: string;
  startedAt: number;
  feature: string;
  conversation?: ModelCallConversation;
  provider?: ChatRequestSnapshot["provider"];
  endpoint?: ChatRequestSnapshot["endpoint"];
  hasResponse: boolean;
}

export interface ModelCall extends ModelCallSummary {
  snapshot?: ChatRequestSnapshot;
  savedText?: string;
}
