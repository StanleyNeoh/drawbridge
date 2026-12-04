import { webUrl, type EvidenceHistory, type EvidenceSource, type WebActivity, type WebPage, type WebToolStatus } from "../shared/forest-contracts";
import type { HostedContinuation } from "../shared/provider-contracts";
import { parseHostedResearchResponse } from "../research/prompts/research-reply";
import type { ToolName } from "../shared/tools";
import { webSearch } from "../shared/tools/web-search";

type Obj = Record<string, unknown>;
const object = (value: unknown): Obj => value !== null && typeof value === "object" ? value as Obj : {};
const array = (value: unknown): unknown[] => Array.isArray(value) ? value : [];
const string = (value: unknown): string | undefined => typeof value === "string" && value.trim() ? value : undefined;

export function hostedConfiguration(model: string) {
  if (model === "deepseek-flash" || model === "deepseek-v4-pro") return webSearch.configurations[model];
  throw new Error("Unsupported hosted search model");
}

function page(value: unknown, fallback?: unknown): WebPage | undefined {
  const fields = object(value);
  const url = fields.url ?? fallback;
  if (!webUrl(url)) return;
  const snippet = string(fields.snippet);
  return { url, title: string(fields.title) ?? url, ...(snippet ? { snippet } : {}) };
}

function status(value: unknown): WebToolStatus {
  if (value === "completed" || value === "failed") return value;
  if (value === "cancelled" || value === "incomplete") return "failed";
  return "dispatched";
}

function readActivity(items: unknown[]): WebActivity[] {
  const activity: WebActivity[] = [];
  for (const item of items) {
    const call = object(item);
    const action = object(call.action);
    const state = status(call.status);
    if (action.type === "search") {
      const queries = [...new Set([...array(action.queries).map(string), string(action.query)].filter((query): query is string => !!query))];
      const hits = array(call.sources ?? action.sources).map(hit => page(hit)).filter((hit): hit is WebPage => !!hit);
      activity.push({ kind: "search", status: state, queries, hits });
    } else if (action.type === "open_page" || action.type === "read_link" || action.type === "find_in_page") {
      const opened = page(call.page, action.url);
      if (!opened) continue;
      const pattern = string(action.pattern);
      activity.push({ kind: action.type === "find_in_page" ? "find" : "open", status: state, page: opened, ...(pattern ? { pattern } : {}) });
    }
  }
  return activity;
}

export function hostedAnswer(data: unknown, endpoint: ReturnType<typeof hostedConfiguration>["endpoint"]) {
  const body = object(data);
  const output = array(body.output).map(object);
  const choice = object(array(body.choices)[0]);
  const message = object(choice.message);
  const responses = endpoint === "responses";
  if (responses ? body.status !== "completed" : choice.finish_reason !== "stop") throw new Error("Incomplete hosted answer");
  const parts = responses ? output.filter(item => item.type === "message" && item.role === "assistant")
    .flatMap(item => array(item.content).map(object)).filter(item => item.type === "output_text")
    : [{ text: message.content, annotations: message.annotations }];
  const activity = readActivity(responses ? output.filter(item => item.type === "web_search_call")
    : array(message.server_tool_calls).flatMap(step => array(object(step).calls)));
  const pages = new Map<string, WebPage>();
  for (const item of activity) {
    if (item.kind === "search") for (const hit of item.hits) pages.set(hit.url, hit);
    else if (item.status === "completed") pages.set(item.page.url, item.page);
  }
  const sources: Extract<EvidenceSource, { kind: "web" }>[] = [];
  const sourcesByUrl = new Map<string, typeof sources[number]>();
  const citations: EvidenceHistory["citations"] = [];
  let text = "";
  for (const part of parts) {
    if (typeof part.text !== "string") continue;
    const base = text.length;
    const offsets = [0];
    for (const point of part.text) offsets.push(offsets.at(-1)! + point.length);
    text += part.text;
    for (const item of array(part.annotations).map(object)) {
      if (item.type !== "url_citation") continue;
      const citation = responses ? item : object(item.url_citation);
      if (!webUrl(citation.url)) continue;
      const url = citation.url;
      const match = pages.get(url);
      let source = sourcesByUrl.get(url);
      if (!source) {
        source = { id: "web-" + (sources.length + 1), kind: "web", url, title: string(citation.title) || match?.title || url, excerpt: match?.snippet ?? "" };
        sourcesByUrl.set(url, source);
        sources.push(source);
      }
      const quote = string(citation.source_quote ?? citation.quote);
      const section = string(citation.section_heading ?? citation.section);
      if (quote && !source.reportedQuote) source.reportedQuote = quote;
      if (section && !source.section) source.section = section;
      const { start_index: start, end_index: end } = citation;
      if (typeof start === "number" && typeof end === "number" && Number.isInteger(start) && Number.isInteger(end) && start >= 0 && end > start && end < offsets.length) {
        citations.push({ claim: { from: base + offsets[start], to: base + offsets[end] }, evidenceIds: [source.id] });
      }
    }
  }
  if (!text.trim()) throw new Error("Empty hosted answer");
  const searches = activity.flatMap(item => item.kind === "search" ? item.queries.map(query => ({ query, status: item.status })) : []);
  return { text, citations, web: { sources, searches, activity } };
}

export function hostedResearchAnswer(data: unknown, endpoint: HostedContinuation["endpoint"], imageIds: ReadonlySet<string>, tools?: readonly ToolName[]) {
  const answer = hostedAnswer(data, endpoint);
  const research = parseHostedResearchResponse(answer.text, imageIds, tools);
  const text = research.answerMarkdown;
  const citations = answer.citations.filter(item => item.claim.to <= text.length);
  const ids = new Set(citations.flatMap(item => item.evidenceIds));
  const sources = answer.web.sources.filter(source => ids.has(source.id));
  const body = object(data);
  const message = object(object(array(body.choices)[0]).message);
  const hostedContinuation = research.toolCalls.length ? {
    endpoint,
    items: endpoint === "responses" ? array(body.output).map(object) : [{
      role: "assistant",
      content: answer.text,
      ...(Array.isArray(message.server_tool_calls) ? { server_tool_calls: message.server_tool_calls } : {}),
    }],
  } : undefined;
  return { text, citations, research, hostedContinuation, web: { ...answer.web, sources } };
}
