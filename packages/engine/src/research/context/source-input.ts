import type { ContextLimit, DocumentRevision, PageWindow, ResourceRecord, SourceAnchorV1, TextRange } from "../../shared/forest-contracts";
import type { EffectiveSourceContext } from "../../nodes/shared";
import type { ResearchResult, ResearchStore } from "./local-evidence";

export interface SourceInput {
  store: ResearchStore;
  result: ResearchResult;
  file: ResourceRecord;
  revision: DocumentRevision;
  content: string | Uint8Array;
  original?: SourceAnchorV1;
  pages?: PageWindow;
  root?: EffectiveSourceContext;
  sourcePage: number;
  limit: ContextLimit;
  question: string;
  signal: AbortSignal;
  add(anchor: SourceAnchorV1, lines?: [number, number], readable?: string, focus?: TextRange, heading?: string): void;
}
