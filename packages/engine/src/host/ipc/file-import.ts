import type { WorkspaceOwner, Dialog } from "../ports";
import type { ForestOperations } from "./forest-router";
import type { ActiveForest } from "../services/forest-session";
import type { Clipboard, MessageBoxOptions } from "../ports";
import type { FileImportResult } from "../../shared/file-import";
import { fileURLToPath } from "node:url";
import { basename } from "node:path";

type ImportSource = { path: string } | { error: FileImportResult };
interface ImportDependencies extends Pick<ForestOperations, "bound"> {
  clipboard: Clipboard;
  dialog: Dialog;
  getWindow(): WorkspaceOwner | undefined;
  beforeReplace?(): boolean | Promise<boolean>;
  assertCurrent?(current: ActiveForest): void;
}

export function registerFileImportHandlers({ bound, clipboard, dialog, getWindow, beforeReplace = () => true, assertCurrent = () => {} }: ImportDependencies) {
  async function importSources(current: ActiveForest, folder: string, sources: ImportSource[]) {
    const results: FileImportResult[] = [];
    for (const entry of sources) {
        if ("error" in entry) { results.push(entry.error); continue; }
        const source = entry.path;
        try {
          assertCurrent(current);
          let result = await current.store.importFile(source, folder);
          if (result.status === "collision") {
            const options: MessageBoxOptions = { type: "warning", title: "File already exists", message: `A file named “${result.name}” already exists.`,
              detail: `Destination: ${result.path}\n\nReplacing this file may cause saved Anchors and References to no longer target the intended content. Connections will be preserved, but their validity cannot be guaranteed. Keep both to preserve the existing file.`,
              buttons: ["Keep both", "Replace", "Cancel"], defaultId: 0, cancelId: 2, noLink: true };
            const window = getWindow();
            const { response } = await (window ? dialog.showMessageBox(window, options) : dialog.showMessageBox(options));
            assertCurrent(current);
            if (response === 1 && !await beforeReplace()) {
              results.push({ name: result.name, path: result.path, status: "failed", message: "Save your changes before replacing this file, then paste again." });
              continue;
            }
            assertCurrent(current);
            result = await current.store.importFile(source, folder, {
              action: response === 0 ? "keep-both" : response === 1 ? "replace" : "cancel", version: result.version,
            });
          }
          results.push(result);
        } catch (error) {
          assertCurrent(current);
          const denied = ["EACCES", "EPERM", "EROFS"].includes((error as NodeJS.ErrnoException)?.code ?? "");
          results.push({ name: basename(source), status: "failed", message: denied
            ? "Permission denied. Check access to the source file and destination folder, then paste again."
            : error instanceof Error ? error.message : "Unable to copy this file. Check the source and destination, then paste again." });
        }
    }
    return results;
  }
  bound("paste-files", async (current, folder) => {
    const items = await clipboard.read();
    assertCurrent(current);
    const sources: ImportSource[] = [];
    for (const item of items) {
      if (!item.types.includes("text/uri-list")) continue;
      const payload = await item.getType("text/uri-list");
      for (const uri of (await payload.text()).split(/\r?\n/).filter(line => line && !line.startsWith("#"))) {
        try { sources.push({ path: fileURLToPath(uri) }); }
        catch { sources.push({ error: { name: uri, status: "failed", message: "The copied item is not a local file. Copy files from File Explorer, then paste again." } }); }
      }
    }
    return importSources(current, folder, sources);
  });
  bound("drop-files", (current, folder, paths) => importSources(current, folder, paths.map(path => ({ path }))));
}
