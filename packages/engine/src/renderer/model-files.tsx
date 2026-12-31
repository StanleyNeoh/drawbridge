import { Button, Link, Spinner, Text, Toolbar } from "@fluentui/react-components";
import { ArrowClockwiseRegular, ArrowUploadRegular, DeleteRegular, PersonRegular } from "@fluentui/react-icons";
import { useLayoutEffect, useRef, type ReactNode } from "react";
import type { ModelFile, ModelFilesAccount, ModelFileUpload } from "../shared/model-files";
import { FormActions, FormStatus, TaskForm } from "./components/fluent/form";
import { mountFluentSurface } from "./components/fluent/theme";
import { ModelFileUploadForm, modelFilePurposeLabels } from "./model-file-upload";
import { createDataColumnHelper, DataTable, type DataColumns } from "./table/data-table";
import { workbenchPanel } from "./workbench/workbench-panel";

const column = createDataColumnHelper<ModelFile>();
const rowId = (file: ModelFile) => file.id;
const day = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });
const number = new Intl.NumberFormat();
const formatTime = (seconds?: number) => seconds === undefined ? "Never" : day.format(seconds * 1000);
const formatSize = (bytes: number) => number.format(bytes) + " bytes";
const message = (error: unknown) => error instanceof Error ? error.message : "Provider files are unavailable.";

function StoreDialog({ label, close, children }: { label: string; close(): void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => { if (dialog.open) dialog.close(); };
  }, []);
  return <dialog ref={ref} className="wb-provider-dialog" aria-label={label}
    onCancel={event => { event.preventDefault(); close(); }}>
    <Text as="h2" size={500} weight="semibold">{label}</Text>
    {children}
  </dialog>;
}

