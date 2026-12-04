import { createRoot } from "react-dom/client";
import { modelFilePurposes, type ModelFile, type ModelFilesAccount, type ModelFilePurpose } from "../shared/model-files";
import { createDataColumnHelper, DataTable, type DataColumns } from "./table/data-table";
import { button, element } from "./workbench/elements";
import { workbenchPanel } from "./workbench/workbench-panel";
import "./model-files.css";

const views = new WeakMap<HTMLElement, ReturnType<typeof createModelFiles>>();
const column = createDataColumnHelper<ModelFile>();
const rowId = (file: ModelFile) => file.id;
const day = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });
const number = new Intl.NumberFormat();
const labels: Record<ModelFilePurpose, string> = {
  user_data: "User data",
  text_recognition: "Text recognition",
  rich_layout_recognition: "Rich layout recognition",
};
const formatTime = (seconds?: number) => seconds === undefined ? "Never" : day.format(seconds * 1000);
const formatSize = (bytes: number) => number.format(bytes) + " bytes";
const message = (error: unknown) => error instanceof Error ? error.message : "DeepSeek Files is unavailable.";

function createModelFiles(owner: HTMLElement) {
  const host = window.drawbridge;
  const details = new Map<string, ReturnType<typeof workbenchPanel>>();
  const panel = workbenchPanel(owner, { title: "Model files", className: "wb-model-files", placement: "right", onClose: dispose });
  const bar = element("div", "wb-model-files-toolbar");
  const purpose = element("select");
  purpose.setAttribute("aria-label", "Upload purpose");
  for (const value of modelFilePurposes) {
    const option = element("option", undefined, labels[value]);
    option.value = value;
    purpose.append(option);
  }
  const expiry = element("select");
  expiry.setAttribute("aria-label", "File expiration");
  for (const [title, seconds] of [["No expiration", 0], ["1 hour", 3600], ["1 day", 86400], ["30 days", 2592000]] as const) {
    const option = element("option", undefined, title);
    option.value = String(seconds);
    expiry.append(option);
  }
  const upload = button("Upload file", () => void addFile());
  const refresh = button("Refresh", () => void load());
  bar.append(purpose, expiry, upload, refresh);
  const status = element("p", undefined);
  status.setAttribute("role", "status");
  const tableHost = element("div", "wb-model-files-table");
  panel.content.append(bar, status, tableHost);
  const root = createRoot(tableHost);
  let files: ModelFile[] = [];
  let account: ModelFilesAccount | undefined;
  let generation = 0;
  let mutation = false;
  let disposed = false;
  let selected: string | undefined;
  const columns: DataColumns<ModelFile> = [
    column.accessor("filename", { header: "Filename" }),
    column.accessor(file => file.purpose ? labels[file.purpose] : file.mediaType ?? "—", { id: "purpose", header: "Purpose / type" }),
    column.accessor("bytes", { header: "Size", cell: cell => formatSize(cell.getValue()) }),
    column.accessor("createdAt", { header: "Created", cell: cell => formatTime(cell.getValue()) }),
    column.accessor("expiresAt", { header: "Expires", cell: cell => cell.row.original.expiryUnknown ? "Not reported" : formatTime(cell.getValue()) }),
    column.accessor("id", { header: "File ID" }),
    column.display({ id: "details", header: "Details", cell: ({ row }) =>
      <button type="button" aria-label={`View details for ${row.original.filename}`} onClick={() => openDetails(row.original)}>View details</button> }),
  ];
  const unsubscribe = host.onModelFilesAccountChanged(() => {
    account = undefined;
    selected = undefined;
    for (const detail of details.values()) detail.close();
    void load();
  });

  function render(text?: string) {
    if (disposed) return;
    if (text !== undefined) status.textContent = text;
    upload.disabled = !account?.hasKey || mutation;
    refresh.disabled = mutation;
    tableHost.hidden = !account?.hasKey;
    root.render(<DataTable label="Model files" data={files} columns={columns} getRowId={rowId}
      searchLabel="Search model files" emptyMessage="No model files." selectedRowId={selected} />);
  }

  async function load() {
    const request = ++generation;
    files = [];
    render("Loading model files…");
    try {
      const nextAccount = await host.getModelFilesAccount();
      if (disposed || request !== generation) return;
      account = nextAccount;
      if (!nextAccount.hasKey) {
        render("Set a DeepSeek API key in Settings to manage model files.");
        return;
      }
      const seenCursors = new Set<string>();
      const result = new Map<string, ModelFile>();
      let after: string | undefined;
      do {
        const page = await host.listModelFiles(nextAccount.revision, { after, limit: 100, order: "desc" });
        if (disposed || request !== generation) return;
        for (const file of page.files) result.set(file.id, file);
        files = [...result.values()];
        after = page.nextCursor;
        if (after) {
          if (seenCursors.has(after)) throw new Error("DeepSeek returned the same file cursor twice.");
          seenCursors.add(after);
          render(`Loaded ${files.length} files. More files are loading.`);
        }
      } while (after);
      render(`${files.length} model files`);
    } catch (error) {
      if (!disposed && request === generation) render(files.length ? `File list is incomplete. ${message(error)}` : message(error));
    }
  }

  async function addFile() {
    if (!account?.hasKey || mutation) return;
    const revision = account.revision;
    mutation = true;
    render("Choose a file to upload to DeepSeek.");
    try {
      const file = await host.uploadModelFile(revision, {
        purpose: purpose.value as ModelFilePurpose,
        expiresAfterSeconds: Number(expiry.value) || undefined,
      });
      if (!disposed && account?.revision === revision) {
        if (file) await load();
        else render("Upload canceled.");
      }
    } catch (error) {
      if (account?.revision === revision) render(message(error));
    } finally {
      mutation = false;
      render();
    }
  }

  function openDetails(file: ModelFile) {
    if (!account?.hasKey) return;
    selected = file.id;
    render();
    const existing = details.get(file.id);
    if (existing) { existing.show(); return; }
    const revision = account.revision;
    const detail = workbenchPanel(panel.content, { title: file.filename, className: "wb-model-file-detail",
      placement: "right", relativeTo: panel, onClose() { details.delete(file.id); },
    });
    details.set(file.id, detail);
    const heading = element("h2", undefined, file.filename);
    const metadata = element("dl");
    const notice = element("p");
    notice.setAttribute("role", "status");
    const remove = button("Delete file", () => confirmDelete());
    detail.content.append(heading, metadata, notice, remove);
    detail.show();
    function active() { return !disposed && account?.revision === revision && details.get(file.id) === detail; }
    function describe(current: ModelFile) {
      metadata.replaceChildren();
      for (const [label, value] of [["File ID", current.id], ["Purpose", current.purpose ? labels[current.purpose] : "Not reported"],
        ...(current.mediaType ? [["Media type", current.mediaType]] : []),
        ["Size", formatSize(current.bytes)], ["Created", formatTime(current.createdAt)], ["Expires", current.expiryUnknown ? "Not reported" : formatTime(current.expiresAt)]]) {
        metadata.append(element("dt", undefined, label), element("dd", undefined, value));
      }
    }
    describe(file);
    notice.textContent = "Refreshing metadata…";
    void host.readModelFile(revision, file.id).then(current => {
      if (active()) { describe(current); notice.textContent = ""; }
    }).catch(error => {
      if (active()) { notice.textContent = message(error); remove.disabled = true; }
    });

    function confirmDelete() {
      if (!active()) return;
      const dialog = element("dialog", "wb-model-file-delete");
      dialog.setAttribute("aria-label", "Delete model file");
      const cancel = button("Cancel", () => dialog.close());
      const confirm = button("Delete file", () => {
        confirm.disabled = true;
        cancel.disabled = true;
        void host.deleteModelFile(revision, file.id).then(async () => {
          if (active()) {
            dialog.close();
            detail.close();
            await load();
          }
        }).catch(error => {
          if (active()) {
            dialog.close();
            notice.textContent = message(error);
          }
        });
      });
      dialog.append(element("p", undefined, `Delete ${file.filename} from DeepSeek? File ID: ${file.id}`), cancel, confirm);
      dialog.addEventListener("close", () => dialog.remove(), { once: true });
      detail.content.append(dialog);
      dialog.showModal();
      cancel.focus();
    }
  }

  function dispose() {
    disposed = true;
    unsubscribe();
    root.unmount();
    for (const detail of details.values()) detail.close();
    views.delete(owner);
  }
  render();
  return { show() { panel.show(); if (!generation) void load(); } };
}

export function showModelFiles(owner: HTMLElement) {
  const view = views.get(owner) ?? createModelFiles(owner);
  views.set(owner, view);
  view.show();
}
