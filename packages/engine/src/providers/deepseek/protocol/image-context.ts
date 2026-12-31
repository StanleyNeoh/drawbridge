import type { ChatProviderRequest } from "../../../shared/provider-contracts";

export function deepSeekImageContext(request: ChatProviderRequest, model: string) {
  const images = request.evidence.filter(item => item.kind === "image");
  if (model === "deepseek-flash") return { images, unavailable: request.contextStatus, blocked: false };

  const unavailable = [
    ...request.contextStatus ?? [],
    ...images.filter(item => item.focus === false).map(item =>
      (item.page === undefined ? "Source image" : `PDF page ${item.page}`) + " (this model cannot read images)"),
  ];
  return { images: [], unavailable: unavailable.length ? unavailable : undefined, blocked: images.some(item => item.focus !== false) };
}

export function contextImageLabel(image: { page?: number }) {
  const location = image.page === undefined ? "Source image" : `PDF page ${image.page}`;
  return `${location} (context only, cannot be cited)`;
}
