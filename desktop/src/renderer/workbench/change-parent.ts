import { chatTitle, type ForestSession, type ForestWorkbenchApi } from "../chat/conversation";
import { referenceAt, visiblePassageText, type ForestNodeRef, type ParentChange, type PassageAnchorV1 } from "../../shared/forest-contracts";
import { makeDialog } from "./annotations";
import { button, element } from "./elements";

function destinations(session: ForestSession) {
  const choices: Array<{ node: ForestNodeRef; label: string }> = [];
  const available = new Set(session.availableResourceIds);
  for (const chat of session.chats) choices.push({ node: { kind: "chat", id: chat.id }, label: "Conversation · " + chatTitle(chat) });
  for (const file of session.forest.resources) {
    if (available.has(file.resourceId)) choices.push({
      node: { kind: file.kind, id: file.resourceId },
      label: (file.kind === "pdf" ? "PDF Document · " : "Markdown Document · ") + file.relativePath,
    });
  }
  for (const image of session.images ?? []) choices.push({ node: { kind: "image", id: image.id }, label: "Image · " + image.relativePath });
  return choices.sort((a, b) => a.label.localeCompare(b.label));
}

export function changeParentDialog(root: HTMLElement, node: ForestNodeRef, session: () => ForestSession,
  host: ForestWorkbenchApi, refresh: () => Promise<void>, chooseAnchor: (parent: ForestNodeRef) => void,
  initialAnchor?: PassageAnchorV1, initialCapture?: Uint8Array) {
  const dialog = makeDialog(root, "Change parent");
  const field = element("label", "wb-detail-field", "Destination");
  const select = element("select");
  select.setAttribute("aria-label", "Destination");
  const candidates = new Map<string, ForestNodeRef>();
  select.add(new Option("Make a Root Node", ""));
  for (const { node: candidate, label } of destinations(session())) {
    if (candidate.id === node.id) continue;
    candidates.set(candidate.id, candidate);
    select.add(new Option(label, candidate.id));
  }
  let anchor = initialAnchor;
  let capture = initialCapture;
  if (anchor) select.value = referenceAt(anchor).parent.id;
  field.append(select);
  const managed = node.kind === "markdown" ? session().notes?.find(note => note.id === node.id && note.relativePath) : undefined;
  const folderField = element("label", "wb-detail-field", "Folder for detached document");
  const folder = element("select");
  folder.setAttribute("aria-label", "Folder for detached document");
  folder.add(new Option("Forest root folder", ""));
  for (const path of session().folders ?? []) {
    if (path.split("/").every(part => !part.startsWith("_"))) folder.add(new Option(path, path));
  }
  folderField.append(folder);
  const selection = element("p");
  const regionPreview = element("img", "wb-parent-region-preview");
  regionPreview.alt = "Selected region";
  regionPreview.hidden = !capture;
  const regionUrl = capture && URL.createObjectURL(new Blob([new Uint8Array(capture)], { type: "image/png" }));
  if (regionUrl) {
    regionPreview.src = regionUrl;
    dialog.addEventListener("close", () => URL.revokeObjectURL(regionUrl), { once: true });
  }
  const status = element("p");
  status.setAttribute("role", "status");
  const proposedSpan = element("p");
  const error = element("p");
  error.setAttribute("role", "alert");
  let pending: { change: ParentChange; version: string } | undefined;
  const preview = button("Preview destination", async () => {
    const parent = candidates.get(select.value) ?? null;
    const change = { node, parent, ...(anchor && { anchor }), ...(capture && { capture }),
      ...(!parent && managed ? { destinationFolder: folder.value } : {}) };
    reset();
    select.disabled = folder.disabled = preview.disabled = choose.disabled = true;
    try {
      const { version, markdownLabel } = await host.previewParentChange(change);
      pending = { change, version };
      status.textContent = change.parent ? "Parent: " + select.selectedOptions[0].text
        : "This node will become a Root Node." + (managed ? " Document location: " +
          [folder.value, managed.relativePath?.split("/").at(-1)].filter(Boolean).join("/") : "");
      proposedSpan.hidden = markdownLabel === undefined;
      if (markdownLabel !== undefined) proposedSpan.textContent = "The Markdown Anchor will cover “" + markdownLabel + "”.";
      confirm.disabled = false;
    } catch (reason) { showError(reason); }
    finally { select.disabled = folder.disabled = preview.disabled = false; updateSelection(); }
  });
  const confirm = button("Confirm change", async () => {
    if (!pending) return;
    const { change, version } = pending;
    select.disabled = folder.disabled = preview.disabled = choose.disabled = confirm.disabled = cancel.disabled = true;
    try {
      await host.confirmParentChange(change, version);
      dialog.close();
    } catch (reason) {
      reset();
      showError(reason);
      select.disabled = folder.disabled = preview.disabled = cancel.disabled = false;
      updateSelection();
      return;
    }
    await refresh();
  });
  const cancel = button("Cancel", () => dialog.close());
  const choose = button("Choose an Anchor", () => {
    const parent = candidates.get(select.value);
    if (!parent) return;
    dialog.close();
    chooseAnchor(parent);
  });
  function updateSelection() {
    const parent = candidates.get(select.value);
    choose.disabled = !parent;
    selection.hidden = !anchor;
    selection.textContent = anchor ? "Anchor: " + ("text" in anchor ? visiblePassageText(anchor.text)
      : anchor.kind === "pdf-region" ? "Selected region on page " + (anchor.pageIndex + 1)
      : anchor.kind === "image-region" ? "Selected image region" : "Selected answer") : "";
  }
  function reset() {
    pending = undefined;
    status.textContent = error.textContent = "";
    proposedSpan.hidden = true;
    confirm.disabled = true;
    folderField.hidden = !managed || !!select.value;
  }
  function showError(reason: unknown) {
    error.textContent = (reason instanceof Error ? reason.message : String(reason)).replace(/^Error invoking remote method '[^']+': Error: /, "");
  }
  select.addEventListener("change", () => {
    anchor = capture = undefined;
    regionPreview.hidden = true;
    reset();
    updateSelection();
  });
  folder.addEventListener("change", reset);
  dialog.addEventListener("cancel", event => { if (cancel.disabled) event.preventDefault(); });
  const actions = element("footer", "wb-dialog-actions");
  actions.append(cancel, choose, preview, confirm);
  dialog.append(field, folderField, selection, regionPreview, status, proposedSpan, error, actions);
  reset();
  updateSelection();
  dialog.showModal();
  select.focus();
}
