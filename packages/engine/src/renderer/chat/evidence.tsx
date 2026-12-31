import { Badge, Button, MessageBar, MessageBarBody } from "@fluentui/react-components";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { FileTextIcon, GlobeIcon, SearchIcon, TriangleAlertIcon } from "lucide-react";
import { visiblePassageText, type EvidenceHistory, type EvidenceSource } from "../../shared/forest-contracts";
import { element } from "../workbench/elements";
import { workbenchPanel } from "../workbench/workbench-panel";
import type { InlineCitations } from "./inline-citations";
import "./controls.css";

export interface ResearchControls {
  openSource(source: EvidenceSource, chat: string, attempt: string): Promise<void>;
  openImage(url: string, chat: string, attempt: string): Promise<void>;
}

function sourceTitle(source: EvidenceSource) {
  return source.kind === "local" ? source.anchor.source.relativePath : source.title;
}

function sourceLocation(source: EvidenceSource) {
  if (source.kind === "local") {
    if (source.anchor.kind === "markdown-text") return source.lines ? "Lines " + source.lines.join("–") : "Markdown";
    if (source.anchor.kind === "image-region") return "Image region";
    return `Page ${source.anchor.pageIndex + 1}${source.anchor.kind === "pdf-region" ? " · Image region" : ""}`;
  }
  if (source.kind === "web") return source.url;
  return source.kind === "chat" ? "Conversation passage" : "Saved quote";
}

function sourceExcerpt(source: EvidenceSource) {
  if (source.kind === "web") return source.reportedQuote ?? source.excerpt;
  return source.excerpt ?? (source.kind === "local" && "text" in source.anchor ? visiblePassageText(source.anchor.text) : "");
}

function orderedEvidence(history: EvidenceHistory, text: string) {
  const sources = new Map((Array.isArray(history.sources) ? history.sources : []).filter(source => source?.id)
    .map(source => [source.id, source]));
  const claims = new Map<string, { from: number; to: number; sources: Set<EvidenceSource> }>();
  for (const entry of Array.isArray(history.citations) ? history.citations : []) {
    const from = entry?.claim?.from, to = entry?.claim?.to;
    if (!Number.isSafeInteger(from) || !Number.isSafeInteger(to) || from < 0 || to <= from || to > text.length || !Array.isArray(entry.evidenceIds)) continue;
    const key = `${from}:${to}`;
    const claim = claims.get(key) ?? { from, to, sources: new Set<EvidenceSource>() };
    for (const id of entry.evidenceIds) {
      const source = sources.get(id);
      if (source) claim.sources.add(source);
    }
    if (claim.sources.size) claims.set(key, claim);
  }
  return [...claims.values()].sort((a, b) => a.to - b.to || a.from - b.from);
}

const statusLabels = { dispatched: "In progress", completed: "Completed", skipped: "Skipped", failed: "Failed" };
const statusColors = { dispatched: "informative", completed: "success", skipped: "subtle", failed: "danger" } as const;

export function ResearchActivity({ history, openImage }: { history?: EvidenceHistory; openImage?: (url: string) => Promise<void> }) {
  const [error, setError] = useState("");
  if (!history || ![history.webActivity, history.searches, history.skipped, history.toolActivity].some(items => items?.length)) return null;
  const web = history.webActivity?.map(item => item.kind === "search" ? {
    title: item.imageSearch ? "Image search" : "Web search", detail: item.queries.join(", "),
    status: item.status, Icon: SearchIcon, hits: item.hits, url: undefined,
  } : {
    title: item.kind === "find" ? "Find in page" : "Open page",
    detail: item.pattern ? item.page.title + " · " + item.pattern : item.page.title,
    status: item.status, Icon: GlobeIcon, url: item.page.url, hits: undefined,
  });
  const rows = [
    ...(web?.length ? web : (history.searches ?? []).map(item => ({
      title: "Web search", detail: item.query, status: item.status, Icon: SearchIcon, hits: undefined, url: undefined,
    }))),
    ...(history.toolActivity ?? []).map(item => ({
      title: "Tool action", detail: item.label, status: item.status, Icon: FileTextIcon, hits: undefined, url: undefined,
    })),
    ...(history.skipped ?? []).map(detail => ({
      title: "Context", detail, status: "skipped" as const, Icon: TriangleAlertIcon, hits: undefined, url: undefined,
    })),
  ];
  return <details className="wb-research-activity">
    <summary>Activity <span>{rows.length}</span></summary>
    <ul className="wb-activity-entries">
      {rows.map(({ title, detail, status, Icon, hits, url }, index) => <li key={index} className="wb-activity-entry">
        <Icon aria-hidden="true" size={16} />
        <div className="wb-activity-entry-content">
          <div className="wb-activity-entry-head">
            <strong>{title}</strong>
            <Badge appearance="tint" color={statusColors[status]} shape="rounded">{statusLabels[status]}</Badge>
          </div>
          {detail && <p>{detail}</p>}
          {url && detail !== url && <p className="wb-activity-url">{url}</p>}
          {hits && <details className="wb-activity-hits">
            <summary>{hits.length} {hits.length === 1 ? "result" : "results"}</summary>
            <ul>{hits.map((hit, hitIndex) => <li key={hitIndex}>
              {hit.title}
              {title === "Image search" && hit.imageUrl && openImage && <Button appearance="subtle" size="small" type="button"
                aria-label={`Open image for ${hit.title}`} onClick={() => {
                  setError("");
                  void openImage(hit.imageUrl!).catch(() => setError("Could not open image."));
                }}>Open image</Button>}
            </li>)}</ul>
          </details>}
        </div>
      </li>)}
    </ul>
    {error ? <MessageBar intent="error"><MessageBarBody>{error}</MessageBarBody></MessageBar> : null}
  </details>;
}

