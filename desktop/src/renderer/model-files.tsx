import { createRoot } from "react-dom/client";
import { modelFilePurposes, type ModelFile, type ModelFilesAccount, type ModelFilePurpose } from "../shared/model-files";
import { createDataColumnHelper, DataTable, type DataColumns } from "./table/data-table";
import { button, element, iconButton } from "./workbench/elements";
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

function createModelFiles(owner: HTMLElement, sessionId?: string) {
  const host = window.drawbridge;
  const details = new Map<string, ReturnType<typeof workbenchPanel>>();
  const panel = workbenchPanel(owner, { title: "Provider Store", className: "wb-model-files", placement: "right", onClose: dispose });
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
  const upload = iconButton("Upload file", "upload", showUpload);
  const refresh = iconButton("Refresh", "refresh", () => void load());
  const accountToggle = button("DeepSeek account", toggleAccount);
  accountToggle.setAttribute("aria-expanded", "false");
  bar.append(upload, refresh, accountToggle);
  const accountSummary = element("section", "wb-provider-account");
  accountSummary.hidden = true;
  const accountRefresh = iconButton("Refresh DeepSeek account", "refresh", () => void loadAccount());
  const accountStatus = element("output");
  const accountModels = element("ul");
  accountSummary.append(accountRefresh, accountStatus, accountModels);
  const status = element("p", undefined);
  status.setAttribute("role", "status");
  const tableHost = element("div", "wb-model-files-table");
  panel.content.append(bar, accountSummary, status, tableHost);
  const root = createRoot(tableHost);
  let files: ModelFile[] = [];
  let account: ModelFilesAccount | undefined;
  let generation = 0;
  let accountGeneration = 0;
  let mutation = false;
  let disposed = false;
  let selected: string | undefined;
  const columns: DataColumns<ModelFile> = [
    column.accessor("filename", { header: "Filename", cell: ({ row, getValue }) =>
      <button type="button" className="wb-provider-file-link" onClick={() => openDetails(row.original)}>{getValue()}</button> }),
    column.accessor(file => file.purpose ? labels[file.purpose] : file.mediaType ?? "—", { id: "purpose", header: "Purpose / type" }),
    column.accessor("bytes", { header: "Size", cell: cell => formatSize(cell.getValue()) }),
    column.accessor("createdAt", { header: "Created", cell: cell => formatTime(cell.getValue()) }),
    column.accessor("expiresAt", { header: "Expires", cell: cell => cell.row.original.expiryUnknown ? "Not reported" : formatTime(cell.getValue()) }),
    column.accessor("id", { header: "File ID" }),
  ];
  const unsubscribe = host.onModelFilesAccountChanged(() => {
    account = undefined;
    accountGeneration++;
    accountStatus.textContent = "";
    accountModels.replaceChildren();
    selected = undefined;
    for (const detail of details.values()) detail.close();
    void load();
  });

  function render(text?: string) {
    if (disposed) return;
    if (text !== undefined) status.textContent = text;
    upload.disabled = !account?.hasKey || mutation;
    refresh.disabled = mutation;
    accountToggle.disabled = !account?.hasKey;
    if (!account?.hasKey) {
      accountSummary.hidden = true;
      accountToggle.setAttribute("aria-expanded", "false");
    }
    tableHost.hidden = !account?.hasKey;
    root.render(<DataTable label="Provider files" data={files} columns={columns} getRowId={rowId}
      searchLabel="Search provider files" emptyMessage="No provider files." selectedRowId={selected} onRowActivate={openDetails} />);
  }

  function toggleAccount() {
    accountSummary.hidden = !accountSummary.hidden;
    accountToggle.setAttribute("aria-expanded", String(!accountSummary.hidden));
    if (!accountSummary.hidden && !accountStatus.textContent) void loadAccount();
  }

  async function loadAccount() {
    if (!account?.hasKey) return;
    const request = ++accountGeneration;
    accountRefresh.disabled = true;
    accountStatus.textContent = "Loading DeepSeek account…";
    accountModels.replaceChildren();
    try {
      const details = await host.getDeepSeekAccountDetails(sessionId);
      if (disposed || request !== accountGeneration) return;
      const balances = details.balances.map(balance => `${balance.currency} ${balance.total}`).join(", ");
      accountStatus.textContent = [details.available ? "Account available" : "Account balance unavailable", balances]
        .filter(Boolean).join(" · ");
      for (const model of details.models) {
        const description = [model.label, model.inputs?.join(", "),
          model.contextWindow && `${number.format(model.contextWindow)} context tokens`,
          model.maxOutputTokens && `${number.format(model.maxOutputTokens)} output tokens`].filter(Boolean).join(" · ");
        accountModels.append(element("li", undefined, description));
      }
    } catch (error) {
      if (!disposed && request === accountGeneration) accountStatus.textContent = message(error);
    } finally {
      if (request === accountGeneration) accountRefresh.disabled = false;
    }
  }

  async function load() {
    const request = ++generation;
    files = [];
    render("Loading provider files…");
    try {
      const nextAccount = await host.getModelFilesAccount();
      if (disposed || request !== generation) return;
      account = nextAccount;
      if (!nextAccount.hasKey) {
        render("Set a DeepSeek API key in Settings to manage provider files.");
        return;
      }
      const seenCursors = new Set<string>();
      const result = new Map<string, ModelFile>();
      let after: string | undefined;
      do {
        const page = await host.listModelFiles(nextAccount.revision, { after, limit: 100, order: "desc" }, sessionId);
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
      render(`${files.length} provider ${files.length === 1 ? "file" : "files"}`);
    } catch (error) {
      if (!disposed && request === generation) render(files.length ? `File list is incomplete. ${message(error)}` : message(error));
    }
  }

  function showUpload() {
    const dialog = element("dialog", "wb-provider-upload");
    dialog.setAttribute("aria-label", "Upload file");
    const purposeLabel = element("label", undefined, "Purpose");
    purposeLabel.append(purpose);
    const expiryLabel = element("label", undefined, "Expiration");
    expiryLabel.append(expiry);
    const cancel = button("Cancel", () => dialog.close());
    const choose = button("Choose file", () => {
      dialog.close();
      void addFile();
    });
    dialog.append(purposeLabel, expiryLabel, cancel, choose);
    dialog.addEventListener("close", () => dialog.remove(), { once: true });
    panel.content.append(dialog);
    dialog.showModal();
    purpose.focus();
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
      }, sessionId);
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
    const remove = iconButton("Delete file", "trash", confirmDelete);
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
    void host.readModelFile(revision, file.id, sessionId).then(current => {
      if (active()) { describe(current); notice.textContent = ""; }
    }).catch(error => {
      if (active()) { notice.textContent = message(error); remove.disabled = true; }
    });

    function confirmDelete() {
      if (!active()) return;
      const dialog = element("dialog", "wb-model-file-delete");
      dialog.setAttribute("aria-label", "Delete provider file");
      const cancel = button("Cancel", () => dialog.close());
      const confirm = button("Delete file", () => {
        confirm.disabled = true;
        cancel.disabled = true;
        void host.deleteModelFile(revision, file.id, sessionId).then(async () => {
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
  return { show() { panel.show(); if (!generation) void load(); }, close: () => panel.close() };
}

export function showProviderStore(owner: HTMLElement, sessionId?: string) {
  const view = views.get(owner) ?? createModelFiles(owner, sessionId);
  views.set(owner, view);
  view.show();
}

export function closeProviderStore(owner: HTMLElement) {
  views.get(owner)?.close();
}
