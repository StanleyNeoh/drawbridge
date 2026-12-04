import type { ContextLimit, DocumentRevision, PageWindow, ResourceRecord, SourceAnchorV1 } from "../../shared/forest-contracts";
import type { EffectiveSourceContext } from "../../shared/nodes";
import type { ResearchSourceExpansion } from "../../shared/tools/expand-source-context";
import type { ResearchResult, ResearchStore } from "./source-context";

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
  expansion?: ResearchSourceExpansion;
  limit: ContextLimit;
  question: string;
  signal: AbortSignal;
  add(anchor: SourceAnchorV1, lines?: [number, number], readable?: string, modelText?: string, heading?: string): void;
}
