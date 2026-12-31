import { parseUuid, type ImageRegionAnchorV1 } from "../../shared/forest-contracts";
import { parseImageSource, type ImageRecord } from "../../shared/image-records";

export function createImageRegionAnchor(
  record: ImageRecord | undefined,
  region: ImageRegionAnchorV1["region"],
  revision: ImageRegionAnchorV1["revision"],
): ImageRegionAnchorV1 {
  if (!record) throw new Error("Image storage is unavailable.");
  if (record.revision !== revision) throw new Error("The image changed. Select its region again.");
  return {
    version: 1,
    kind: "image-region",
    source: parseImageSource({ kind: "image", resourceId: record.id, relativePath: record.relativePath }),
    revision,
    region,
    screenshotId: parseUuid(crypto.randomUUID()),
  };
}
