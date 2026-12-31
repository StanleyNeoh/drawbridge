import { Button, Field, Select } from "@fluentui/react-components";
import { ArrowUploadRegular, CheckmarkCircleRegular, ErrorCircleRegular } from "@fluentui/react-icons";
import { useLayoutEffect, useRef, useState } from "react";
import { modelFilePurposes, type ModelFilesAccount, type ModelFileUpload, type ModelFileUploadOutcome,
  type UploadedModelFile } from "../shared/model-files";
import { FormActions, FormStatus, TaskForm, type FormFeedback } from "./components/fluent/form";
import "./model-file-upload.css";

export const modelFilePurposeLabels: Record<ModelFileUpload["purpose"], string> = {
  user_data: "User data",
  text_recognition: "Text recognition",
  rich_layout_recognition: "Rich layout recognition",
};

const expirations = [["No expiration", 0], ["1 hour", 3600], ["1 day", 86400], ["30 days", 2592000]] as const;

type Props = {
  account: ModelFilesAccount;
  sessionId?: string;
  owner: HTMLElement;
  initialOptions?: ModelFileUpload;
  onOptionsChange?(options: ModelFileUpload): void;
  onUploaded?(file: UploadedModelFile): void;
  onClose(): void;
};

export function ModelFileUploadForm({ account, sessionId, owner, initialOptions, onOptionsChange, onUploaded, onClose }: Props) {
  const host = window.drawbridge;
  const batch = useRef<string>(undefined);
  const [options, setOptions] = useState<ModelFileUpload>(initialOptions ?? { purpose: "user_data" });
  const [outcomes, setOutcomes] = useState<ModelFileUploadOutcome[]>([]);
  const [pending, setPending] = useState<string>();
  const [feedback, setFeedback] = useState<FormFeedback>();

  useLayoutEffect(() => () => {
    if (batch.current) void host.releaseModelFileUpload(batch.current).catch(() => {});
    batch.current = undefined;
  }, [host]);

  function update(next: ModelFileUpload) {
    setOptions(next);
    onOptionsChange?.(next);
  }

  function report(error: unknown) {
    setFeedback({ intent: "error", text: error instanceof Error ? error.message : "Could not upload files." });
  }

  async function choose() {
    if (pending) return;
    const id = crypto.randomUUID();
    batch.current = id;
    setFeedback(undefined);
    setPending("Waiting for file selection and upload…");
    try {
      const result = await host.uploadModelFiles(account.revision, options, id, owner.ownerDocument.defaultView?.name ?? "", sessionId);
      if (batch.current !== id) return;
      if (result.kind === "canceled") setFeedback({ intent: "info", text: "Upload canceled." });
      else {
        setOutcomes(result.outcomes);
        for (const outcome of result.outcomes) if (outcome.kind === "uploaded") onUploaded?.(outcome.file);
      }
    } catch (error) {
      if (batch.current === id) report(error);
    } finally {
      if (batch.current === id) setPending(undefined);
    }
  }

  async function retry(file: Extract<ModelFileUploadOutcome, { kind: "failed" }>, index: number) {
    const id = batch.current;
    if (!id || pending) return;
    setFeedback(undefined);
    setPending(`Uploading ${file.filename}…`);
    try {
      const outcome = await host.retryModelFileUpload(account.revision, id, file.retryId, sessionId);
      if (batch.current !== id) return;
      setOutcomes(previous => previous.map((entry, position) => position === index ? outcome : entry));
      if (outcome.kind === "uploaded") onUploaded?.(outcome.file);
    } catch (error) {
      if (batch.current === id) report(error);
    } finally {
      if (batch.current === id) setPending(undefined);
    }
  }

  const firstFailure = outcomes.findIndex(outcome => outcome.kind === "failed");
  const complete = outcomes.length > 0 && firstFailure === -1;
  return <TaskForm className="db-model-file-upload" pending={Boolean(pending)} onSubmit={event => { event.preventDefault(); void choose(); }}>
    {!outcomes.length && <div className="db-model-file-upload-fields">
      <Field label="Purpose">
        <Select aria-label="Upload purpose" autoFocus value={options.purpose} disabled={Boolean(pending)}
          onChange={(_event, data) => update({ ...options, purpose: data.value as ModelFileUpload["purpose"] })}>
          {modelFilePurposes.map(value => <option key={value} value={value}>{modelFilePurposeLabels[value]}</option>)}
        </Select>
      </Field>
      <Field label="Expiration">
        <Select aria-label="File expiration" value={options.expiresAfterSeconds ?? 0} disabled={Boolean(pending)}
          onChange={(_event, data) => update({ ...options, expiresAfterSeconds: Number(data.value) || undefined })}>
          {expirations.map(([label, value]) => <option key={value} value={value}>{label}</option>)}
        </Select>
      </Field>
    </div>}
    <FormStatus pending={pending} feedback={feedback} />
    <div aria-live="polite">
      {!!outcomes.length && <ul className="db-model-file-upload-results" aria-label="Upload results">
        {outcomes.map((outcome, index) => outcome.kind === "uploaded" ?
          <li key={index} className="db-model-file-upload-result" data-uploaded>
            <CheckmarkCircleRegular aria-hidden="true" />
            <span>{outcome.file.filename} uploaded.</span>
          </li> : <li key={index} className="db-model-file-upload-result" data-failed>
            <ErrorCircleRegular aria-hidden="true" />
            <div><strong>{outcome.filename}</strong><div>{outcome.message}</div></div>
            <Button size="small" type="button" aria-label={`Retry ${outcome.filename}`} autoFocus={index === firstFailure}
              disabledFocusable={Boolean(pending)}
              onClick={() => void retry(outcome, index)}>Retry</Button>
          </li>)}
      </ul>}
    </div>
    <FormActions>
      {!outcomes.length && <Button appearance="primary" type="submit" icon={<ArrowUploadRegular />} disabledFocusable={Boolean(pending)}>Choose files</Button>}
      {complete ? <Button key="done" autoFocus appearance="primary" type="button" onClick={onClose}>Done</Button>
        : <Button key="cancel" type="button" onClick={onClose}>Cancel</Button>}
    </FormActions>
  </TaskForm>;
}
