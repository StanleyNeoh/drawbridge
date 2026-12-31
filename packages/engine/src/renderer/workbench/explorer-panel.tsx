import { Button, Field, Input, Select, Text, Title3 } from "@fluentui/react-components";
import { useId, useLayoutEffect, useRef, useState } from "react";
import { FormActions, FormStatus, TaskForm } from "../components/fluent/form";
import { mountFluentSurface } from "../components/fluent/theme";
import type { ForestSession, ForestWorkbenchApi } from "../../shared/host-contracts";
import { parseUuid, type ChatDraft, type DeletionTarget, type ForestNodeRef, type ForestReference, type NoteRecordV1 } from "../../shared/forest-contracts";
import { element } from "./elements";
import { hasRemovalDrafts, hasRemovalItems, makeDialog, RemovalActions, removalList, showFluentDialog } from "./annotations";
import { contextKey, showContextMenu, type ContextAction } from "./context-menu";
import { drawForestTree, explorerMoves, selectedMoves, validMoveDestination, type ExplorerMove, type ExplorerTarget } from "./forest-explorer";
import type { ForestNavigation } from "./forest-navigation";
import type { createMarkdownWrites } from "./panels/markdown-writes";
import "./explorer.css";
import { saveIndicator } from "./save-feedback";

interface ExplorerOptions {
  navigation: Pick<ForestNavigation, "open" | "jump" | "activate">;
  host: Pick<ForestWorkbenchApi, "openForestDirectory" | "moveChat" | "moveEntry" | "renameFile" |
    "createEntry" | "pasteFiles" | "dropFiles" | "planEntryDeletion" | "deleteEntry" | "planSelectedDeletion" | "deleteSelected">;
  writes: Pick<ReturnType<typeof createMarkdownWrites>, "settle" | "draft" | "state" | "subscribe">;
  currentSession(): ForestSession;
  overview?: boolean;
  refresh(): Promise<void>;
  report(message: string): void;
  fileActionError(error: unknown): string;
  newConversation(): void;
  openDraft(draft: ChatDraft): void;
  openNote(note: NoteRecordV1, owner: HTMLElement): void;
  addMarkdown?(node: ForestNodeRef, owner: HTMLElement): void;
  openReference(childId: string, reference: Partial<ForestReference>): Promise<void>;
  changeParent(node: ForestNodeRef, owner: HTMLElement): void;
  removalActions(target: DeletionTarget, owner: HTMLElement): ContextAction[];
}

