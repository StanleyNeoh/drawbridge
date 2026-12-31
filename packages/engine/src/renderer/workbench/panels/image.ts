import { createImageRegionAnchor } from "../../../nodes/image/anchor";
import type { ImageRecord } from "../../../shared/image-records";
import type { ImageRegionAnchorV1, PassageAnchorV1 } from "../../../shared/forest-contracts";
import type { ForestWorkbenchApi } from "../../../shared/host-contracts";
import { createImagePanel, type ImageRegion } from "../../reader/image";
import type { ForestPanel } from "../forest-panels";
import type { SourcePanelActions } from "./source-actions";

type SavedPassage = { anchor: PassageAnchorV1; notes: string[]; chats: string[] };

export function createForestImagePanel(initial: ImageRecord, host: Pick<ForestWorkbenchApi, "readImage" | "saveRegion">,
  actions: SourcePanelActions, passages: () => Iterable<SavedPassage>) {
  const id = initial.id;
  let file = initial;
  const lifetime = new AbortController();
  async function captureImage(region: ImageRegion, capture: Blob, revision: ImageRegionAnchorV1["revision"]) {
    if (!host.saveRegion) throw new Error("Image storage is unavailable.");
    const anchor = createImageRegionAnchor(file, region, revision);
    await host.saveRegion(anchor.screenshotId, new Uint8Array(await capture.arrayBuffer()), anchor);
    return anchor;
  }

  const view = createImagePanel(initial, () => {
    if (!host.readImage) return Promise.reject(new Error("Image storage is unavailable."));
    return host.readImage(id);
  }, {
    signal: lifetime.signal,
    ask: () => actions.ask(id),
    canUseParentAnchor: () => actions.canUseParentAnchor(id),
    openAnchors: actions.openAnchors,
    marks: () => Array.from(passages()).flatMap(({ anchor, notes, chats }) => {
      if (anchor.kind !== "image-region" || anchor.source.resourceId !== id || (!notes.length && !chats.length)) return [];
      const label = [...notes, ...chats].map(text => text.split("\n", 1)[0]).join(" · ");
      return [{ anchor, label }];
    }),
    async useParentAnchor(region, capture, revision) { await actions.useParentAnchor(createImageRegionAnchor(file, region, revision), capture); },
    ...(initial.storage === "user" ? {
      addMarkdown: (owner, region, capture, revision) => actions.addMarkdown(owner, createImageRegionAnchor(file, region, revision), capture),
      async explain(region, question, capture, revision) {
        return actions.explain(view.element, await captureImage(region, capture, revision), question);
      },
      recognize: actions.recognize ? async (region, capture, revision) => {
        const anchor = await captureImage(region, capture, revision);
        if (!lifetime.signal.aborted) actions.recognize?.(anchor.screenshotId);
      } : undefined,
    } : {}),
  });
  return { ...view, kind: "image" as const, update(next: ImageRecord) { file = next; view.update(next); },
    dispose() { lifetime.abort(); view.dispose(); } } satisfies ForestPanel & { kind: "image" } & typeof view;
}
