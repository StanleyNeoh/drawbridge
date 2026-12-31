import { Button, Combobox, Field, Option, Select } from "@fluentui/react-components";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { chatTitle } from "../../shared/chat-summary";
import { referenceAt, type ForestNodeRef, type ParentChange, type PassageAnchorV1 } from "../../shared/forest-contracts";
import type { ForestSession, ForestWorkbenchApi } from "../../shared/host-contracts";
import { FormActions, FormStatus, TaskForm, type FormFeedback } from "../components/fluent/form";
import { mountFluentSurface } from "../components/fluent/theme";
import { anchorSelectionLabel } from "./anchor-destinations";
import { forestNodeLabel } from "./forest-node-label";
import { openTaskForm } from "./workbench-panel";

type Destination = { node: ForestNodeRef; label: string; parent?: ForestNodeRef };

function destinations(session: ForestSession, source: ForestNodeRef) {
  const nodes = new Map<string, Destination>();
  const available = new Set(session.availableResourceIds);
  const put = (node: ForestNodeRef, label: string, parent?: ForestNodeRef) => nodes.set(node.id, { node, label, parent });
  for (const file of session.forest.resources) {
    if (!available.has(file.resourceId)) continue;
    put({ kind: file.kind, id: file.resourceId }, [forestNodeLabel(file.kind), file.title, file.relativePath].filter(Boolean).join(" · "), file.parent);
  }
  for (const image of session.images ?? []) {
    if (image.storage === "user" && image.available === false) continue;
    put({ kind: "image", id: image.id }, forestNodeLabel("image") + " · " + image.relativePath, image.parent);
  }
  const conversations = new Map(session.chats.map(chat => [chat.id, chat]));
  for (const chat of session.chats) {
    const parent = chat.reference?.parent;
    const parentConversation = parent?.kind === "chat" && conversations.get(parent.id);
    const location = chat.location.kind === "standalone" ? chat.location.folder || "Forest root"
      : parentConversation ? chatTitle(parentConversation) : parent && nodes.get(parent.id)?.label;
    const label = forestNodeLabel("chat") + " · " + chatTitle(chat);
    put({ kind: "chat", id: chat.id }, location ? label + " · " + location : label, parent);
  }
  for (const note of session.notes ?? []) {
    const entry = nodes.get(note.id);
    if (entry) entry.parent = note.parent ?? (note.anchor && referenceAt(note.anchor).parent);
  }

  function valid(candidate: Destination) {
    const visited = new Set<string>([source.id]);
    let current: ForestNodeRef | undefined = candidate.node;
    while (current) {
      const entry = nodes.get(current.id);
      if (visited.has(current.id) || entry?.node.kind !== current.kind) return false;
      visited.add(current.id);
      current = entry.parent;
    }
    return true;
  }

  const choices = [...nodes.values()].filter(valid);
  const counts = new Map<string, number>();
  for (const { label } of choices) counts.set(label, (counts.get(label) ?? 0) + 1);
  return choices.map(choice => counts.get(choice.label) === 1 ? choice
    : { ...choice, label: choice.label + " · " + choice.node.id })
    .sort((left, right) => left.label.localeCompare(right.label));
}

export type ParentAnchorSelection = { anchor: PassageAnchorV1; capture?: Uint8Array };
export type ChooseParentAnchor = (
  origin: HTMLElement,
  parent: ForestNodeRef,
  receive: (selection?: ParentAnchorSelection) => void,
  focusForm: () => void,
) => () => void;

type ChangeParentOptions = {
  node: ForestNodeRef;
  fixedParent?: ForestNodeRef;
  snapshot: { getSnapshot(): ForestSession; subscribe(listener: () => void): () => void };
  host: Pick<ForestWorkbenchApi, "previewParentChange" | "confirmParentChange">;
  refresh(): Promise<void>;
  errorMessage(reason: unknown): string;
  chooseAnchor: ChooseParentAnchor;
};

type FormOptions = ChangeParentOptions & {
  close(): void;
  focus(): void;
  setDirty(value: boolean): void;
};

