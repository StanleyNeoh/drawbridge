import { chatTitle } from "../../../shared/chat-summary";
import type { NoteRecordV1, PassageAnchorV1, ResourceRecord } from "../../../shared/forest-contracts";
import type { ForestSession, ForestWorkbenchApi } from "../../../shared/host-contracts";
import { createReader, type PdfAnchor, type ReaderMark, type ReaderState } from "../../reader/reader";
import { anchorKey, anchoredFileEntries } from "../annotations";
import type { ForestPanel } from "../forest-panels";
import type { SourcePanelActions } from "./source-actions";

interface PdfPanelOptions {
  session(): ForestSession;
  sourceContext(): ResourceRecord["sourceContext"];
  refresh(): Promise<void>;
  saved?: ReaderState;
  save(state: ReaderState): void;
  unread(id: string): boolean;
  previewText(anchor: PassageAnchorV1): string;
  open(id: string): void;
  openNote(note: NoteRecordV1): void;
  addMarkdown(owner: HTMLElement): void;
  showAnnotations(anchor: PassageAnchorV1): void;
  removePassage(anchor: PassageAnchorV1): void;
  report(message: string): void;
}

export function createPdfDocumentPanel(file: ResourceRecord, host: Pick<ForestWorkbenchApi, "readResource" | "setPdfSourceContext" | "saveRegion">,
  actions: SourcePanelActions, options: PdfPanelOptions) {
  const id = file.resourceId;
  const lifetime = new AbortController();

  async function storeCapture({ anchor, capture }: { anchor: PdfAnchor; capture?: Blob }) {
    if (anchor.kind !== "pdf-region" || !capture) return;
    if (!host.saveRegion) throw new Error("Image storage is unavailable.");
    await host.saveRegion(anchor.screenshotId, new Uint8Array(await capture.arrayBuffer()), anchor);
  }

  function marks() {
    const session = options.session();
    const entries = new Map<string, ReaderMark>();
    function add(anchor: PassageAnchorV1 | undefined, id: string, label: string, open: () => void, unread?: boolean) {
      if (!anchor || (anchor.kind !== "pdf-text" && anchor.kind !== "pdf-region") || anchor.source.resourceId !== file.resourceId) return;
      const key = anchorKey(anchor);
      const existing = entries.get(key);
      if (existing) {
        existing.label += " · " + label;
        existing.open = () => options.showAnnotations(anchor);
        existing.unread ||= unread;
      } else entries.set(key, { id, label, anchor, open, unread });
    }
    for (const chat of session.chats) add(chat.reference?.anchor, chat.id, chatTitle(chat), () => options.open(chat.id), options.unread(chat.id));
    for (const note of session.notes ?? []) add(note.anchor, note.id, note.title || note.body, () => options.openNote(note));
    for (const child of anchoredFileEntries(session)) add(child.anchor, child.id, child.label, () => options.open(child.id));
    for (const mark of session.anchors ?? []) add(mark.anchor, mark.id, "Highlight", () => options.showAnnotations(mark.anchor));
    return [...entries.values()];
  }

  const view = createReader({
    signal: lifetime.signal,
    file, load: () => host.readResource(id), saved: options.saved, save: options.save,
    sourceContext: options.sourceContext,
    async saveSourceContext(range) { await host.setPdfSourceContext(id, range); await options.refresh(); },
    canUseParentAnchor: () => actions.canUseParentAnchor(id),
    useParentAnchor: selected => { void actions.useParentAnchor(selected.anchor, selected.capture); },
    previewText: options.previewText, removePassage: options.removePassage,
    openAnchors: actions.openAnchors, marks,
    async ask(selected) {
      if (selected) await storeCapture(selected);
      actions.ask(id, selected?.anchor);
    },
    async explain(selected, question) {
      await storeCapture(selected);
      return actions.explain(view.element, selected.anchor, question);
    },
    async addMarkdown(owner, selected) {
      if (selected) await actions.addMarkdown(owner, selected.anchor, selected.capture);
      else options.addMarkdown(owner);
    },
    recognize: actions.recognize ? selected => {
      if (selected.anchor.kind !== "pdf-region") return;
      const screenshotId = selected.anchor.screenshotId;
      void storeCapture(selected).then(() => { if (!lifetime.signal.aborted) actions.recognize?.(screenshotId); })
        .catch(error => { if (!lifetime.signal.aborted) options.report(String(error)); });
    } : undefined,
  });
  return { ...view, kind: "pdf" as const, dispose() { lifetime.abort(); view.dispose(); } } satisfies ForestPanel & { kind: "pdf" } & typeof view;
}
