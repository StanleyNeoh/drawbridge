import { parseUuid, type DocumentRevision, type ForestSettings, type ResourceRecord, type SourceAnchorV1 } from "../shared/forest-contracts";
import type { RequestedPdfPages } from "../shared/tool-contracts/request-anchor-context";
import type { SourceInput } from "../research/context/source-input";
import type { EffectiveSourceContext, NodeSourceContext, PdfPageRange } from "./types";

export interface AnchorContextOptions {
  saved?: NodeSourceContext | PdfPageRange;
  defaults?: Pick<ForestSettings, "conversationContextMode">;
  hasAnchor?: boolean;
  requestedPages?: RequestedPdfPages;
}

export interface ResearchNode {
  resolveAnchorContext(options: AnchorContextOptions): EffectiveSourceContext;
  anchorContextInstructions(context: EffectiveSourceContext): string;
}

export interface DocumentToolEvidence {
  readonly parentMarkdown?: { text: string; revision: DocumentRevision };
  readonly imageRevision?: DocumentRevision;
  readonly pdfContext?: true;
}

export abstract class DocumentResearchNode implements ResearchNode {
  abstract resolveAnchorContext(options: AnchorContextOptions): EffectiveSourceContext;
  abstract anchorContextInstructions(context: EffectiveSourceContext): string;
  abstract retrieve(input: SourceInput): Promise<void>;

  acceptsCurrentRevision(_context: EffectiveSourceContext | undefined): boolean { return false; }
  usesEvidenceLimit(_context: EffectiveSourceContext | undefined): boolean { return true; }

  evidenceAnchor(anchor: SourceAnchorV1 | undefined, _stale: boolean) { return anchor; }
  toolEvidence(_resource: ResourceRecord, _content: string | Uint8Array): DocumentToolEvidence { return {}; }

  async verifyDestination(anchor: SourceAnchorV1, resource: ResourceRecord, content: string | Uint8Array) {
    this.validateSource(anchor, resource);
    if (resource.relativePath !== anchor.source.relativePath) throw new Error("Source has changed");
    await this.verifySelection(anchor, content);
  }

  private validateSource(anchor: SourceAnchorV1, resource: ResourceRecord) {
    if (anchor.version !== 1 || anchor.revision !== resource.revision ||
        anchor.source.kind !== resource.kind || anchor.source.resourceId !== resource.resourceId) {
      throw new Error("Source has changed");
    }
  }

  protected abstract verifySelection(anchor: SourceAnchorV1, content: string | Uint8Array): void | Promise<void>;
}

export function validateRegion(anchor: Extract<SourceAnchorV1, { kind: "pdf-region" | "image-region" }>) {
  parseUuid(anchor.screenshotId);
  const { x, y, width, height } = anchor.region;
  if (![x, y, width, height].every(Number.isFinite) || x < 0 || y < 0 || width <= 0 || height <= 0 ||
      x + width > 1 || y + height > 1) throw new Error(anchor.kind === "pdf-region" ? "Invalid PDF region" : "Invalid Image region");
}