function AnchorPreview({ anchor, capture }: ParentAnchorSelection) {
  const [image, setImage] = useState<string>();
  useEffect(() => {
    const url = capture && URL.createObjectURL(new Blob([new Uint8Array(capture)], { type: "image/png" }));
    setImage(url);
    return () => { if (url) URL.revokeObjectURL(url); };
  }, [capture]);
  return <div>
    <p>Anchor: {anchorSelectionLabel(anchor)}</p>
    {image && <img className="wb-parent-region-preview" src={image} alt="Selected region" />}
  </div>;
}

type Draft = { text: string; destinationId?: string; folder: string; selection?: ParentAnchorSelection };
type Preview = { change: ParentChange; version: string; description: string };

function ChangeParentForm({ node, fixedParent, snapshot, host, refresh, errorMessage, chooseAnchor, close, focus, setDirty }: FormOptions) {
  const session = useSyncExternalStore(snapshot.subscribe, snapshot.getSnapshot);
  const choices = useMemo(() => destinations(session, node), [session, node]);
  const [draft, setDraft] = useState<Draft>({ text: "", folder: "" });
  const [open, setOpen] = useState(false);
  const [choosing, setChoosing] = useState(false);
  const [pending, setPending] = useState<"preview" | "confirm">();
  const [preview, setPreview] = useState<Preview>();
  const [feedback, setFeedback] = useState<FormFeedback>();
  const cancelAnchor = useRef<() => void>(undefined);
  useEffect(() => () => cancelAnchor.current?.(), []);

  const destination = choices.find(choice => choice.node.id === (fixedParent?.id ?? draft.destinationId));
  const sourcePath = node.kind === "image" ? session.images?.find(image => image.id === node.id)?.relativePath
    : session.forest.resources.find(file => file.resourceId === node.id)?.relativePath;
  const makingRoot = !fixedParent && draft.text === "";
  const managed = node.kind === "markdown" && session.notes?.find(note => note.id === node.id && note.relativePath);
  const folders = session.folders.filter(path => path.split("/").every(part => !part.startsWith("_")));
  const folderAvailable = draft.folder === "" || folders.includes(draft.folder);
  const search = draft.destinationId ? "" : draft.text.trim().toLocaleLowerCase();
  const matches = choices.filter(choice => choice.label.toLocaleLowerCase().includes(search));
  const destinationError = makingRoot || destination ? undefined
    : draft.destinationId ? "This destination is unavailable. Choose another destination."
    : matches.length ? (open ? undefined : "Select a destination from the suggestions.") : "No matching destinations.";
  const canPreview = !pending && !choosing &&
    (fixedParent ? !!destination && !!draft.selection : !!destination || makingRoot && (!managed || folderAvailable));

  function edit(next: Draft) {
    setDraft(next);
    setPreview(undefined);
    setFeedback(undefined);
    setDirty(!!(next.text || next.folder || next.selection));
  }
  function cancelAnchorSelection() {
    cancelAnchor.current?.();
    cancelAnchor.current = undefined;
    setChoosing(false);
  }
  function editDestination(text: string, destinationId?: string) {
    cancelAnchorSelection();
    edit({ ...draft, text, destinationId, selection: undefined });
  }
  function selectAnchor(origin: HTMLButtonElement) {
    if (!destination || choosing) return;
    setChoosing(true);
    setFeedback(undefined);
    cancelAnchor.current = chooseAnchor(origin, destination.node, selection => {
      cancelAnchor.current = undefined;
      setChoosing(false);
      if (!selection) return;
      edit({ ...draft, selection });
      focus();
    }, focus);
  }
  function currentChange(): ParentChange {
    const parent = destination?.node ?? null;
    return { node, parent, ...draft.selection, ...(fixedParent && { keepParent: true }),
      ...(!parent && managed ? { destinationFolder: draft.folder } : {}) };
  }
  async function previewDestination() {
    if (!canPreview) return;
    const change = currentChange();
    setOpen(false);
    setPreview(undefined);
    setFeedback(undefined);
    setPending("preview");
    try {
      const result = await host.previewParentChange(change);
      if (fixedParent) {
        setPending("confirm");
        await host.confirmParentChange(change, result.version);
        setDirty(false);
        await refresh();
        close();
        return;
      }
      const description = destination ? "Parent: " + destination.label : "This node will become a Root Node." +
        (managed ? " Document location: " + [draft.folder, managed.relativePath?.split("/").at(-1)].filter(Boolean).join("/") : "");
      setPreview({ ...result, change, description });
    } catch (reason) { setFeedback({ intent: "error", text: errorMessage(reason) }); }
    finally { setPending(undefined); }
  }
  async function confirm() {
    if (!canPreview) return;
    const change = preview?.change ?? currentChange();
    setPending("confirm");
    setFeedback(undefined);
    try {
      const version = preview?.version ?? (await host.previewParentChange(change)).version;
      await host.confirmParentChange(change, version);
    } catch (reason) {
      setPreview(undefined);
      setFeedback({ intent: "error", text: errorMessage(reason) });
      setPending(undefined);
      await refresh();
      return;
    }
    setDirty(false);
    await refresh();
    close();
  }

  return <TaskForm pending={!!pending} noValidate onSubmit={event => {
    event.preventDefault();
    if (!open) void previewDestination();
  }} onKeyDownCapture={event => { if (pending && event.key === "Escape") event.preventDefault(); }}>
    {sourcePath && <p className="wb-parent-source">{sourcePath}</p>}
    {fixedParent ? <p>{destination?.label ?? "The Parent is unavailable."}</p> : <Field label="Destination" hint={makingRoot ? "Make a Root Node" : "Clear Destination to make a Root Node."}
      validationMessage={destinationError}>
      <Combobox autoFocus disableAutoFocus freeform inlinePopup clearable value={destination?.label ?? draft.text}
        open={open} disabled={!!pending} selectedOptions={destination ? [destination.node.id] : []}
        onOpenChange={(_, data) => setOpen(data.open)}
        onChange={event => {
          editDestination(event.target.value);
          setOpen(event.target.value !== "");
        }}
        onOptionSelect={(event, data) => {
          // Fluent also reports selection changes while typing or tabbing out.
          if (event.type === "change" || ("key" in event && event.key === "Tab")) return;
          editDestination(data.optionText ?? "", data.optionValue);
          setOpen(false);
        }}>
        {matches.map(({ node, label }) => <Option key={node.id} value={node.id} text={label}>{label}</Option>)}
      </Combobox>
    </Field>}
    {makingRoot && managed && <Field label="Folder for detached document"
      validationMessage={folderAvailable ? undefined : "This folder is unavailable. Choose another folder."}>
      <Select value={draft.folder} onChange={(_, data) => edit({ ...draft, folder: data.value })} disabled={!!pending}>
        <option value="">Forest root folder</option>
        {!folderAvailable && <option value={draft.folder} disabled>{draft.folder}</option>}
        {folders.map(path => <option key={path} value={path}>{path}</option>)}
      </Select>
    </Field>}
    {draft.selection && <AnchorPreview {...draft.selection} />}
    <FormStatus feedback={preview ? { intent: "info", text: preview.description } : feedback}
      pending={pending === "preview" ? (fixedParent ? "Changing Anchor…" : "Previewing destination…") : pending === "confirm" ? (fixedParent ? "Changing Anchor…" : "Changing Parent…")
        : choosing ? "Choose “Use as destination Anchor” in the Parent." : undefined} />
    <FormActions>
      <Button type="button" onClick={event => choosing ? cancelAnchorSelection() : selectAnchor(event.currentTarget)}
        disabled={!!pending || (!choosing && !destination)}>
        {choosing ? "Cancel Anchor selection" : "Choose an Anchor"}
      </Button>
      <Button type="button" appearance={fixedParent ? "primary" : "secondary"} onClick={() => void previewDestination()} disabled={!canPreview}>{fixedParent ? "Change Anchor" : "Preview destination"}</Button>
      {!fixedParent && <Button type="button" appearance="primary" disabled={!canPreview} onClick={() => void confirm()}>Confirm change</Button>}
      <Button type="button" disabled={!!pending} onClick={close}>Cancel</Button>
    </FormActions>
  </TaskForm>;
}

export function showChangeParent(origin: HTMLElement, options: ChangeParentOptions) {
  if (options.node.kind === "chat") return;
  const task = options.fixedParent ? "re-anchor" : "change-parent";
  openTaskForm(origin, {
    title: options.fixedParent ? "Re-anchor" : "Change parent",
    key: task + ":" + options.node.kind + ":" + options.node.id,
    mount(content, controls) {
      const surface = mountFluentSurface(content, "db-change-parent");
      surface.render(<ChangeParentForm {...options} {...controls} />);
      return surface;
    },
  });
}
