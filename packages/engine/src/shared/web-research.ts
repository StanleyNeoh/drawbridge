import { z } from "zod";
import { webUrl } from "./forest-contracts";

export const researchWebUrl = z.string().trim().max(8_192).refine(webUrl, "Enter a valid HTTP or HTTPS URL.");
const searchQuery = z.string().trim().refine(value => value.length > 0 && [...value].length <= 128, "Enter a query of 1 to 128 characters.");
const searchCount = z.int().min(1).max(50);
export const searchWebInput = z.strictObject({ query: searchQuery, count: searchCount.optional() });
export const fetchWebInput = z.strictObject({ url: researchWebUrl });
export const webResearchRequest = z.discriminatedUnion("kind", [
  searchWebInput.extend({ kind: z.literal("search") }),
  fetchWebInput.extend({ kind: z.literal("fetch"), searchId: z.uuid().optional() }),
]);

export const webResearchHit = z.object({
  url: researchWebUrl,
  title: z.string(),
  snippet: z.string(),
  summary: z.string(),
  site: z.string().optional(),
  date: z.string().optional(),
});

const metadata = z.object({ id: z.uuid(), version: z.literal(1), completedAt: z.iso.datetime() });
export const webResearchRecord = z.discriminatedUnion("kind", [
  metadata.extend({ kind: z.literal("search"), query: searchQuery, hits: z.array(webResearchHit).max(50) }),
  metadata.extend({
    kind: z.literal("fetch"), url: researchWebUrl, title: z.string(), markdown: z.string(),
    search: z.object({ id: z.uuid(), query: searchQuery }).optional(),
  }),
]);

export type WebResearchRequest = z.infer<typeof webResearchRequest>;
export type WebResearchRecord = z.infer<typeof webResearchRecord>;
export type WebResearchHit = z.infer<typeof webResearchHit>;
export type WebResearchSummary = Pick<WebResearchRecord, "id" | "kind" | "completedAt"> & { label: string };

export interface WebResearchApi {
  runWebResearch(session: string, revision: number, id: string, request: WebResearchRequest): Promise<WebResearchRecord>;
  cancelWebResearch(session: string, id: string): Promise<void>;
  listWebResearch(session: string): Promise<WebResearchSummary[]>;
  readWebResearch(session: string, id: string): Promise<WebResearchRecord>;
  openWebResearchSource(session: string, id: string, url: string): Promise<void>;
}
