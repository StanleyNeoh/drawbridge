import type { ModelProviderId } from "./model-catalog";
import type { ModelFile } from "./model-files";

const mib = 1024 * 1024;
const imageTypes = new Set(["image/jpeg", "image/png", "image/gif", "image/webp"]);

export function isDeepSeekStoredImage(file: ModelFile) {
  return (!file.purpose || file.purpose === "user_data") &&
    (file.mediaType ? imageTypes.has(file.mediaType) : /\.(?:jpe?g|png|gif|webp)$/i.test(file.filename));
}

export function attachmentFileIssue(provider: ModelProviderId, file: ModelFile): string | undefined {
  if (file.expiresAt !== undefined && file.expiresAt <= Math.floor(Date.now() / 1000)) return "This file has expired.";
  if (provider !== "deepseek") return;
  const image = file.mediaType?.startsWith("image/") ?? /\.(?:jpe?g|png|gif|webp|bmp|tiff?)$/i.test(file.filename);
  const largeDocument = /\.(?:pdf|docx?|pptx?)$/i.test(file.filename);
  const limit = image ? 64 : file.purpose === "user_data" && !largeDocument ? 32 : 100;
  if (file.bytes > limit * mib) return "This file exceeds DeepSeek's " + limit + " MiB file size limit.";
}

export function attachmentRequestIssue(provider: ModelProviderId, files: readonly ModelFile[],
  inlineImages: readonly { bytes: Uint8Array }[] = []): string | undefined {
  if (provider !== "deepseek") return;
  const images = files.filter(isDeepSeekStoredImage);
  if (!images.length) return;
  if (images.length + inlineImages.length > 600) return "DeepSeek Flash accepts up to 600 images per request.";
  const bytes = images.reduce((total, image) => total + image.bytes, 0) +
    inlineImages.reduce((total, image) => total + image.bytes.byteLength, 0);
  if (bytes > 200 * mib) return "Images in this request exceed DeepSeek Flash's 200 MiB total.";
}
