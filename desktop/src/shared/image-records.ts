import {
  parseDocumentRevision, parseForestNodeRef, parseForestRelativePath, parseUuid,
  type DocumentRevision, type ForestReference, type ForestRelativePath, type PassageAnchorV1, type PdfRegionAnchorV1, type UUID,
} from "./forest-contracts";

export const imageStoreDirectory = ".meta/image-store";
export const imageMetadataDirectory = ".meta/images";

export function managedImagePath(id: UUID): `${typeof imageStoreDirectory}/${string}.png` {
  return `${imageStoreDirectory}/${id}.png`;
}

export type ImageProvenance = {
  sourceId: UUID;
  sourceRevision: DocumentRevision;
  region: PdfRegionAnchorV1["region"];
} & ({ kind: "pdf-region"; pageIndex: number } | { kind: "image-region" });

interface ImageMetadata extends Partial<ForestReference> {
  version: 1;
  id: UUID;
  kind: "image";
  revision: DocumentRevision;
  title?: string;
  dimensions?: { width: number; height: number };
  provenance?: ImageProvenance;
}

export type ImageRecord = ImageMetadata & (
  | { storage: "managed"; relativePath: ReturnType<typeof managedImagePath>; mediaType: "image/png"; explorerVisible?: true }
  | { storage: "user"; relativePath: ForestRelativePath; mediaType: string; available?: boolean; deleted?: true }
);

export function parseImageRecord(input: unknown): ImageRecord {
  if (!input || typeof input !== "object" || !("version" in input) || input.version !== 1 ||
      !("kind" in input) || input.kind !== "image" || !("id" in input) || !("revision" in input) ||
      !("relativePath" in input) || !("storage" in input) || !("mediaType" in input) ||
      typeof input.mediaType !== "string" || !/^image\/[a-z0-9.+-]+$/i.test(input.mediaType)) {
    throw new Error("Invalid image metadata");
  }
  const id = parseUuid(input.id);
  const revision = parseDocumentRevision(input.revision);
  const parent = "parent" in input && input.parent !== undefined ? parseForestNodeRef(input.parent) : undefined;
  const metadata = { ...input, version: 1 as const, kind: "image" as const, id, revision, ...(parent && { parent }) };
  if (input.storage === "managed") {
    const relativePath = managedImagePath(id);
    if (input.relativePath !== relativePath || input.mediaType !== "image/png")
      throw new Error("Invalid managed image location");
    return { ...metadata, storage: "managed", relativePath, mediaType: "image/png" };
  }
  if (input.storage === "user") {
    return { ...metadata, storage: "user", relativePath: parseForestRelativePath(input.relativePath), mediaType: input.mediaType };
  }
  throw new Error("Invalid image storage kind");
}
