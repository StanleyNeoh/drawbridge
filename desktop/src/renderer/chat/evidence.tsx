import { useId, useMemo, useRef, useState, type ReactNode } from "react";
import type { EvidenceHistory, EvidenceSource, ResearchDecision, ResearchPrompt } from "../../shared/forest-contracts";
import type { InlineCitations } from "./inline-citations";
import "./controls.css";

export interface ResearchControls {
  openSource(source: EvidenceSource, chat: string, attempt: string): Promise<void>;
  prompts?(): ResearchPrompt[];
  decide?(prompt: string, decision: ResearchDecision): Promise<void>;
}

function sourceTitle(source: EvidenceSource) {
  return source.kind === "local" ? source.anchor.source.relativePath : source.title;
}

function sourceLocation(source: EvidenceSource) {
  if (source.kind === "local") {
    if (source.anchor.kind === "markdown-text") return source.lines ? "Lines " + source.lines.join("–") : "Markdown";
    return `Page ${source.anchor.pageIndex + 1}${source.anchor.kind === "pdf-region" ? " · Image region" : ""}`;
  }
  if (source.kind === "web") {
    try { return new URL(source.url).hostname; } catch { return source.url; }
  }
  return source.kind === "chat" ? "Conversation passage" : "Saved quote";
}

function sourceGroup(source: EvidenceSource) {
  if (source.kind === "local") return `file:${source.anchor.source.resourceId}`;
  if (source.kind === "chat") return `chat:${source.anchor.chatId}`;
  if (source.kind === "web") return `web:${source.url}`;
  return source.resourceId ? `file:${source.resourceId}` : source.id;
}

function orderedEvidence(history: EvidenceHistory, text: string) {
  const sources = new Map((Array.isArray(history.sources) ? history.sources : []).filter(source => source?.id)
    .map(source => [source.id, source]));
  const claims = new Map<string, { from: number; to: number; sources: Set<string> }>();
  for (const entry of Array.isArray(history.citations) ? history.citations : []) {
    const from = entry?.claim?.from, to = entry?.claim?.to;
    if (!Number.isSafeInteger(from) || !Number.isSafeInteger(to) || from < 0 || to <= from || to > text.length || !Array.isArray(entry.evidenceIds)) continue;
    const key = `${from}:${to}`;
    const claim = claims.get(key) ?? { from, to, sources: new Set<string>() };
    for (const id of entry.evidenceIds) if (sources.has(id)) claim.sources.add(id);
    if (claim.sources.size) claims.set(key, claim);
  }
  const markers = [...claims.values()].sort((a, b) => a.to - b.to || a.from - b.from);
  const order = new Set([...markers.flatMap(claim => [...claim.sources]), ...sources.keys()]);
  return { markers, sources, ordered: [...order].map(id => sources.get(id)!) };
}

export function ResearchActivity({ history }: { history?: EvidenceHistory }) {
  if (!history || ![history.webActivity, history.searches, history.skipped, history.toolActivity].some(items => items?.length)) return null;
  return <details className="wb-research-activity">
    <summary>Activity</summary>
    <ul>
      {history.webActivity?.length ? history.webActivity.map((item, index) => <li key={index}>
        {item.kind === "search" ? <>
          <span>{item.queries.join(", ") || "Web search"} · {item.status} · {item.hits.length} search hits</span>
          {!!item.hits.length && <ul>{item.hits.map((hit, hitIndex) => <li key={`${hit.url}:${hitIndex}`}>{hit.title}</li>)}</ul>}
        </> : <span>{item.kind === "find" ? "Find in page" : item.status === "completed" ? "Opened page" : "Page open"} · {item.page.title} · {item.status}</span>}
      </li>) : (history.searches ?? []).map((search, index) => <li key={`search-${index}`}>{search.query} · {search.status}</li>)}
      {(history.toolActivity ?? []).map((tool, index) => <li key={`tool-${index}`}>{tool.label} · {tool.status}</li>)}
      {(history.skipped ?? []).map((item, index) => <li key={`skipped-${index}`}>Skipped · {item}</li>)}
    </ul>
  </details>;
}

