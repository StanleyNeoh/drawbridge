import { Button, Checkbox, Input, Select } from "@fluentui/react-components";
import { FolderOpenRegular, SearchRegular } from "@fluentui/react-icons";
import { useEffect, useRef, useState } from "react";
import { mountFluentSurface } from "../../components/fluent/theme";
import { projectForestDiscovery } from "../../../research/discovery/projection";
import { searchPageSize, type SearchMatch } from "../../../shared/discovery";
import type { ForestWorkbenchApi } from "../../../shared/host-contracts";
import { resourcePathLabel } from "../resource-path";
import { Library, type LibraryOptions } from "./library";
import type { Visit } from "./panel";

export interface SearchOptions extends LibraryOptions {
  host: LibraryOptions["host"] & Pick<ForestWorkbenchApi, "search">;
  toolbar: HTMLElement;
  current(): string | undefined;
}

const matchTypes = ["File name", "Markdown", "Library title", "Chat title", "Opening question", "Question", "Answer", "Excerpt"];

type SearchProps = {
  options: SearchOptions;
  visit: Visit;
  scopes: [string, string][];
  current?: string;
  revision: string;
  focusQuery(input: HTMLInputElement | null): void;
};

function Occurrences({ matches, visit }: { matches: SearchMatch[]; visit: Visit }) {
  const [expanded, setExpanded] = useState(false);
  const row = (match: SearchMatch, index: number) =>
    <Button key={index} appearance="subtle" size="small" className="discovery-row"
      title={match.kind === "File name" ? match.label : undefined}
      disabled={match.kind === "File name" && match.unavailable}
      onClick={() => visit(match.target, match.unavailable && match.anchor && "source" in match.anchor ? undefined : match.anchor, match.kind === "Markdown")}>
      {match.kind} · {match.kind === "File name" ? resourcePathLabel(match.label) : match.label}
    </Button>;
  const first = matches[0];
  const source = first.kind === "Markdown" ? "document" : first.kind === "Answer" ? "answer" : "question";
  return <>
    {row(first, 0)}
    {matches.length > 1 && <details onToggle={event => setExpanded(event.currentTarget.open)}>
      <summary>{matches.length - 1} more {matches.length === 2 ? "match" : "matches"} in this {source} on this page</summary>
      {expanded && matches.slice(1).map(row)}
    </details>}
  </>;
}

function occurrenceGroups(matches: SearchMatch[]) {
  const groups = new Map<string | number, SearchMatch[]>();
  for (const [index, match] of matches.entries()) {
    const key = match.kind === "Markdown" ? match.target :
      match.anchor?.kind === "chat-text" && match.kind !== "Excerpt" ? match.target + "/" + match.anchor.messageId : index;
    const group = groups.get(key);
    if (group) group.push(match);
    else groups.set(key, [match]);
  }
  return [...groups.values()];
}