export function mountForestExplorer({ overview, navigation, host, writes, currentSession, refresh, report, fileActionError, newConversation,
  openDraft, openNote, addMarkdown, openReference, changeParent, removalActions }: ExplorerOptions) {
  const { open, jump } = navigation;
  const sidebarItems = new Map<string, HTMLButtonElement>();
  const selectionTargets = new Map<string, ExplorerTarget>();
  let selectedEntry: string | undefined;
  let selectedRows = new Set<string>();
  let selectionAnchor: string | undefined;
  let selectionForest: string | undefined;
  let disposeEntryForm: (() => void) | undefined;
  let deletionDialog: HTMLDialogElement | undefined;
  const explorer = element("aside", "wb-explorer");
  explorer.setAttribute("aria-label", "Explorer");
  explorer.tabIndex = 0;
  const importStatus = element("section", "wb-import-status");
  importStatus.setAttribute("role", "status");
  importStatus.setAttribute("aria-label", "File import results");
  importStatus.setAttribute("aria-live", "polite");
  importStatus.hidden = true;
  let importing = false;
  let disposed = false;
  const tree = element("nav", "wb-tree");
  tree.setAttribute("aria-label", "Research forest");
  explorer.append(tree, importStatus);
  function paintRows() {
    for (const row of tree.querySelectorAll<HTMLElement>('.wb-tree-item, .wb-folder > summary')) {
      const selected = selectedRows.has(row.dataset.explorerFocus ?? "");
      row.toggleAttribute("data-selected", selected);
      if (row instanceof HTMLButtonElement) row.setAttribute("aria-pressed", String(selected));
    }
  }
  tree.addEventListener("click", event => {
    const row = (event.target as Element).closest<HTMLElement>('.wb-tree-item, .wb-folder > summary');
    if (!row || !tree.contains(row) || !row.dataset.explorerFocus) return;
    const key = row.dataset.explorerFocus;
    if (event.shiftKey) {
      const rows = Array.from(tree.querySelectorAll<HTMLElement>('.wb-tree-item:enabled, .wb-folder > summary'))
        .filter(item => item.getClientRects().length > 0);
      const start = rows.findIndex(item => item.dataset.explorerFocus === selectionAnchor);
      const end = rows.indexOf(row);
      const range = start < 0 ? [row] : rows.slice(Math.min(start, end), Math.max(start, end) + 1);
      if (!event.ctrlKey && !event.metaKey) selectedRows.clear();
      for (const item of range) selectedRows.add(item.dataset.explorerFocus!);
      if (start < 0) selectionAnchor = key;
    } else if (event.ctrlKey || event.metaKey) {
      if (selectedRows.has(key)) selectedRows.delete(key);
      else selectedRows.add(key);
      selectionAnchor = key;
    } else {
      selectedRows = new Set([key]);
      selectionAnchor = key;
    }
    paintRows();
    if (event.shiftKey || event.ctrlKey || event.metaKey) {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
  }, true);
  tree.addEventListener("click", event => {
    if (event.detail === 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    const row = (event.target as Element).closest<HTMLButtonElement>('.wb-tree-item');
    if (row?.isConnected) row.focus({ preventScroll: true });
  });
  const activate = (action: () => void) => navigation.activate(explorer, action);
  const resource = (id: string) => currentSession().forest.resources.find(entry => entry.resourceId === id);
  const image = (id: string) => currentSession().images?.find(entry => entry.id === id);
  function moveSelection(row: HTMLElement) {
    if (selectedRows.size > 1 && selectedRows.has(row.dataset.explorerFocus ?? "")) {
      return Array.from(tree.querySelectorAll<HTMLElement>('.wb-tree-item, .wb-folder > summary'))
        .filter(item => selectedRows.has(item.dataset.explorerFocus ?? ""));
    }
  }
  async function move(entries: ExplorerMove[], folder: string) {
    if (!validMoveDestination(entries, folder)) return;
    const sessionId = currentSession().sessionId;
    let completed = 0;
    try {
      await writes.settle();
      const pending = currentSession().forest.resources.some(file => writes.draft(file.resourceId) && entries.some(entry =>
        (entry.kind === "file" && file.relativePath === entry.path) ||
        (entry.kind === "folder" && file.relativePath.startsWith(entry.path + "/"))));
      if (pending) throw new Error("Save your Markdown changes before moving the selected items.");
      for (const entry of entries) {
        if (disposed || sessionId !== currentSession().sessionId) return;
        if (entry.parent !== folder) {
          if (entry.kind === "chat") await host.moveChat(entry.path, folder);
          else await host.moveEntry(entry.path, folder, entry.kind);
        }
        completed++;
      }
      for (const item of tree.querySelectorAll<HTMLDetailsElement>("details[data-folder-path]")) {
        const path = item.dataset.folderPath!;
        if (folder === path || folder.startsWith(path + "/")) item.open = true;
      }
    } catch (error) {
      report(`${completed} of ${entries.length} items processed. ${fileActionError(error)}`);
    } finally {
      if (!disposed && sessionId === currentSession().sessionId) await refresh().catch(error => report(fileActionError(error)));
    }
  }
  explorerMoves(explorer, (entries, folder) => { void move(entries, folder); }, moveSelection,
    () => report("The selection contains items that cannot be moved."), (folder, files) => { void pasteFiles(folder, files); });
  function moveAction(row: HTMLElement): ContextAction | undefined {
    const entries = selectedMoves(moveSelection(row) ?? [row]);
    if (!entries?.length) return;
    const folders = ["", ...(currentSession().folders ?? [])].filter(folder => validMoveDestination(entries, folder));
    return { label: "Move to", disabledReason: folders.length ? undefined : "Create another folder to move these items.",
      run: () => {
        const dialog = makeDialog(explorer, "Move to");
        const item = entries[0];
        const label = entries.length === 1 ? (row.getAttribute("aria-label") ?? item.path) : `${entries.length} selected items`;
        showFluentDialog(dialog, <MoveForm dialog={dialog} label={label} folders={folders} save={async folder => {
          await move(entries, folder);
          if (!dialog.open) return;
          dialog.close();
          const path = item.kind === "chat" ? item.path : [folder, item.path.split("/").at(-1)].filter(Boolean).join("/");
          (tree.querySelector<HTMLElement>('[data-move-path="' + CSS.escape(path) + '"]') ?? explorer).focus();
        }} />);
      } };
  }
  async function pasteFiles(folder: string, files?: File[]) {
    if (importing) return;
    importing = true;
    importStatus.hidden = false;
    importStatus.textContent = "Copying files…";
    explorer.setAttribute("aria-busy", "true");
    try {
      await writes.settle();
      if (currentSession().forest.resources.some(file => writes.draft(file.resourceId))) {
        throw new Error("Save or discard unsaved Markdown changes before pasting files.");
      }
      const results = await (files ? host.dropFiles(folder, files) : host.pasteFiles(folder));
      if (disposed) return;
      importStatus.replaceChildren(element("p", undefined, results.length ? "File import results" : "Copy files in File Explorer, then paste into a Forest folder."));
      if (results.length) {
        const list = element("ul");
        for (const result of results) {
          const outcome = result.status === "failed" ? result.message : result.status === "cancelled" ? "Cancelled; existing file kept." :
            result.status === "replaced" ? "Replaced. Saved Anchors and References may no longer target the intended content." :
            result.status === "collision" ? "File already exists. Paste again to choose what to do." : "Copied; original kept.";
          list.append(element("li", undefined, (result.path ?? result.name) + ": " + outcome));
        }
        importStatus.append(list);
        importStatus.scrollIntoView({ block: "nearest" });
        for (const details of tree.querySelectorAll<HTMLDetailsElement>("details[data-folder-path]")) {
          if (details.dataset.folderPath === folder) details.open = true;
        }
        await refresh();
      }
    } catch (reason) {
      if (!disposed) importStatus.textContent = fileActionError(reason);
    } finally {
      importing = false;
      explorer.removeAttribute("aria-busy");
    }
  }
  explorer.addEventListener("paste", event => {
    const target = event.target as HTMLElement;
    if (target.closest("input, textarea, [contenteditable], dialog")) return;
    event.preventDefault();
    const folder = target.closest<HTMLElement>("[data-folder-path]")?.dataset.folderPath ?? "";
    const files = Array.from(event.clipboardData?.files ?? []);
    void pasteFiles(folder, files.length ? files : undefined);
  });
  function batchSelection() {
    const rows = Array.from(tree.querySelectorAll<HTMLElement>('.wb-tree-item, .wb-folder > summary'))
      .filter(item => selectedRows.has(item.dataset.explorerFocus ?? ""));
    const eligible = rows.length === selectedRows.size && rows.every(item => item.dataset.batchKind &&
      item.dataset.moveKind === item.dataset.batchKind && item.dataset.movePath);
    const entries = rows.filter(item => item.dataset.batchKind && item.dataset.moveKind === item.dataset.batchKind && item.dataset.movePath)
      .map(item => ({ kind: item.dataset.batchKind as "file" | "folder", path: item.dataset.movePath!, id: item.dataset.batchId }));
    return { eligible, entries: entries.filter(entry => !entries.some(parent => parent !== entry && parent.kind === "folder" &&
      entry.path.startsWith(parent.path + "/"))) };
  }
  function deleteAction(target: ExplorerTarget): ContextAction | undefined {
    if (target.kind === "folder") return entryDeleteAction(target);
    if (target.kind === "file") {
      if (target.note) return removalActions({ kind: "note", id: target.note.id }, explorer).find(action => action.label === "Delete note");
      if (target.id && image(target.id)?.storage === "managed") return removalActions({ kind: "image", id: target.id }, explorer)[0];
      if (!target.id || currentSession().availableResourceIds.includes(target.id) || image(target.id)?.storage === "user") return entryDeleteAction(target);
      return;
    }
    return removalActions(target, explorer).find(action => action.label.startsWith("Delete "));
  }
  function explorerContext(event: MouseEvent, target?: ExplorerTarget, trigger?: HTMLElement) {
    if (event.defaultPrevented) return;
    const row = (event.target as Element).closest<HTMLElement>('.wb-tree-item, .wb-folder > summary') ??
      trigger?.closest(".wb-node-head")?.querySelector<HTMLElement>(".wb-tree-item") ?? trigger;
    const key = row?.dataset.explorerFocus;
    if (key && !selectedRows.has(key)) {
      selectedRows = new Set([key]);
      selectionAnchor = key;
      paintRows();
    }
    const moveItem = row && moveAction(row);
    if (key && selectedRows.has(key) && selectedRows.size > 1) {
      const { eligible, entries } = batchSelection();
      const disabledReason = eligible ? undefined : "Select files and folders that can be moved or deleted together.";
      showContextMenu(explorer, event, "Explorer actions", [
        ...(moveItem ? [moveItem] : []),
        { label: "Delete selected items", disabledReason, run: () => { void deleteSelected(entries); } },
      ], trigger ?? row);
      return;
    }
    const session = currentSession();
    const items: ContextAction[] = [];
    if (target?.kind === "conversation") {
      items.push({ label: "Branch conversation", run: () => activate(() =>
        openDraft({ kind: "unanchored-branch", chatId: parseUuid(target.id) })) });
    }
    if (addMarkdown && target?.kind === "conversation") {
      items.push({ label: "Add Markdown document", run: () => addMarkdown({ kind: "chat", id: parseUuid(target.id) }, trigger ?? explorer) });
    } else if (addMarkdown && target?.kind === "file" && target.id) {
      const id = target.id;
      const source = resource(id) ?? image(id);
      if (source && (session.availableResourceIds.includes(id) || image(id))) {
        items.push({ label: "Add Markdown document", run: () => addMarkdown({ kind: source.kind, id: parseUuid(id) }, trigger ?? explorer) });
      }
    }
    if (!target || target.kind === "folder") {
      const destination = target?.path ?? "";
      items.push({ label: "Paste files", run: () => { void pasteFiles(destination); } },
        { label: "Add folder", run: () => nameExplorerItem(destination, "folder") },
        { label: "Add file", run: () => nameExplorerItem(destination, "file") });
    }
    if (!target) items.push({ label: "New chat", run: () => activate(() => newConversation()) });
    else if (target.kind === "folder") items.push({
      label: target.folder.open ? "Collapse folder" : "Expand folder", run: () => { target.folder.open = !target.folder.open; },
    }, entryDeleteAction(target));
    else if (target.kind === "file") {
      const destination = target.path.split("/").slice(0, -1).join("/");
      const id = target.id;
      const imageFile = id ? image(id) : undefined;
      const source = id ? resource(id) ?? imageFile : undefined;
      if (id && source && (session.availableResourceIds.includes(id) || imageFile)) {
        items.push({ label: "Open file", run: () => activate(() => open(id)) },
          { label: "Change parent", run: () => changeParent({ kind: source.kind, id: parseUuid(id) }, trigger ?? explorer) });
      }
      const reference = target.note ?? source;
      if (id && reference && (reference.anchor || reference.parent)) {
        items.push({ label: reference.anchor ? "Jump to anchor" : "Open parent",
          run: () => activate(() => { void openReference(id, reference); }) });
      }
      if (target.note) {
        const note = target.note;
        if (session.availableResourceIds.includes(note.id)) {
          items.push({ label: "Rename file", run: () => nameExplorerItem(destination, "file", target.path) });
        }
        items.push(...removalActions({ kind: "note", id: note.id }, explorer));
      } else if (!id || session.availableResourceIds.includes(id) || imageFile?.storage === "user") {
        items.push({ label: "Rename file", run: () => nameExplorerItem(destination, "file", target.path) },
          entryDeleteAction(target));
      } else if (imageFile?.storage === "managed") {
        items.push(...removalActions({ kind: "image", id: imageFile.id }, explorer));
      }
    } else items.push(...removalActions(target, explorer));
    if (moveItem) items.push(moveItem);
    trigger?.focus({ preventScroll: true });
    showContextMenu(explorer, event, "Explorer actions", items, trigger);
  }
  type BatchEntry = { kind: "file" | "folder"; path: string; id?: string };
  async function checkBatchEdits(entries: BatchEntry[]) {
    await writes.settle();
    for (const entry of entries) {
      const pending = entry.kind === "file" ? entry.id && writes.draft(entry.id) :
        currentSession().forest.resources.some(file => writes.draft(file.resourceId) && file.relativePath.toLowerCase().startsWith(entry.path.toLowerCase() + "/"));
      if (pending) throw new Error("Save your Markdown changes before deleting the selected items.");
    }
  }
  async function deleteSelected(entries: BatchEntry[]) {
    try {
      await checkBatchEdits(entries);
      const selection = entries.map(({ path, kind }) => ({ path, kind }));
      const { version, research } = await host.planSelectedDeletion(selection);
      if (!explorer.isConnected || deletionDialog?.open) return;
      const dialog = makeDialog(explorer, "Delete selected items");
      deletionDialog = dialog;
      dialog.addEventListener("close", () => { if (deletionDialog === dialog) deletionDialog = undefined; }, { once: true });
      dialog.append(element("p", undefined, "Permanently delete these items and the contents of any selected folders?"));
      const list = element("ul");
      for (const entry of entries) list.append(element("li", undefined, entry.path));
      dialog.append(list);
      if (research && hasRemovalItems(research)) {
        dialog.append(element("p", undefined, "The following saved research will also be deleted:"), removalList(currentSession(), research));
      }
      showFluentDialog(dialog, <RemovalActions dialog={dialog} label="Delete selected items" remove={async () => {
        await checkBatchEdits(entries);
        if (research && hasRemovalDrafts(research, id => !!writes.draft(id))) throw new Error("Save your Markdown changes before deleting linked documents.");
        try { await host.deleteSelected(selection, version); }
        finally { await refresh(); }
      }} errorMessage={fileActionError} />);
    } catch (reason) { report(fileActionError(reason)); }
  }
  function nameExplorerItem(destination: string, kind: "file" | "folder", original?: string) {
    const title = original ? "Rename file" : kind === "folder" ? "Add folder" : "Add file";
    disposeEntryForm?.();
    const dialog = explorer.ownerDocument.createElement("dialog");
    dialog.className = "wb-explorer-dialog";
    dialog.setAttribute("aria-label", title);
    explorer.append(dialog);
    const surface = mountFluentSurface(dialog, "wb-explorer-form-surface");
    function disposeForm() {
      if (disposeEntryForm !== disposeForm) return;
      disposeEntryForm = undefined;
      if (dialog.open) dialog.close();
      surface.dispose();
      dialog.remove();
    }
    disposeEntryForm = disposeForm;
    dialog.addEventListener("close", disposeForm, { once: true });
    surface.render(<EntryForm dialog={dialog} title={title} kind={kind} location={original ?? (destination || "Forest root")}
      original={original} errorMessage={fileActionError} save={async name => {
        if (original) {
          await writes.settle();
          await host.renameFile(original, name);
        } else await host.createEntry(destination, name, kind);
        for (const folder of tree.querySelectorAll<HTMLDetailsElement>("details[data-folder-path]")) {
          if (folder.dataset.folderPath === destination) folder.open = true;
        }
      }} saved={() => { void refresh().catch(reason => report(fileActionError(reason))); }} />);
  }
  function entryDeleteAction(target: Extract<ExplorerTarget, { kind: "file" | "folder" }>): ContextAction {
    const { path, kind } = target;
    const label = "Delete " + kind;
    async function checkEdits() {
      await writes.settle();
      const pending = target.kind === "file" ? target.id && writes.draft(target.id) :
        currentSession().forest.resources.some(file => writes.draft(file.resourceId) && file.relativePath.toLowerCase().startsWith(path.toLowerCase() + "/"));
      if (pending) throw new Error(`Save your Markdown changes before deleting the ${kind}.`);
    }
    async function confirm() {
      await checkEdits();
      const { version, research } = await host.planEntryDeletion(path, kind);
      if (!explorer.isConnected || deletionDialog?.open) return;
      const dialog = makeDialog(explorer, label);
      deletionDialog = dialog;
      dialog.addEventListener("close", () => { if (deletionDialog === dialog) deletionDialog = undefined; }, { once: true });
      dialog.append(element("p", undefined, path));
      if (kind === "folder") dialog.append(element("p", undefined, "This permanently deletes the folder, its files, and its subfolders."));
      if (research && hasRemovalItems(research)) {
        dialog.append(element("p", undefined, "Deleting this item also deletes the following saved research."), removalList(currentSession(), research));
      }
      showFluentDialog(dialog, <RemovalActions dialog={dialog} label={label} remove={async () => {
        await checkEdits();
        if (research && hasRemovalDrafts(research, id => !!writes.draft(id))) throw new Error("Save your Markdown changes before deleting linked documents.");
        await host.deleteEntry(path, kind, version);
      }} errorMessage={reason => {
        const message = fileActionError(reason);
        if (!dialog.open) report(message);
        return message;
      }} onRemoved={() => { void refresh().catch(reason => report(fileActionError(reason))); }} />);
    }
    return { label, run: () => { void confirm().catch(reason => report(fileActionError(reason))); } };
  }
  explorer.addEventListener("contextmenu", event => explorerContext(event));
  explorer.addEventListener("keydown", event => {
    const target = event.target as HTMLElement;
    if (event.key === "Delete" && !event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey &&
      !event.repeat && !event.defaultPrevented && (target === explorer || !!target.closest('.wb-tree-item, .wb-folder > summary')) &&
      !target.closest("input, textarea, [contenteditable], dialog") && selectedRows.size) {
      event.preventDefault();
      if (selectedRows.size > 1) {
        const { eligible, entries } = batchSelection();
        if (eligible) void deleteSelected(entries);
        else report("Select files and folders that can be deleted together.");
      } else {
        const selected = selectionTargets.get([...selectedRows][0]);
        const action = selected && deleteAction(selected);
        if (action && !action.disabledReason) action.run();
      }
      return;
    }

    if (event.target !== explorer || !contextKey(event)) return;
    event.preventDefault();
    explorer.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
  });
  let treeSignature = "";
  function render(unread: ReadonlySet<string>) {
    const session = currentSession();
    if (selectionForest !== session.directory) {
      selectionForest = session.directory;
      selectedRows.clear();
      selectionAnchor = undefined;
    }
    const signature = JSON.stringify([session.directory, session.folders, session.otherFiles, session.forest.resources, session.images, session.availableResourceIds, session.links, session.forest.trees.map(t => [t.id,t.root]),
      session.chats.map(c => [c.id,c.treeId,c.reference,c.location,c.title,c.bookmarked]), session.notes, session.anchors]);
    if (signature === treeSignature) return;
    treeSignature = signature;
    const paper = session.availableResourceIds[0];
    const expanded = overview && !tree.childElementCount && paper
      ? new Set([paper, ...(session.images ?? []).filter(image => image.parent?.id === paper).map(image => image.id)])
      : undefined;
    drawForestTree(tree, session, sidebarItems, {
      openDirectory: () => { void host.openForestDirectory().catch(error => report(fileActionError(error))); },
      open: id => activate(() => open(id)),
      jump: anchor => activate(() => jump(anchor)),
      edit: note => openNote(note, explorer),
      context: explorerContext,
      unsupportedFile: path => report(`Drawbridge can open PDFs, Markdown, and supported images. ${path} is available in Explorer.`) }, selectionTargets, expanded);
    const availableRows = new Set(Array.from(tree.querySelectorAll<HTMLElement>('[data-explorer-focus]'), row => row.dataset.explorerFocus));
    selectedRows = new Set([...selectedRows].filter(key => availableRows.has(key)));
    paintRows();
    updateSelection(unread);
    updateSaveStates();
  }
  function updateSaveStates() {
    for (const [id, item] of sidebarItems) {
      item.querySelector(".wb-save-indicator")?.remove();
      const state = writes.state(id);
      if (state) item.append(saveIndicator(state));
    }
  }
  const unsubscribeSaves = writes.subscribe(updateSaveStates);
  function updateSelection(unread: ReadonlySet<string>) {
    for (const [id, item] of sidebarItems) {
      if (selectedEntry === id) item.setAttribute("aria-current", "page");
      else item.removeAttribute("aria-current");
      item.toggleAttribute("data-unread",unread.has(id));
      const description = [item.dataset.description, unread.has(id) ? "Unread answer" : ""].filter(Boolean).join(" ");
      if (description) item.setAttribute("aria-description",description);
      else item.removeAttribute("aria-description");
    }
  }

  return {
    element: explorer, render, updateSelection,
    dispose() {
      disposed = true;
      unsubscribeSaves();
      disposeEntryForm?.();
      deletionDialog?.close();
    },
    get selected() { return selectedEntry; },
    select(id: string) { selectedEntry = id; },
  };
}

interface EntryFormProps {
  dialog: HTMLDialogElement;
  title: string;
  kind: "file" | "folder";
  location: string;
  original?: string;
  errorMessage(reason: unknown): string;
  save(name: string): Promise<void>;
  saved(): void;
}

function MoveForm({ dialog, label, folders, save }: {
  dialog: HTMLDialogElement; label: string; folders: string[]; save(folder: string): Promise<void>;
}) {
  const select = useRef<HTMLSelectElement>(null);
  const busy = useRef(false);
  const [pending, setPending] = useState(false);
  useLayoutEffect(() => {
    const cancel = (event: Event) => { if (busy.current) event.preventDefault(); };
    dialog.addEventListener("cancel", cancel);
    select.current?.focus();
    return () => dialog.removeEventListener("cancel", cancel);
  }, [dialog]);
  return <TaskForm pending={pending} onSubmit={event => {
    event.preventDefault();
    if (busy.current || !select.current || !folders.includes(select.current.value)) return;
    busy.current = true;
    setPending(true);
    void save(select.current.value);
  }}>
    <Text>{label}</Text>
    <Field label="Destination folder">
      <Select ref={select} disabled={pending}>
        {folders.map(path => <option key={path} value={path}>{path || "Forest root"}</option>)}
      </Select>
    </Field>
    <FormStatus pending={pending ? "Moving…" : undefined} />
    <FormActions>
      <Button type="button" disabled={pending} onClick={() => dialog.close()}>Cancel</Button>
      <Button type="submit" appearance="primary" disabled={pending}>Move</Button>
    </FormActions>
  </TaskForm>;
}

function EntryForm({ dialog, title, kind, location, original, errorMessage, save, saved }: EntryFormProps) {
  const input = useRef<HTMLInputElement>(null);
  const busy = useRef(false);
  const locationId = useId();
  const [name, setName] = useState(original?.split("/").at(-1) ?? "");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string>();
  useLayoutEffect(() => {
    const cancel = (event: Event) => { if (busy.current) event.preventDefault(); };
    dialog.addEventListener("cancel", cancel);
    dialog.setAttribute("aria-describedby", locationId);
    dialog.showModal();
    const field = input.current!;
    field.focus();
    if (original) {
      const extension = field.value.lastIndexOf(".");
      field.setSelectionRange(0, extension > 0 ? extension : field.value.length);
    }
    return () => dialog.removeEventListener("cancel", cancel);
  }, [dialog, locationId, original]);
  return <TaskForm pending={pending} onSubmit={async event => {
    event.preventDefault();
    if (busy.current) return;
    busy.current = true;
    setPending(true);
    setError(undefined);
    try { await save(name); }
    catch (reason) {
      setError(errorMessage(reason));
      setPending(false);
      busy.current = false;
      input.current?.focus();
      return;
    }
    if (dialog.isConnected && dialog.open) {
      dialog.close();
      saved();
    }
  }}>
    <header className="wb-explorer-form-heading">
      <Title3 as="h2">{title}</Title3>
      <Text as="p" id={locationId} title={location}>{location}</Text>
    </header>
    <Field label={kind === "folder" ? "Folder name" : "File name"} validationState={error ? "error" : "none"}
      validationMessage={error}>
      <Input ref={input} value={name} onChange={(_, data) => setName(data.value)} readOnly={pending} />
    </Field>
    <FormStatus pending={pending ? "Saving…" : undefined} />
    <FormActions>
      <Button type="submit" appearance="primary" disabled={pending}>{title}</Button>
      <Button type="button" disabled={pending} onClick={() => dialog.close()}>Cancel</Button>
    </FormActions>
  </TaskForm>;
}
