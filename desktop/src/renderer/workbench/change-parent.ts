import { chatTitle, type ForestSession, type ForestWorkbenchApi } from "../chat/conversation";
import type { ForestNodeRef, ParentChange } from "../../shared/forest-contracts";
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
  host: ForestWorkbenchApi, refresh: () => Promise<void>) {
  const dialog = makeDialog(root, "Change parent");
  const field = element("label", "wb-detail-field", "Destination");
  const select = element("select");
  const candidates = new Map<string, ForestNodeRef>();
  select.add(new Option("Make a Root Node", ""));
  for (const { node: candidate, label } of destinations(session())) {
    if (candidate.id === node.id) continue;
    candidates.set(candidate.id, candidate);
    select.add(new Option(label, candidate.id));
  }
  field.append(select);
  const status = element("p");
  status.setAttribute("role", "status");
  const error = element("p");
  error.setAttribute("role", "alert");
  let pending: { change: ParentChange; version: string } | undefined;
  const preview = button("Preview destination", async () => {
    const change = { node, parent: candidates.get(select.value) ?? null };
    reset();
    select.disabled = preview.disabled = true;
    try {
      const { version } = await host.previewParentChange(change);
      pending = { change, version };
      status.textContent = change.parent ? "Parent: " + select.selectedOptions[0].text : "This node will become a Root Node.";
      confirm.disabled = false;
    } catch (reason) { showError(reason); }
    finally { select.disabled = preview.disabled = false; }
  });
  const confirm = button("Confirm change", async () => {
    if (!pending) return;
    const { change, version } = pending;
    select.disabled = preview.disabled = confirm.disabled = cancel.disabled = true;
    try {
      await host.confirmParentChange(change, version);
      dialog.close();
    } catch (reason) {
      reset();
      showError(reason);
      select.disabled = preview.disabled = cancel.disabled = false;
      return;
    }
    await refresh();
  });
  const cancel = button("Cancel", () => dialog.close());
  function reset() {
    pending = undefined;
    status.textContent = error.textContent = "";
    confirm.disabled = true;
  }
  function showError(reason: unknown) {
    error.textContent = (reason instanceof Error ? reason.message : String(reason)).replace(/^Error invoking remote method '[^']+': Error: /, "");
  }
  select.addEventListener("change", reset);
  dialog.addEventListener("cancel", event => { if (cancel.disabled) event.preventDefault(); });
  const actions = element("footer", "wb-dialog-actions");
  actions.append(cancel, preview, confirm);
  dialog.append(field, status, error, actions);
  reset();
  dialog.showModal();
  select.focus();
}