function Search({ options, visit, scopes, current, revision, focusQuery }: SearchProps) {
  const [query, setQuery] = useState("");
  const [scope, setScope] = useState("");
  const [kind, setKind] = useState("");
  const [unavailable, setUnavailable] = useState(false);
  const [results, setResults] = useState<SearchMatch[]>();
  const [offset, setOffset] = useState(0);
  const rows = useRef<HTMLDivElement>(null);
  const paging = useRef(false);
  function changePage(next: number) {
    paging.current = true;
    setOffset(next);
  }
  const [error, setError] = useState("");
  const [library, setLibrary] = useState(false);
  const validScope = scopes.some(([id]) => id === scope) ? scope : "";
  const file = validScope === "current" ? current ?? "" : validScope;

  useEffect(() => {
    if (scope !== validScope) setScope(validScope);
  }, [scope, validScope]);

  useEffect(() => { paging.current = false; setOffset(0); }, [query, file, kind, unavailable, revision]);
  useEffect(() => {
    if (!results || !paging.current) return;
    paging.current = false;
    const active = rows.current?.ownerDocument.activeElement;
    if (active?.tagName === "BODY" || active?.closest(".discovery-pagination")) {
      rows.current?.querySelector<HTMLButtonElement>("button:enabled")?.focus();
    }
  }, [results]);

  useEffect(() => {
    setError("");
    setResults(undefined);
    if (!query.trim()) return;
    let active = true;
    const debounce = setTimeout(() => {
      void options.host.search(query, file, kind, unavailable, offset).then(matches => {
        if (active) setResults(matches);
      }).catch(reason => {
        if (active) setError(reason instanceof Error ? reason.message : String(reason));
      });
    }, 100);
    return () => { active = false; clearTimeout(debounce); };
  }, [query, file, kind, unavailable, options, revision, offset]);

  const projection = results?.length ? projectForestDiscovery(options.session()) : undefined;
  const groups = new Map<string, SearchMatch[]>();
  const page = results?.slice(0, searchPageSize);
  const more = (results?.length ?? 0) > searchPageSize;
  const paths = new Map<string, string>(projection?.files.map(file => [file.id, file.path]));
  for (const result of page ?? []) {
    // Search returns short excerpts. Use the complete path for file names so
    // an ellipsis cannot split a generated folder halfway through its name.
    const match = result.kind === "File name" ? { ...result, label: paths.get(result.target) ?? result.label } : result;
    const group = groups.get(match.treeId);
    if (group) group.push(match);
    else groups.set(match.treeId, [match]);
  }
  const status = !query.trim() ? "Enter a search term to find matches in the Forest."
    : error ? ""
    : !page ? "Searching…"
    : !page.length ? "No matches."
    : offset || more ? `Showing matches ${offset + 1}–${offset + page.length}${more ? " · More available" : ""}`
    : `${page.length} ${page.length === 1 ? "match" : "matches"}`;

  return <>
    <div className="discovery-controls" role="group" aria-label="Search controls">
      <Input className="discovery-query" size="small" type="search" placeholder="Search the forest" aria-label="Search the forest"
        ref={focusQuery} value={query} onChange={(_, data) => setQuery(data.value)} contentBefore={<SearchRegular />} />
      <Select size="small" aria-label="Search scope" value={validScope} onChange={(_, data) => setScope(data.value)}>
        {scopes.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
      </Select>
      <Select size="small" aria-label="Match type" value={kind} onChange={(_, data) => setKind(data.value)}>
        <option value="">All match types</option>
        {matchTypes.map(label => <option key={label}>{label}</option>)}
      </Select>
      <Checkbox size="medium" label="Unavailable files" checked={unavailable} onChange={(_, data) => setUnavailable(data.checked === true)} />
      <Button size="small" appearance="subtle" icon={<FolderOpenRegular />} onClick={() => setLibrary(true)}>Organize library</Button>
    </div>
    <p className="discovery-coverage">Searches file names, Markdown, library and Conversation titles, messages and excerpts. PDF body text and image contents are excluded.</p>
    <p className="discovery-error" role="alert">{error}</p>
    <p className="discovery-status" role="status">{status}</p>
    {(offset > 0 || more) && <div className="discovery-pagination">
      <Button size="small" disabled={!offset} onClick={() => changePage(Math.max(0, offset - searchPageSize))}>Previous results</Button>
      <Button size="small" disabled={!more} onClick={() => changePage(offset + searchPageSize)}>Next results</Button>
    </div>}
    <div className="discovery-results" key={offset} ref={rows}>
      {Array.from(groups, ([id, matches]) => <details key={id} open>
        <summary title={paths.get(id)}>{resourcePathLabel(projection?.entry(id)?.tree.title ?? paths.get(id) ?? "Library entry")}{matches[0].unavailable ? " · file unavailable" : ""}</summary>
        {occurrenceGroups(matches).map((group, index) =>
          <Occurrences key={index} matches={group} visit={visit} />)}
      </details>)}
    </div>
    {library && <Library options={options} visit={visit} onClose={() => setLibrary(false)} />}
  </>;
}

export function mountSearch(content: HTMLElement, options: SearchOptions, visit: Visit) {
  const surface = mountFluentSurface(content, "discovery-surface");
  const origin = options.current();
  let query: HTMLInputElement | null = null;
  let focused = false;
  const focusQuery = (input: HTMLInputElement | null) => {
    query = input;
    focusWhenDetached();
  };
  function focusWhenDetached() {
    if (focused || !query?.isConnected || query.ownerDocument === options.toolbar.ownerDocument) return;
    query.focus({ preventScroll: true });
    focused = query.ownerDocument.activeElement === query;
  }
  let previous: string | undefined;
  function refresh() {
    const projection = projectForestDiscovery(options.session());
    const current = projection.currentFile(origin);
    const scopes: [string, string][] = [["", "All forest"]];
    if (projection.files.some(file => file.id === current)) scopes.push(["current", "Current file"]);
    for (const file of projection.files) scopes.push([file.id, resourcePathLabel(file.path)]);
    const revision = JSON.stringify([current, projection.files, projection.entries.map(({ tree, chats, unavailable }) =>
      [tree.id, tree.title, chats, unavailable])]);
    if (revision === previous) return;
    previous = revision;
    surface.render(<Search options={options} visit={visit} current={current} scopes={scopes} revision={revision} focusQuery={focusQuery} />);
  }
  refresh();
  return {
    refresh,
    onShow() { surface.refresh(); focusWhenDetached(); },
    dispose: surface.dispose,
  };
}
