import type { WorkspaceOwner, Dialog } from "../ports";
import type { ForestOperations } from "./forest-router";
import type { ActiveForest, ForestSessionOwner } from "../services/forest-session";
import type { modelSettings } from "../services/provider";
import type { ModelFileUpload, ModelFileUploadOutcome } from "../../shared/model-files";
import type { ModelProviderId, ModelStatus } from "../../shared/model-catalog";
import { randomUUID } from "node:crypto";
import { basename } from "node:path";

interface ProviderDependencies extends Pick<ForestOperations, "handle" | "bound" | "attributed"> {
  model: ReturnType<typeof modelSettings>;
  getWindow(): WorkspaceOwner | undefined;
  getPickerWindow(name: string): WorkspaceOwner | undefined;
  dialog: Dialog;
  session: Pick<ForestSessionOwner, "assertCurrent">;
  cancelWork(): Promise<void>;
}

interface UploadBatch {
  current?: ActiveForest;
  revision: number;
  provider: ModelProviderId;
  options: ModelFileUpload;
  failed: Map<string, string>;
  pending: boolean;
}

export function registerProviderHandlers({ handle, bound, attributed, model, getWindow, getPickerWindow, dialog, session, cancelWork }: ProviderDependencies) {
  const batches = new Map<string, UploadBatch>();
  handle("get-model", model.status);
  function release(id: string) {
    const batch = batches.get(id);
    if (batch) void dialog.releaseFiles?.([...batch.failed.values()]);
    batches.delete(id);
  }
  function notify(channel: string, ...args: unknown[]) {
    getWindow()?.notify(channel, ...args);
  }
  function updateModel<A extends unknown[]>(change: (...args: A) => Promise<ModelStatus>) {
    return async (...args: A) => {
      const before = model.filesAccount();
      try { return await change(...args); }
      finally {
        const after = model.filesAccount();
        const accountChanged = before.revision !== after.revision;
        if (accountChanged) {
          batches.clear();
          notify("model-files:account-changed");
        }
        if (accountChanged || before.capabilities.includes("attachments") !== after.capabilities.includes("attachments")) {
          notify("model-files:conversation-account-changed");
        }
      }
    };
  }
  handle("set-model", updateModel((modelId, key) => model.configure(modelId, key, cancelWork)));
  handle("clear-model-key", updateModel(provider => model.clearKey(provider, cancelWork)));
  handle("model-files-account", model.filesAccount);
  attributed("provider-account-details", current => model.accountDetails(current?.root));
  attributed("model-files", (current, revision, query) => model.files.list(revision, query, current?.root));
  bound("conversation-model-files", (current, revision, query) => model.files.listForAttachment(revision, query, current.root));
  attributed("model-file", (current, revision, id) => model.files.read(revision, id, current?.root));
  attributed("delete-model-file", async (current, revision, id) => {
    await model.files.remove(revision, id, current?.root);
    notify("model-files:changed", revision);
  });
  attributed("upload-model-files", async (current, revision, options, id, owner) => {
    const provider = uploadAccount(revision).provider;
    if (batches.has(id)) throw new Error("Files are already being uploaded.");
    const window = getPickerWindow(owner);
    if (!window) throw new Error("The upload window closed. Open the upload form again.");
    const batch = { current, revision, provider, options, failed: new Map(), pending: true };
    const outcomes: ModelFileUploadOutcome[] = [];
    batches.set(id, batch);
    try {
      const choice = await dialog.showOpenDialog(window, {
        title: "Upload files to the Provider", buttonLabel: "Upload", properties: ["openFile", "multiSelections"],
      });
      assertUploadScope(batch);
      if (choice.canceled || !choice.filePaths.length || batches.get(id) !== batch) return { kind: "canceled" };
      for (const source of new Set(choice.filePaths)) {
        if (batches.get(id) !== batch) break;
        outcomes.push(await upload(batch, source, randomUUID()));
      }
      return { kind: "complete", outcomes };
    } finally {
      settle(id, batch);
      if (outcomes.some(outcome => outcome.kind === "uploaded")) notify("model-files:changed", revision);
    }
  });
  attributed("retry-model-file-upload", async (current, revision, id, retryId) => {
    const batch = batches.get(id);
    const source = batch?.failed.get(retryId);
    if (!source || !batch || batch.current !== current || batch.revision !== revision || batch.pending) {
      throw new Error("This upload can no longer be retried. Choose the file again.");
    }
    assertUploadScope(batch);
    batch.pending = true;
    try {
      const outcome = await upload(batch, source, retryId);
      if (outcome.kind === "uploaded") notify("model-files:changed", revision);
      return outcome;
    } finally {
      settle(id, batch);
    }
  });
  handle("release-model-file-upload", release);

  function uploadAccount(revision: number) {
    const account = model.filesAccount();
    if (!account.available || account.revision !== revision || !account.capabilities.includes("files")) {
      throw new Error("The Provider account changed. Reopen the upload form and try again.");
    }
    return account;
  }

  function assertUploadScope(batch: UploadBatch) {
    if (batch.current) session.assertCurrent(batch.current);
    uploadAccount(batch.revision);
  }

  async function upload(batch: UploadBatch, source: string, retryId: string): Promise<ModelFileUploadOutcome> {
    assertUploadScope(batch);
    try {
      const file = await model.files.upload(batch.revision, batch.options, async () => source, batch.current?.root);
      assertUploadScope(batch);
      if (!file) throw new Error("The Provider did not return the uploaded file.");
      batch.failed.delete(retryId);
      await dialog.releaseFiles?.([source]);
      return { kind: "uploaded", file: { ...file, provider: batch.provider, revision: batch.revision } };
    } catch (error) {
      assertUploadScope(batch);
      const filename = basename(source);
      batch.failed.set(retryId, source);
      const message = error instanceof Error ? error.message.replaceAll(source, filename) : "Could not upload the selected file.";
      return { kind: "failed", retryId, filename, message };
    }
  }

  function settle(id: string, batch: UploadBatch) {
    batch.pending = false;
    if (!batch.failed.size && batches.get(id) === batch) batches.delete(id);
  }

  return { releaseSession(current: ActiveForest) {
    for (const [id, batch] of batches) if (batch.current === current) release(id);
  } };
}
