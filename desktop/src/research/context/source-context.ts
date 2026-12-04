import {
  type ContextLimit, type EvidenceHistory, type ForestManifestV1, type ForestSettings,
  type PageWindow, type ResourceRecord, type SourceAnchorV1, type TreeRecordV1,
} from "../../shared/forest-contracts";
import type { EffectiveSourceContext } from "../../shared/nodes";
import type { ProviderEvidence } from "../../shared/provider-contracts";
import type { ResearchSourceExpansion } from "../../shared/tools/expand-source-context";
import { retrieveMarkdown } from "../nodes/markdown";
import { retrievePdf } from "../nodes/pdf";
import type { SourceInput } from "./source-input";

export interface ResearchStore {
  readManifest(): Promise<ForestManifestV1>;
  readResource(id: string): Promise<{ resource: ResourceRecord; content: string | Uint8Array }>;
  readScreenshot(id: string): Promise<Uint8Array>;
}

export function policy(settings: ForestSettings, tree?: TreeRecordV1) {
  return {
    webSearch: tree?.overrides.webSearch ?? settings.webSearch,
    otherResources: settings.otherResources === "deny" ? "deny" : tree?.overrides.otherResources ?? settings.otherResources,
    exclusions: [...settings.exclusions.directories, ...tree?.overrides.exclusions?.directories ?? []],
    excludedIds: [...settings.exclusions.resourceIds, ...tree?.overrides.exclusions?.resourceIds ?? []],
  };
}

export function eligible(resource: ResourceRecord, settings: ReturnType<typeof policy>) {
  const path = resource.relativePath.toLowerCase();
  return !settings.excludedIds.includes(resource.resourceId) && !settings.exclusions.some(dir => path === dir.toLowerCase() || path.startsWith(dir.toLowerCase() + "/"));
}

export { focused } from "./ranges";
export const maximumContextItems = 24;

export interface ResearchResult { history: EvidenceHistory; payload: ProviderEvidence[] }
export const emptyResearch = (): ResearchResult => ({ history: { sources: [], skipped: [], searches: [], citations: [] }, payload: [] });

const sourceRetrieval = {
  markdown: retrieveMarkdown,
  pdf: retrievePdf,
  async image({ store, result, original, signal }: SourceInput) {
    if (original?.kind !== "image-region") return;
    const bytes = await store.readScreenshot(original.screenshotId);
    signal.throwIfAborted();
    const id = "source-" + (result.payload.length + 1);
    result.history.sources.push({ id, kind: "local", anchor: original });
    result.payload.push({ id, kind: "image", mimeType: "image/png", bytes });
  },
} satisfies Record<ResourceRecord["kind"], (input: SourceInput) => Promise<void>>;

export async function retrieve(store: ResearchStore, result: ResearchResult, file: ResourceRecord, original: SourceAnchorV1 | undefined,
  limit: ContextLimit, question: string, signal: AbortSignal, pages?: PageWindow, sourcePage = 0, expansion?: ResearchSourceExpansion, root?: EffectiveSourceContext) {
  signal.throwIfAborted();
  const pdfAnchorContext = file.kind === "pdf" && root?.kind === "pdf" && !expansion;
  const nextId = () => "source-" + (result.payload.length + 1);
  function add(anchor: SourceAnchorV1, lines?: [number, number], readable?: string, modelText?: string, heading?: string) {
    if (!("text" in anchor)) return;
    if (result.history.sources.some(item => item.kind === "local" && "text" in item.anchor &&
      item.anchor.source.resourceId === anchor.source.resourceId && item.anchor.revision === anchor.revision &&
      item.anchor.text.from <= anchor.text.from && item.anchor.text.to >= anchor.text.to &&
      (item.anchor.kind === "pdf-text" ? anchor.kind === "pdf-text" && item.anchor.pageIndex === anchor.pageIndex : anchor.kind === "markdown-text"))) return;
    if (!pdfAnchorContext && result.payload.length >= maximumContextItems) {
      result.history.skipped.push(`${file.relativePath} ${anchor.kind === "pdf-text" ? "p. " + (anchor.pageIndex + 1) : "lines " + lines?.join("–")} (context limit reached)`);
      return;
    }
    const id = nextId();
    result.history.sources.push({ id, kind: "local", anchor, lines, ...(readable && readable !== anchor.text.quote ? { excerpt: readable } : {}) });
    const location = anchor.kind === "pdf-text" ? { kind: "pdf" as const, page: anchor.pageIndex + 1 }
      : lines && { kind: "markdown" as const, lines, ...(heading ? { heading } : {}) };
    result.payload.push({ id, kind: "text", location, text: modelText ?? readable ?? anchor.text.quote });
  }
  const { resource, content } = await store.readResource(file.resourceId);
  const currentMarkdown = resource.kind === "markdown" && root?.kind === "markdown" && !expansion;
  const stale = resource.revision !== (original?.revision ?? file.revision);
  if (stale && !currentMarkdown) { result.history.skipped.push(file.relativePath + " (revision changed)"); return; }
  const staleQuote = stale && original?.kind === "markdown-text" && !original.redirectPath;
  if (staleQuote) result.history.skipped.push(file.relativePath + " (Anchor location unavailable)");
  await sourceRetrieval[file.kind]({ store, result, file, revision: resource.revision, content,
    original: staleQuote ? undefined : original, pages, root,
    sourcePage, expansion, limit, question, signal, add });
  if (resource.kind === "markdown" && typeof content === "string") return { revision: resource.revision, text: content };
}