function showEvidence(root: HTMLElement, sources: EvidenceSource[], openSource: (source: EvidenceSource) => Promise<void>,
  failure?: string) {
  const panel = workbenchPanel(root, { title: failure ?? "Citation evidence", className: "wb-citation-window", docked: true });
  const content = element("div", "wb-citation-content");
  const status = element("p", "wb-citation-status");
  status.setAttribute("role", "status");

  if (failure) {
    const [source] = sources;
    content.append(element("h3", undefined, sourceTitle(source)));
    const excerpt = sourceExcerpt(source);
    if (excerpt) content.append(element("blockquote", undefined, excerpt));
  } else {
    const table = element("table");
    const header = table.createTHead().insertRow();
    for (const label of ["Source", "Location", "Evidence"]) {
      const heading = element("th", undefined, label);
      heading.scope = "col";
      header.append(heading);
    }
    const entries = table.createTBody();
    for (const source of sources) {
      const row = entries.insertRow();
      const activate = element("button", "wb-source-link", sourceTitle(source));
      activate.type = "button";
      if (source.kind === "web") activate.dataset.iconTooltip = source.url;
      row.insertCell().append(activate);
      row.insertCell().textContent = sourceLocation(source);
      row.insertCell().textContent = sourceExcerpt(source);
      row.addEventListener("click", async () => {
        if (activate.disabled) return;
        activate.disabled = true;
        status.textContent = "";
        try {
          await openSource(source);
          panel.close();
        } catch {
          status.textContent = source.kind === "web" ? "Could not open website" : "Exact location unavailable";
        } finally {
          activate.disabled = false;
        }
      });
    }
    content.append(table);
  }
  content.append(status);
  panel.content.append(content);
  panel.show();
  return panel.close;
}

export function AnswerEvidence({ history, text, renderAnswer, openSource, openImage }: {
  history: EvidenceHistory; text: string; renderAnswer(citations?: InlineCitations): ReactNode;
  openSource(source: EvidenceSource): Promise<void>;
  openImage(url: string): Promise<void>;
}) {
  const markers = useMemo(() => orderedEvidence(history, text), [history, text]);
  const inline = useMemo<InlineCitations | undefined>(() => markers.length ? { original: text, ends: markers.map(marker => marker.to),
    destinations: markers.map(({ sources }) => {
      if (sources.size > 1) {
        const web = [...sources].filter(source => source.kind === "web").length;
        return { kind: web === sources.size ? "web" : web ? "mixed" : "local" };
      }
      const [source] = sources;
      return source.kind === "web" ? { kind: "web", tooltip: source.url } : { kind: "local" };
    }),
  } : undefined, [markers, text]);
  const close = useRef<(() => void) | undefined>(undefined);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      close.current?.();
    };
  }, []);

  async function activate(index: number, trigger: HTMLElement) {
    const marker = markers[index];
    if (!marker) return;
    const sources = [...marker.sources];
    close.current?.();
    if (sources.length > 1) {
      close.current = showEvidence(trigger, sources, openSource);
      return;
    }
    const [source] = sources;
    try { await openSource(source); }
    catch {
      if (alive.current && trigger.isConnected)
        close.current = showEvidence(trigger, sources, openSource,
          source.kind === "web" ? "Could not open website" : "Exact location unavailable");
    }
  }

  return <div className="wb-evidence-container">
    <div className="wb-cited-answer" onClick={event => {
      const trigger = event.target instanceof Element ? event.target.closest<HTMLElement>("button[data-citation-index]") : null;
      if (trigger) void activate(Number(trigger.dataset.citationIndex), trigger);
    }}>{renderAnswer(inline)}</div>
    <ResearchActivity history={history} openImage={openImage} />
  </div>;
}
