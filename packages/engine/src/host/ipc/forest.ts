import { stat } from "node:fs/promises";
import type { ForestOperations } from "./forest-router";

export function registerForestNodeHandlers({ bound }: Pick<ForestOperations, "bound">) {
  bound("open-forest-directory", async current => {
    if (!(await stat(current.root)).isDirectory()) throw new Error("The Forest folder is unavailable.");
    const { reveal } = await import("../../platform/external");
    await reveal(current.root);
  });
  bound("resource", (current, id) => current.store.readResource(id));
  bound("resolve-node-path", (current, path) => current.store.resolveNodePath(path));
  bound("resolve-markdown-redirect", (current, path) => current.store.resolveMarkdownRedirect(path));
  bound("preview-markdown-anchor", (current, anchor) => current.store.previewMarkdownAnchor(anchor));
  bound("image", (current, id) => current.store.readImage(id));
  bound("attempt-active", (current, id) => current.jobs.hasAttempt(id));
  bound("chat", (current, id) => current.store.readChat(id));
  bound("move-entry", (current, ...args) => current.store.moveEntry(...args));
  bound("rename-file", (current, ...args) => current.store.renameFile(...args));
  bound("plan-entry-deletion", (current, ...args) => current.store.planEntryDeletion(...args));
  bound("delete-entry", (current, ...args) => current.store.deleteEntry(...args));
  bound("plan-selected-deletion", (current, ...args) => current.store.planSelectedDeletion(...args));
  bound("delete-selected", (current, ...args) => current.store.deleteSelected(...args));
  bound("move-chat", (current, ...args) => current.store.moveChat(...args));
  bound("preview-parent-change", (current, ...args) => current.store.previewParentChange(...args));
  bound("confirm-parent-change", (current, ...args) => current.store.confirmParentChange(...args));
  bound("create-entry", (current, ...args) => current.store.createExplorerItem(...args));
  bound("save-region", (current, id, bytes, anchor) => {
    if (!(bytes instanceof Uint8Array) || bytes.byteLength > 32 * 1024 * 1024) throw new Error("Invalid image");
    return current.store.saveScreenshot(id, bytes, anchor);
  });
  bound("create-markdown-branch", (current, draft) => current.store.createMarkdownBranch(draft));
  bound("update-chat", (current, ...args) => current.store.updateChatDetails(...args));
  bound("update-note", (current, ...args) => current.store.updateNote(...args));
  bound("plan-deletion", (current, anchor) => current.store.planDeletion(anchor));
  bound("confirm-deletion", (current, ...args) => current.store.confirmDeletion(...args));
}
