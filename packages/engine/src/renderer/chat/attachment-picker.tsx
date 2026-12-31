import { Button, Checkbox, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle, Input,
  MessageBar, MessageBarBody, Tag } from "@fluentui/react-components";
import { AttachRegular, DismissRegular, DocumentRegular } from "@fluentui/react-icons";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { attachmentFileIssue, attachmentRequestIssue } from "../../shared/attachment-eligibility";
import type { ModelFile, ModelFilesAccount, UploadedModelFile } from "../../shared/model-files";
import { FormStatus } from "../components/fluent/form";
import { ModelFileUploadForm } from "../model-file-upload";

type AttachmentControlsProps = {
  owner: HTMLElement;
  sessionId: string;
  attachments: readonly UploadedModelFile[];
  disabled: boolean;
  open: boolean;
  onChange(files: UploadedModelFile[]): void;
  onPickerOpen(open: boolean): void;
};

export function ConversationAttachments({ owner, sessionId, attachments, disabled, open, onChange, onPickerOpen }: AttachmentControlsProps) {
  const trigger = useRef<HTMLButtonElement>(null);
  const wasOpen = useRef(open);
  useLayoutEffect(() => {
    if (!open && wasOpen.current) trigger.current?.focus();
    wasOpen.current = open;
  }, [open]);

  function close() {
    onPickerOpen(false);
  }
  return <div className="wb-composer-attachments">
    <Button ref={trigger} size="small" appearance="subtle" icon={<AttachRegular />} disabled={disabled} onClick={() => {
      onPickerOpen(true);
    }}>Add Files</Button>
    {attachments.length ? <ul className="wb-attachment-tags" aria-label="Selected files">{attachments.map(file =>
      <li key={file.id}>
        <Tag icon={<DocumentRegular />} size="small" shape="rounded" title={file.filename}>{file.filename}</Tag>
        <Button appearance="subtle" size="small" icon={<DismissRegular />} aria-label={"Remove " + file.filename}
          disabled={disabled} onClick={() => onChange(attachments.filter(item => item.id !== file.id))} />
      </li>)}</ul> : null}
    {open ? <StorePicker owner={owner} sessionId={sessionId} existing={attachments} close={close} commit={files => {
      onChange(files);
      close();
    }} /> : null}
  </div>;
}

