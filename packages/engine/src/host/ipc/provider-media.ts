import type { WorkspaceOwner, Dialog, OpenDialogOptions } from "../ports";
import type { ForestOperations } from "./forest-router";
import type { ActiveForest, ForestSessionOwner } from "../services/forest-session";
import type { modelSettings } from "../services/provider";

interface MediaDependencies extends Pick<ForestOperations, "bound"> {
  model: ReturnType<typeof modelSettings>; dialog: Dialog; getWindow(): WorkspaceOwner | undefined; session: Pick<ForestSessionOwner, "assertCurrent">;
}

export function registerProviderMediaHandlers({ bound, model, dialog, getWindow, session }: MediaDependencies) {
  const mediaJobs = new Map<string, AbortController>();
  const mediaKey = (forest: ActiveForest, id: string) => {
    if (typeof id !== "string" || !/^[0-9a-f-]{36}$/i.test(id)) throw new Error("Invalid media request");
    return forest.sessionId + ":" + id;
  };
  bound("provider-media", async (current, id, request) => {
    const key = mediaKey(current, id);
    if (!request || !["ocr", "transcribe", "speak"].includes(request.kind) || mediaJobs.has(key)) throw new Error("Invalid media request");
    if (request.kind === "speak" && (typeof request.text !== "string" ||
        !["stella", "tide"].includes(request.voice) || !["http", "stream"].includes(request.mode))) throw new Error("Invalid speech request");
    const account = model.filesAccount();
    if (!account.available) throw new Error("Configure the selected Provider in Settings.");
    const controller = new AbortController();
    mediaJobs.set(key, controller);
    let paths: string[] = [];
    try {
      let source;
      if (request.kind === "ocr" && request.screenshotId !== undefined) {
        source = { bytes: await current.store.readScreenshot(request.screenshotId), name: "selected-region.png" };
      } else if (request.kind !== "speak") {
        const filters = request.kind === "ocr"
          ? [{ name: "Documents and images", extensions: ["pdf", "doc", "docx", "ppt", "pptx", "png", "jpg", "jpeg", "webp", "gif", "bmp", "tiff"] }]
          : [{ name: "Audio", extensions: ["wav", "ogg", "opus"] }];
        const owner = getWindow();
        const options: OpenDialogOptions = {
          title: request.kind === "ocr" ? "Recognize text" : "Transcribe audio",
          properties: ["openFile"], filters,
        };
        const choice = await (owner ? dialog.showOpenDialog(owner, options) : dialog.showOpenDialog(options));
        if (choice.canceled || !choice.filePaths.length) return null;
        paths = choice.filePaths;
        source = { path: paths[0] };
      }
      session.assertCurrent(current);
      controller.signal.throwIfAborted();
      return await model.media(account.revision, request, controller.signal, source, current.root);
    } finally { mediaJobs.delete(key); await dialog.releaseFiles?.(paths); }
  });
  bound("cancel-provider-media", (current, id) => mediaJobs.get(mediaKey(current, id))?.abort());
  bound("save-media-markdown", (current, path, text) => current.store.createMarkdown(path, text));
  return { get activeCount() { return mediaJobs.size; }, cancelSession: (active: ActiveForest) => {
    for (const [key, request] of mediaJobs) if (key.startsWith(active.sessionId + ":")) request.abort();
  }, cancelAll: () => { for (const request of mediaJobs.values()) request.abort(); } };
}
