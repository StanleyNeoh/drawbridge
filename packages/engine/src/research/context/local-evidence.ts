import {
  type ContextLimit, type EvidenceHistory, type ForestManifestV1, type ForestSettings,
  type PageWindow, type ResourceRecord, type SourceAnchorV1, type TextRange, type TreeRecordV1,
} from "../../shared/forest-contracts";
import type { EffectiveSourceContext } from "../../nodes/shared";
import type { DocumentResearchNode } from "../../nodes/research-types";
import type { ProviderEvidence } from "../../shared/provider-contracts";
import type { RequestedPdfPages } from "../../shared/tool-contracts/request-anchor-context";
import { textFocus } from "./ranges";
import { researchNodes } from "../../nodes/research";

export interface ResearchStore {
  readManifest(): Promise<ForestManifestV1>;
  readResource(id: string): Promise<{ resource: ResourceRecord; content: string | Uint8Array }>;
}

export function allowsLocalEvidence(resource: ResourceRecord, settings: ForestSettings, tree?: TreeRecordV1) {
  const excludedIds = [...settings.exclusions.resourceIds, ...tree?.overrides.exclusions?.resourceIds ?? []];
  const directories = [...settings.exclusions.directories, ...tree?.overrides.exclusions?.directories ?? []];
  const path = resource.relativePath.toLowerCase();
  return !excludedIds.includes(resource.resourceId) && !directories.some(directory => {
    const excluded = directory.toLowerCase();
    return path === excluded || path.startsWith(excluded + "/");
  });
}

const maximumContextItems = 24;

export interface ResearchResult {
  history: EvidenceHistory;
  payload: ProviderEvidence[];
  pdf?: { pageCount: number; window: RequestedPdfPages };
}
export const emptyResearch = (): ResearchResult => ({ history: { sources: [], skipped: [], searches: [], citations: [] }, payload: [] });

export async function retrieve(store: ResearchStore, result: ResearchResult, file: ResourceRecord, original: SourceAnchorV1 | undefined,
  limit: ContextLimit, question: string, signal: AbortSignal, pages?: PageWindow, sourcePage = 0, root?: EffectiveSourceContext) {
  signal.throwIfAborted();
  const node: DocumentResearchNode = researchNodes[file.kind];
  const nextId = () => "source-" + (result.payload.length + 1);
  function add(anchor: SourceAnchorV1, lines?: [number, number], readable?: string, focus?: TextRange, heading?: string) {
    if (!("text" in anchor)) return;
    if (result.history.sources.some(item => item.kind === "local" && "text" in item.anchor &&
      item.anchor.source.resourceId === anchor.source.resourceId && item.anchor.revision === anchor.revision &&
      item.anchor.text.from <= anchor.text.from && item.anchor.text.to >= anchor.text.to &&
      (item.anchor.kind === "pdf-text" ? anchor.kind === "pdf-text" && item.anchor.pageIndex === anchor.pageIndex : anchor.kind === "markdown-text"))) return;
    if (node.usesEvidenceLimit(root) && result.payload.length >= maximumContextItems) {
      result.history.skipped.push(`${file.relativePath} ${anchor.kind === "pdf-text" ? "p. " + (anchor.pageIndex + 1) : "lines " + lines?.join("–")} (context limit reached)`);
      return;
    }
    const id = anchor.kind === "pdf-text" && root?.kind === "pdf" ? "source-" + (anchor.pageIndex + 1) : nextId();
    result.history.sources.push({ id, kind: "local", anchor, lines, ...(readable && readable !== anchor.text.quote ? { excerpt: readable } : {}) });
    const location = anchor.kind === "pdf-text" ? { kind: "pdf" as const, page: anchor.pageIndex + 1 }
      : lines && { kind: "markdown" as const, lines, ...(heading ? { heading } : {}) };
    result.payload.push({ id, kind: "text", location, text: readable ?? anchor.text.quote,
      ...(focus && { focus: textFocus(focus) }) });
  }
  const { resource, content } = await store.readResource(file.resourceId);
  if (resource.kind !== file.kind || resource.resourceId !== file.resourceId) throw new Error("Source has changed");
  const stale = resource.revision !== (original?.revision ?? file.revision);
  if (stale && !node.acceptsCurrentRevision(root)) { result.history.skipped.push(file.relativePath + " (revision changed)"); return; }
  const anchor = node.evidenceAnchor(original, stale);
  if (original && !anchor) result.history.skipped.push(file.relativePath + " (Anchor location unavailable)");
  await node.retrieve({ store, result, file, revision: resource.revision, content,
    original: anchor, pages, root,
    sourcePage, limit, question, signal, add });
  return node.toolEvidence(resource, content);
}
