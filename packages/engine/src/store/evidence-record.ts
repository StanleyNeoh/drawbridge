import { z } from "zod";
import { parseDocumentRevision, parseUuid, type EvidenceHistory, type PassageAnchorV1 } from "../shared/forest-contracts";

const status = z.enum(["dispatched", "completed", "failed"]);
const strings = z.array(z.string());
const page = z.object({ url: z.string(), title: z.string(), snippet: z.string().optional(), imageUrl: z.string().optional() });
const activity = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("search"), status, queries: strings, hits: z.array(page), imageSearch: z.literal(true).optional() }),
  z.object({ kind: z.enum(["open", "find"]), status, page, pattern: z.string().optional() }),
]);
const range = z.object({ from: z.int().nonnegative(), to: z.int().nonnegative() }).refine(range => range.to > range.from);

function checked<T>(parse: (value: unknown) => T) {
  return z.custom<T>(value => {
    try { parse(value); return true; }
    catch { return false; }
  });
}

export function evidenceRecord(parseAnchor: (value: unknown) => PassageAnchorV1) {
  const anchor = checked(parseAnchor);
  const sources = z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("local"), id: z.string(), anchor: anchor.refine(value => "source" in value),
      lines: z.tuple([z.int(), z.int()]).optional(), excerpt: z.string().optional() }),
    z.object({ kind: z.literal("chat"), id: z.string(), anchor: anchor.refine(value => value.kind === "chat-text"),
      title: z.string(), excerpt: z.string() }),
    z.object({ kind: z.literal("unavailable"), id: z.string(), title: z.string(), excerpt: z.string(),
      resourceId: checked(parseUuid).optional(), revision: checked(parseDocumentRevision).optional() }),
    z.object({ kind: z.literal("web"), id: z.string(), title: z.string(), url: z.string(), excerpt: z.string(),
      reportedQuote: z.string().optional(), section: z.string().optional() }),
  ]);
  return z.object({
    sources: z.array(sources), skipped: strings, searches: z.array(z.object({ query: z.string(), status })),
    citations: z.array(z.object({ claim: range, evidenceIds: strings })), webActivity: z.array(activity).optional(),
    toolActivity: z.array(z.object({ label: z.string(), status: z.enum(["completed", "skipped", "failed"]) })).optional(),
  }) satisfies z.ZodType<EvidenceHistory>;
}
