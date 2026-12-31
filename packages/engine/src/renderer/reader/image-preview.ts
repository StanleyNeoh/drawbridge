export type ImageContent = { bytes: Uint8Array; mediaType: string };

const rasterTypes = new Set(["image/png", "image/jpeg", "image/gif", "image/webp"]);

interface PreviewEvents {
  reset(): void;
  loading(): void;
  ready(): void;
  failed(message: string): void;
}

export function createImagePreview(preview: HTMLImageElement, read: () => Promise<ImageContent>, events: PreviewEvents) {
  let sourceUrl: string | undefined;
  let latest: ReturnType<typeof Promise.withResolvers<boolean>> | undefined;
  let disposed = false;

  function clear() {
    preview.hidden = true;
    preview.removeAttribute("src");
    if (sourceUrl) URL.revokeObjectURL(sourceUrl);
    sourceUrl = undefined;
    events.reset();
  }

  function reload() {
    if (disposed) return;
    latest?.resolve(false);
    const request = Promise.withResolvers<boolean>();
    latest = request;
    clear();
    events.loading();
    function current() { return !disposed && request === latest; }
    function fail(message: string) {
      if (!current()) return;
      clear();
      events.failed(message);
      request.resolve(false);
    }
    void (async () => {
      try {
        const { bytes, mediaType } = await read();
        if (!current()) return;
        if (!rasterTypes.has(mediaType)) { fail("This image format cannot be displayed."); return; }
        sourceUrl = URL.createObjectURL(new Blob([Uint8Array.from(bytes)], { type: mediaType }));
        preview.src = sourceUrl;
        try { await preview.decode(); }
        catch { fail("This image could not be decoded."); return; }
        if (!current()) return;
        preview.hidden = false;
        events.ready();
        request.resolve(true);
      } catch {
        fail("This image is unavailable.");
      }
    })();
  }

  return {
    reload,
    async ready() {
      const request = latest;
      return !!request && await request.promise && !disposed && request === latest;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      latest?.resolve(false);
      latest = undefined;
      clear();
    },
  };
}