function StorePicker({ owner, sessionId, existing, close, commit }: {
  owner: HTMLElement;
  sessionId: string;
  existing: readonly UploadedModelFile[];
  close(): void;
  commit(files: UploadedModelFile[]): void;
}) {
  const [uploading, setUploading] = useState(false);
  const [account, setAccount] = useState<ModelFilesAccount>();
  const [files, setFiles] = useState<ModelFile[]>([]);
  const [uploads, setUploads] = useState<UploadedModelFile[]>([]);
  const [selection, setSelection] = useState(() => new Map(existing.map(file => [file.id, file])));
  const selectionRef = useRef(selection);
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string>();
  const [selectionError, setSelectionError] = useState<string>();
  const [uploadIssues, setUploadIssues] = useState(new Map<string, string>());
  const host = window.drawbridge;

  useEffect(() => {
    let active = true;
    async function load() {
      try {
        const current = await host.getModelFilesAccount();
        if (!active) return;
        if (!current.available) throw new Error("Configure the active Provider account in Settings to attach files.");
        if (!current.capabilities.includes("attachments")) throw new Error("The selected Model does not support attachments.");
        setAccount(current);
        const all = new Map<string, ModelFile>();
        const cursors = new Set<string>();
        let after: string | undefined;
        do {
          const page = await host.listConversationModelFiles(sessionId, current.revision, { after, order: "desc", limit: 100 });
          if (!active) return;
          for (const file of page.files) all.set(file.id, file);
          setFiles([...all.values()]);
          after = page.nextCursor;
          if (after && cursors.has(after)) throw new Error("The Provider file list is incomplete.");
          if (after) cursors.add(after);
        } while (after);
      } catch (error) {
        if (active) setLoadError(error instanceof Error ? error.message : String(error));
      } finally {
        if (active) setLoading(false);
      }
    }
    void load();
    return () => { active = false; };
  }, [host, sessionId]);

  function select(file: UploadedModelFile, checked: boolean) {
    const next = new Map(selectionRef.current);
    if (checked) {
      const issue = attachmentFileIssue(file.provider, file);
      if (issue) return file.filename + " · " + issue;
      next.set(file.id, file);
      const requestIssue = attachmentRequestIssue(file.provider, [...next.values()]);
      if (requestIssue) return file.filename + " · " + requestIssue;
    } else next.delete(file.id);
    selectionRef.current = next;
    setSelection(next);
  }

  function toggle(file: UploadedModelFile, checked: boolean) {
    const issue = select(file, checked);
    setSelectionError(issue);
    if (!issue && uploadIssues.has(file.id)) {
      const next = new Map(uploadIssues);
      next.delete(file.id);
      setUploadIssues(next);
    }
  }

  function uploaded(file: UploadedModelFile) {
    setUploads(current => [...current.filter(item => item.id !== file.id), file]);
    const issue = select(file, true);
    if (issue) setUploadIssues(current => new Map(current).set(file.id, issue));
  }

  const byId = new Map([...existing, ...files, ...uploads].map(file => [file.id, file]));
  const query = search.trim().toLocaleLowerCase();
  const visible = [...byId.values()].filter(file => !query || (file.filename + " " + file.id).toLocaleLowerCase().includes(query));
  return <Dialog open onOpenChange={(_event, data) => { if (!data.open) close(); }}>
    <DialogSurface className="wb-attachment-picker">
      <DialogBody>
        <DialogTitle>Add Files</DialogTitle>
        <DialogContent className="wb-attachment-picker-content">
          <FormStatus pending={loading ? "Loading Provider Store…" : undefined}
            feedback={loadError ? { text: loadError, intent: "error" } : undefined} />
          {account && (uploading
            ? <ModelFileUploadForm account={account} sessionId={sessionId} owner={owner} onClose={() => setUploading(false)}
                onUploaded={uploaded} />
            : <>
              <div className="wb-attachment-picker-toolbar">
                <Input type="search" aria-label="Search Provider Store" placeholder="Search Provider Store" value={search}
                  onChange={(_event, data) => setSearch(data.value)} />
                <Button onClick={() => setUploading(true)}>Upload files</Button>
              </div>
              {visible.length ? <ul className="wb-attachment-picker-list" aria-label="Provider Store files">
                {visible.map(file => {
                  const issue = attachmentFileIssue(account.provider, file);
                  return <li key={file.id}>
                    <Checkbox checked={selection.has(file.id)} disabled={Boolean(issue) && !selection.has(file.id)}
                      label={<span>{file.filename}<small>{file.id}</small>{issue ? <small>{issue}</small> : null}</span>}
                      onChange={(_event, data) => toggle({ ...file, provider: account.provider, revision: account.revision }, data.checked === true)} />
                  </li>;
                })}
              </ul> : !loading && !loadError ? <p>{query ? "No files match your search." : "Provider Store is empty."}</p> : null}
            </>)}
          {[...uploadIssues].map(([id, issue]) => <MessageBar key={id} intent="warning"><MessageBarBody>{issue}</MessageBarBody></MessageBar>)}
          {selectionError ? <MessageBar intent="error"><MessageBarBody>{selectionError}</MessageBarBody></MessageBar> : null}
        </DialogContent>
        <DialogActions>
          <span role="status">{selection.size} selected</span>
          {uploading ? <Button onClick={close}>Cancel picker</Button> : <>
            <Button onClick={close}>Cancel</Button>
            <Button appearance="primary" disabled={!account} onClick={() => commit([...selection.values()])}>Apply selection</Button>
          </>}
        </DialogActions>
      </DialogBody>
    </DialogSurface>
  </Dialog>;
}