export function AnswerEvidence({ history, text, renderAnswer, openSource }: {
  history: EvidenceHistory; text: string; renderAnswer(citations?: InlineCitations): ReactNode;
  openSource(source: EvidenceSource): Promise<void>;
}) {
  const panelId = useId();
  const evidence = useMemo(() => orderedEvidence(history, text), [history, text]);
  const inline = useMemo(() => evidence.markers.length ? { original: text, ends: evidence.markers.map(marker => marker.to), panelId } : undefined,
    [evidence, panelId, text]);
  const [selected, setSelected] = useState<string[]>([]);
  const [showAll, setShowAll] = useState(false);
  const [pinned, setPinned] = useState(false);
  const [query, setQuery] = useState("");
  const [unavailable, setUnavailable] = useState<Record<string, string>>({});
  const detail = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLElement | null>(null);
  const filters = query.trim().toLowerCase();
  const visible = showAll ? evidence.ordered.filter(source => (sourceTitle(source) + " " + sourceLocation(source)).toLowerCase().includes(filters))
    : evidence.ordered.slice(0, 5);
  const groups = new Map<string, EvidenceSource[]>();
  for (const source of visible) {
    const key = sourceGroup(source);
    const group = groups.get(key) ?? [];
    group.push(source);
    groups.set(key, group);
  }

  function select(ids: string[], from: HTMLElement) {
    trigger.current = from;
    setSelected(ids);
    requestAnimationFrame(() => { detail.current?.scrollIntoView({ block: "nearest" }); detail.current?.focus({ preventScroll: true }); });
  }

  function closeDetails() {
    setSelected([]);
    trigger.current?.focus({ preventScroll: true });
  }

  async function jump(source: EvidenceSource) {
    try { await openSource(source); }
    catch { setUnavailable(current => ({ ...current, [source.id]: source.kind === "web" ? "Could not open website" : "Exact location unavailable" })); }
  }

  return <div className="wb-evidence-container">
    <div className="wb-evidence-layout" data-pinned={pinned || undefined}>
      <div className="wb-cited-answer" onClick={event => {
        const button = event.target instanceof Element ? event.target.closest<HTMLElement>("button[data-citation-index]") : null;
        const marker = button && evidence.markers[Number(button.dataset.citationIndex)];
        if (marker && button) select([...marker.sources], button);
      }}>{renderAnswer(inline)}</div>
      {!!evidence.ordered.length && <aside className="wb-evidence-sources" id={panelId} aria-label="Sources">
        <header>
          <h3>Sources</h3>
          <button type="button" className="wb-pin-sources" aria-pressed={pinned} onClick={() => setPinned(value => !value)}>
            {pinned ? "Unpin sources" : "Pin sources"}
          </button>
        </header>
        {showAll && <input type="search" aria-label="Filter sources" placeholder="Filter by title or domain" value={query} onChange={event => setQuery(event.target.value)} />}
        <ul className="wb-source-groups">
          {[...groups].map(([key, group]) => <li key={key}>
            <span>{sourceTitle(group[0])}</span>
            {group.map(source => <button key={source.id} type="button" aria-pressed={selected.includes(source.id)}
              aria-label={sourceTitle(source) + " · " + sourceLocation(source)}
              onClick={event => select([source.id], event.currentTarget)}>{sourceLocation(source)}</button>)}
          </li>)}
        </ul>
        {!groups.size && <p>No matching sources</p>}
        {evidence.ordered.length > 5 && <button type="button" onClick={() => setShowAll(value => !value)}>{showAll ? "Show first five" : "Show all"}</button>}
        {!!selected.length && <div className="wb-citation-detail" ref={detail} tabIndex={-1} role="region" aria-label="Citation details"
          onKeyDown={event => { if (event.key === "Escape") { event.preventDefault(); closeDetails(); } }}>
          <button type="button" className="wb-close-citation" onClick={closeDetails}>Close details</button>
          {selected.map(id => {
            const source = evidence.sources.get(id);
            if (!source) return null;
            const excerpt = source.kind === "web" ? source.reportedQuote ?? source.excerpt : source.excerpt ??
              (source.kind === "local" && "text" in source.anchor ? source.anchor.text.visibleQuote ?? source.anchor.text.quote : undefined);
            const failure = unavailable[id] ?? (source.kind === "unavailable" ? "Exact location unavailable" : undefined);
            return <section key={id}>
              <h4>{sourceTitle(source)}</h4>
              <p>{sourceLocation(source)}</p>
              {source.kind === "web" && source.section && <p>Section reported by DeepSeek · {source.section}</p>}
              {source.kind === "web" && source.reportedQuote && <p>Quote reported by DeepSeek</p>}
              {excerpt && <blockquote>{excerpt}</blockquote>}
              {failure && <p role="status">{failure}</p>}
              {source.kind !== "unavailable" && !failure && <button type="button" className="wb-button" onClick={() => void jump(source)}>
                {source.kind === "web" ? "Open website" : "Jump to highlight"}
              </button>}
            </section>;
          })}
        </div>}
      </aside>}
    </div>
    <ResearchActivity history={history} />
  </div>;
}
