import type { EvidenceHistory, EvidenceSource } from "../../shared/forest-contracts";
import { button, element } from "../workbench/elements";
import "./controls.css";

export interface ResearchControls {
  openSource(source: EvidenceSource, chat: string, attempt: string): Promise<void>;
}

export function evidenceView(history: EvidenceHistory, answer: string, open: (source: EvidenceSource) => void) {
  const detail = element("details", "wb-research");
  detail.append(element("summary", undefined, "Evidence and search history"));
  const title = (source: EvidenceSource) => source.kind === "web" ? source.title : source.anchor.source.relativePath +
    (source.anchor.kind === "markdown-text" ? source.lines ? " · lines " + source.lines.join("–") : "" : " · p. " + (source.anchor.pageIndex + 1));
  const sources = Array.isArray(history.sources) ? history.sources.filter(s => s && (s.kind === "web" || s.kind === "local" && s.anchor?.source)) : [];
  for (const citation of Array.isArray(history.citations) ? history.citations : []) {
    if (!citation?.claim || !Array.isArray(citation.evidenceIds) || citation.claim.from < 0 || citation.claim.to > answer.length || citation.claim.to <= citation.claim.from) continue;
    const matches = citation.evidenceIds.map(id => sources.find(source => source.id === id));
    if (!matches.length || matches.some(source => !source)) continue;
    const claim = element("p", undefined, "“" + answer.slice(citation.claim.from, citation.claim.to) + "” ");
    for (const source of matches) claim.append(button(title(source!), () => open(source!)));
    detail.append(claim);
  }
  for (const source of sources) {
    detail.append(button(title(source), () => open(source)));
    if (source.kind === "local" && source.excerpt) detail.append(element("blockquote", "wb-chat-excerpt", source.excerpt));
  }
  for (const search of Array.isArray(history.searches) ? history.searches : []) detail.append(element("p", undefined, search.status + " · " + search.query));
  for (const skipped of Array.isArray(history.skipped) ? history.skipped : []) detail.append(element("p", undefined, "Skipped · " + skipped));
  return detail;
}