export function mountProviderStore(owner: HTMLElement, content: HTMLElement, id: string, sessionId?: string) {
  const host = window.drawbridge;
  const details = new Map<string, ReturnType<typeof workbenchPanel>>();
  const surface = mountFluentSurface(content, "wb-model-files");
  let files: ModelFile[] = [];
  let account: ModelFilesAccount | undefined;
  let generation = 0;
  let accountGeneration = 0;
  let disposed = false;
  let selected: string | undefined;
  let status = "";
  let loading = false;
  let loadError = false;
  let accountOpen = false;
  let accountLoading = false;
  let accountDetails: Awaited<ReturnType<typeof host.getProviderAccountDetails>> | undefined;
  let accountError: string | undefined;
  let uploadOpen = false;
  let uploadOptions: ModelFileUpload | undefined;
  const columns: DataColumns<ModelFile> = [
    column.accessor("filename", { header: "Filename", cell: ({ row, getValue }) =>
      <Link as="button" type="button" onClick={() => openDetails(row.original)}>{getValue()}</Link> }),
    column.accessor(file => file.purpose ? modelFilePurposeLabels[file.purpose] : file.mediaType ?? "—", { id: "purpose", header: "Purpose / type" }),
    column.accessor("bytes", { header: "Size", cell: cell => formatSize(cell.getValue()) }),
    column.accessor("createdAt", { header: "Created", cell: cell => formatTime(cell.getValue()) }),
    column.accessor("expiresAt", { header: "Expires", cell: cell => cell.row.original.expiryUnknown ? "Not reported" : formatTime(cell.getValue()) }),
    column.accessor("id", { header: "File ID", cell: cell => <code>{cell.getValue()}</code> }),
  ];
  const unsubscribeAccount = host.onModelFilesAccountChanged(() => {
    account = undefined;
    ++accountGeneration;
    accountDetails = undefined;
    accountError = undefined;
    accountLoading = accountOpen = uploadOpen = false;
    files = [];
    selected = undefined;
    for (const detail of details.values()) detail.close();
    void load();
  });
  const unsubscribeFiles = host.onModelFilesChanged(revision => {
    if (account?.revision === revision) void load();
  });

  function render() {
    if (disposed) return;
    const filesAvailable = account?.available && account.capabilities.includes("files");
    const accountAvailable = account?.available && account.capabilities.includes("account");
    const balances = accountDetails?.balances.map(balance => balance.currency + " " + balance.total).join(", ");
    surface.render(<>
      <Toolbar aria-label="Provider Store actions" className="wb-model-files-toolbar">
        <Button size="small" appearance="primary" icon={<ArrowUploadRegular />} disabled={!filesAvailable}
          onClick={() => { uploadOpen = true; render(); }}>Upload files</Button>
        <Button size="small" appearance="subtle" icon={<ArrowClockwiseRegular />} disabled={loading} onClick={() => void load()}>Refresh</Button>
        <Button size="small" appearance={accountOpen ? "secondary" : "subtle"} icon={<PersonRegular />}
          id={id + "-account-toggle"} aria-controls={id + "-account"} aria-expanded={accountOpen}
          disabled={!accountAvailable} onClick={toggleAccount}>Provider account</Button>
      </Toolbar>
      <section className="wb-provider-account" id={id + "-account"} aria-labelledby={id + "-account-toggle"} hidden={!accountOpen}>
        <div className="wb-provider-account-status">
          <Text role={accountError ? "alert" : "status"} weight="semibold">
            {accountLoading ? "Loading Provider account…" : accountError ??
              (accountDetails && [accountDetails.available ? "Account available" : "Account balance unavailable", balances].filter(Boolean).join(" · "))}
          </Text>
          <Button size="small" appearance="subtle" icon={<ArrowClockwiseRegular />} aria-label="Refresh Provider account"
            title="Refresh Provider account" disabled={accountLoading} onClick={() => void loadAccount()} />
        </div>
        {accountDetails && <ul className="wb-provider-account-models">
          {accountDetails.models.map(model => {
            const description = [model.inputs?.join(", "), model.contextWindow && number.format(model.contextWindow) + " context tokens",
              model.maxOutputTokens && number.format(model.maxOutputTokens) + " output tokens"].filter(Boolean).join(" · ");
            return <li key={model.id}><Text weight="semibold">{model.label}</Text>{description && <Text size={200}>{description}</Text>}</li>;
          })}
        </ul>}
      </section>
      <div className="wb-model-files-status" role={loadError ? "alert" : "status"}>
        {loading && <Spinner size="extra-tiny" aria-hidden="true" />}{status}
      </div>
      <div className="wb-model-files-table" hidden={!filesAvailable}>
        <DataTable label="Provider files" data={files} columns={columns} getRowId={rowId}
          searchLabel="Search provider files" emptyMessage={loading ? "" : "Upload files to add them to this account."}
          noMatchesMessage="No provider files match these filters." selectedRowId={selected} onRowActivate={openDetails} />
      </div>
      {uploadOpen && account && <StoreDialog label="Upload files" close={closeUpload}>
        <ModelFileUploadForm account={account} owner={owner} sessionId={sessionId} initialOptions={uploadOptions}
          onOptionsChange={options => { uploadOptions = options; }} onClose={closeUpload} />
      </StoreDialog>}
    </>);
  }

  function closeUpload() {
    uploadOpen = false;
    render();
  }

  function toggleAccount() {
    accountOpen = !accountOpen;
    if (accountOpen && !accountDetails && !accountError) void loadAccount();
    else render();
  }

  async function loadAccount() {
    if (!account?.available || accountLoading) return;
    const request = ++accountGeneration;
    accountLoading = true;
    accountError = undefined;
    accountDetails = undefined;
    render();
    try {
      const response = await host.getProviderAccountDetails(sessionId);
      if (!disposed && request === accountGeneration) accountDetails = response;
    } catch (error) {
      if (!disposed && request === accountGeneration) accountError = message(error);
    } finally {
      if (!disposed && request === accountGeneration) {
        accountLoading = false;
        render();
      }
    }
  }

  async function load() {
    const request = ++generation;
    const result = new Map<string, ModelFile>();
    const hasFiles = files.length > 0;
    loading = true;
    loadError = false;
    status = "Loading provider files…";
    render();
    try {
      const nextAccount = await host.getModelFilesAccount();
      if (disposed || request !== generation) return;
      account = nextAccount;
      if (!nextAccount.available) {
        status = "Configure the selected Provider in Settings to manage files.";
        return;
      }
      if (!nextAccount.capabilities.includes("files")) {
        status = "The selected Provider does not support files.";
        return;
      }
      const seenCursors = new Set<string>();
      let after: string | undefined;
      do {
        const page = await host.listModelFiles(nextAccount.revision, { after, limit: 100, order: "desc" }, sessionId);
        if (disposed || request !== generation) return;
        for (const file of page.files) result.set(file.id, file);
        if (!hasFiles) files = [...result.values()];
        after = page.nextCursor;
        if (after) {
          if (seenCursors.has(after)) throw new Error("The Provider returned the same file cursor twice.");
          seenCursors.add(after);
          status = "Loaded " + result.size + (result.size === 1 ? " file." : " files.") + " More files are loading.";
          render();
        }
      } while (after);
      files = [...result.values()];
      status = files.length + (files.length === 1 ? " provider file" : " provider files");
    } catch (error) {
      if (!disposed && request === generation) {
        if (result.size) files = [...result.values()];
        loadError = true;
        status = files.length ? "File list is incomplete. " + message(error) : message(error);
      }
    } finally {
      if (!disposed && request === generation) {
        loading = false;
        render();
      }
    }
  }

  function openDetails(file: ModelFile) {
    if (!account?.available) return;
    selected = file.id;
    render();
    const existing = details.get(file.id);
    if (existing) { existing.show(); return; }
    const revision = account.revision;
    const detail = workbenchPanel(owner, { title: file.filename, onClose() {
      details.delete(file.id);
      detailSurface.dispose();
    } });
    const detailSurface = mountFluentSurface(detail.content, "wb-model-file-detail");
    details.set(file.id, detail);
    let current = file;
    let pending = "Refreshing metadata…";
    let issue: string | undefined;
    let unavailable = false;
    let deleting = false;
    let confirmOpen = false;
    function active() { return !disposed && account?.revision === revision && details.get(file.id) === detail; }
    function closeConfirm() { confirmOpen = false; renderDetails(); }
    function renderDetails() {
      if (!active()) return;
      const metadata = [
        ["File ID", <code>{current.id}</code>],
        ["Purpose", current.purpose ? modelFilePurposeLabels[current.purpose] : "Not reported"],
        ...(current.mediaType ? [["Media type", current.mediaType]] : []),
        ["Size", formatSize(current.bytes)],
        ["Created", formatTime(current.createdAt)],
        ["Expires", current.expiryUnknown ? "Not reported" : formatTime(current.expiresAt)],
      ] as const;
      detailSurface.render(<>
        <Text as="h2" size={600} weight="semibold">{current.filename}</Text>
        <dl>{metadata.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
        <FormStatus pending={pending} feedback={issue ? { intent: "error", text: issue } : undefined} />
        <Button icon={<DeleteRegular />} disabled={unavailable || Boolean(pending)}
          onClick={() => { confirmOpen = true; renderDetails(); }}>Delete file</Button>
        {confirmOpen && <StoreDialog label="Delete provider file" close={() => { if (!deleting) closeConfirm(); }}>
          <TaskForm pending={deleting} onSubmit={event => { event.preventDefault(); void remove(); }}>
            <Text as="p">Delete {current.filename} from the Provider?</Text>
            <Text as="p">File ID <code>{current.id}</code></Text>
            <FormStatus pending={deleting ? "Deleting file…" : undefined} />
            <FormActions>
              <Button autoFocus type="button" disabled={deleting} onClick={closeConfirm}>Cancel</Button>
              <Button appearance="primary" type="submit" disabled={deleting}>Delete file</Button>
            </FormActions>
          </TaskForm>
        </StoreDialog>}
      </>);
    }
    async function remove() {
      if (!active() || deleting) return;
      deleting = true;
      renderDetails();
      try {
        await host.deleteModelFile(revision, file.id, sessionId);
        if (active()) {
          selected = undefined;
          detail.close();
        }
      } catch (error) {
        if (active()) {
          issue = message(error);
          closeConfirm();
        }
      } finally { deleting = false; }
    }
    renderDetails();
    detail.show();
    void host.readModelFile(revision, file.id, sessionId).then(response => { current = response; }).catch(error => {
      issue = message(error);
      unavailable = true;
    }).finally(() => {
      pending = "";
      renderDetails();
    });
  }

  function dispose() {
    disposed = true;
    ++generation;
    ++accountGeneration;
    unsubscribeAccount();
    unsubscribeFiles();
    for (const detail of details.values()) detail.close();
    surface.dispose();
  }
  render();
  void load();
  return { dispose, refresh: () => surface.refresh() };
}
