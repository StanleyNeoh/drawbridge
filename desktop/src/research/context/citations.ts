import type { EvidenceHistory } from "../../shared/forest-contracts";

export function validatedCitations(answer: string, citations: EvidenceHistory["citations"], history: EvidenceHistory) {
  const known = new Set(history.sources.map(item => item.id));
  return (Array.isArray(citations) ? citations : []).filter(item => item?.claim && Number.isSafeInteger(item.claim.from) &&
    Number.isSafeInteger(item.claim.to) && item.claim.from >= 0 && item.claim.to > item.claim.from && item.claim.to <= answer.length &&
    Array.isArray(item.evidenceIds) && item.evidenceIds.length > 0 && item.evidenceIds.every(id => known.has(id)));
}
