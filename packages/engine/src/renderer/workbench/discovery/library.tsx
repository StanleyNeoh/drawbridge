import { Button, Field, Input } from "@fluentui/react-components";
import { DismissRegular, EditRegular } from "@fluentui/react-icons";
import { useEffect, useId, useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { projectForestDiscovery } from "../../../research/discovery/projection";
import type { ForestSession, ForestWorkbenchApi } from "../../../shared/host-contracts";
import type { Visit } from "./panel";

export interface LibraryOptions {
  host: Pick<ForestWorkbenchApi, "prepareLibrary" | "organizeTree">;
  session(): ForestSession;
  refresh(): Promise<void>;
}

type Entry = ReturnType<typeof projectForestDiscovery>["entries"][number];
type Folder = { entries: Entry[]; folders: Map<string, Folder> };
function folder(): Folder {
  return { entries: [], folders: new Map() };
}

function libraryFolders(entries: Entry[]) {
  const root = folder();
  for (const entry of entries.toSorted((a, b) => a.tree.title.localeCompare(b.tree.title))) {
    let parent = root;
    for (const name of entry.tree.libraryFolder?.split("/") ?? []) {
      let child = parent.folders.get(name);
      if (!child) {
        child = folder();
        parent.folders.set(name, child);
      }
      parent = child;
    }
    parent.entries.push(entry);
  }
  return root;
}

function LibraryEdit({ entry, save, cancel }: {
  entry: Entry; save(title: string, folder: string): Promise<void>; cancel(): void;
}) {
  const [title, setTitle] = useState(entry.tree.title);
  const [path, setPath] = useState(entry.tree.libraryFolder ?? "");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    setPending(true);
    setError("");
    try { await save(title, path); }
    catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
      setPending(false);
    }
  }
  return <form className="discovery-edit" onSubmit={event => void submit(event)}>
    <Field label="Library title" required><Input size="small" autoFocus value={title} maxLength={160} required
      onChange={(_, data) => setTitle(data.value)} /></Field>
    <Field label="Library folder"><Input size="small" value={path} onChange={(_, data) => setPath(data.value)} /></Field>
    <p className="discovery-error" role="alert">{error}</p>
    <div className="discovery-dialog-actions">
      <Button size="small" type="button" onClick={cancel}>Cancel</Button>
      <Button size="small" appearance="primary" type="submit" disabled={pending}>Save</Button>
    </div>
  </form>;
}

export function Library({ options, visit, onClose }: { options: LibraryOptions; visit: Visit; onClose(): void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const focusEdit = useRef<string | undefined>(undefined);
  const labelId = useId();
  const [entries, setEntries] = useState(() => projectForestDiscovery(options.session()).entries);
  const [editing, setEditing] = useState<string>();
  const [error, setError] = useState("");

  useLayoutEffect(() => { dialog.current?.showModal(); }, []);
  useEffect(() => {
    let active = true;
    void options.host.prepareLibrary().then(options.refresh).then(() => {
      if (active) setEntries(projectForestDiscovery(options.session()).entries);
    }).catch(reason => {
      if (active) setError(reason instanceof Error ? reason.message : String(reason));
    });
    return () => { active = false; };
  }, [options]);

  function finish(id: string) {
    focusEdit.current = id;
    setEditing(undefined);
  }
  function renderFolder({ folders, entries }: Folder) {
    return <>
      {Array.from(folders, ([name, child]) => <details key={name} open>
        <summary>{name}</summary>
        {renderFolder(child)}
      </details>)}
      {entries.map(entry => {
        const { tree, libraryTarget } = entry;
        return editing === tree.id ? <LibraryEdit key={tree.id} entry={entry} cancel={() => finish(tree.id)}
          save={async (title, folder) => {
            await options.host.organizeTree(tree.id, title, folder);
            await options.refresh();
            setEntries(projectForestDiscovery(options.session()).entries);
            finish(tree.id);
          }} /> : <div className="discovery-library-row" key={tree.id}>
          <Button className="discovery-row" size="small" appearance="subtle" disabled={!libraryTarget}
            onClick={() => { dialog.current?.close(); if (libraryTarget) visit(libraryTarget); }}>{tree.title}</Button>
          <Button size="small" appearance="subtle" icon={<EditRegular />} aria-label={"Rename or move " + tree.title}
            data-icon-tooltip={"Rename or move " + tree.title} ref={button => {
              if (button && focusEdit.current === tree.id) {
                button.focus({ preventScroll: true });
                focusEdit.current = undefined;
              }
            }} onClick={() => setEditing(tree.id)} />
        </div>;
      })}
    </>;
  }

  return <dialog className="discovery-library" ref={dialog} aria-labelledby={labelId} onClose={onClose}>
    <header className="wb-overlay-header">
      <h2 id={labelId}>Library</h2>
      <Button size="small" appearance="subtle" icon={<DismissRegular />} aria-label="Close Library"
        data-icon-tooltip="Close Library" onClick={() => dialog.current?.close()} />
    </header>
    <p className="discovery-error" role="alert">{error}</p>
    <div className="discovery-results">
      {entries.length ? renderFolder(libraryFolders(entries)) : <p className="discovery-status" role="status">No library entries.</p>}
    </div>
  </dialog>;
}
