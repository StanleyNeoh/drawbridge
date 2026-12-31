import { webUrl, type EvidenceHistory, type EvidenceSource, type WebActivity, type WebPage, type WebToolStatus } from "../../../shared/forest-contracts";
import type { HostedContinuation } from "../../../shared/provider-contracts";
import { parseHostedResearchResponse } from "../../../research/prompts/research-reply";
import type { ConversationToolDefinition } from "../../../shared/tool-contracts";

type Obj = Record<string, unknown>;
const object = (value: unknown): Obj => value !== null && typeof value === "object" ? value as Obj : {};
const array = (value: unknown): unknown[] => Array.isArray(value) ? value : [];
const string = (value: unknown): string | undefined => typeof value === "string" && value.trim() ? value : undefined;

export const flashSearchTools = [{ type: "deepseek_web_search" }, { type: "deepseek_read_url" }] as const;

export function hostedConfiguration(model: string) {
  if (model === "deepseek-flash") return { endpoint: "chat/completions", tools: flashSearchTools } as const;
  if (model === "deepseek-v4-pro") return { endpoint: "responses", tools: [{ type: "web_search" }] } as const;
  throw new Error("Unsupported hosted search model");
}

function page(value: unknown, fallback?: unknown): WebPage | undefined {
  const fields = object(value);
  const url = fields.url ?? fallback;
  if (!webUrl(url)) return;
  const snippet = string(fields.snippet);
  return { url, title: string(fields.title) ?? url, ...(snippet ? { snippet } : {}),
    ...(webUrl(fields.image_url) && { imageUrl: fields.image_url }) };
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
      activity.push({ kind: "search", status: state, queries, hits,
        ...((call.kind === "image_search" || call.kind === "deep_image_search") && { imageSearch: true }) });
    } else if (action.type === "open_page" || action.type === "read_link" || action.type === "find_in_page") {
      const opened = page(call.page, action.url);
      if (!opened) continue;
      const pattern = string(action.pattern);
      activity.push({ kind: action.type === "find_in_page" ? "find" : "open", status: state, page: opened, ...(pattern ? { pattern } : {}) });
    }
  }
  return activity;
}

type OpenAIHostedEndpoint = ReturnType<typeof hostedConfiguration>["endpoint"];
type HostedPart = { text: unknown; citations: Obj[] };

function responsesTextParts(output: Obj[]) {
  return output.filter(item => item.type === "message" && item.role === "assistant")
    .flatMap(item => array(item.content).map(object)).filter(item => item.type === "output_text");
}

export function responsesAnswerText(data: unknown) {
  const body = object(data);
  if (body.status !== "completed") throw new Error("Incomplete Responses answer");
  return responsesTextParts(array(body.output).map(object)).map(part => part.text).filter((text): text is string => typeof text === "string").join("");
}

export function hostedAnswer(data: unknown, endpoint: OpenAIHostedEndpoint) {
  const body = object(data);
  const output = array(body.output).map(object);
  const choice = object(array(body.choices)[0]);
  const message = object(choice.message);
  const responses = endpoint === "responses";
  if (responses ? body.status !== "completed" : choice.finish_reason !== "stop") throw new Error("Incomplete hosted answer");
  const wireParts = responses ? responsesTextParts(output)
    : [{ text: message.content, annotations: message.annotations }];
  const parts = wireParts.map(part => ({
    text: part.text, citations: array(part.annotations).map(object).filter(item => item.type === "url_citation")
      .map(item => responses ? item : object(item.url_citation)),
  }));
  const activity = readActivity(responses ? output.filter(item => item.type === "web_search_call")
    : array(message.server_tool_calls).flatMap(step => array(object(step).calls)));
  return summarize(parts, activity);
}

function summarize(parts: HostedPart[], activity: WebActivity[]) {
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
    for (const citation of part.citations) {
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

function parseResearch(answer: ReturnType<typeof summarize>, imageIds: ReadonlySet<string>, tools?: readonly string[],
  definitions?: readonly ConversationToolDefinition[]) {
  const research = parseHostedResearchResponse(answer.text, imageIds, tools, definitions);
  const text = research.answerMarkdown;
  const citations = answer.citations.filter(item => item.claim.to <= text.length);
  const ids = new Set(citations.flatMap(item => item.evidenceIds));
  const sources = answer.web.sources.filter(source => ids.has(source.id));
  return { text, citations, research, web: { ...answer.web, sources } };
}

export function hostedResearchAnswer(data: unknown, endpoint: OpenAIHostedEndpoint, model: string,
  imageIds: ReadonlySet<string>, tools?: readonly string[], definitions?: readonly ConversationToolDefinition[]) {
  const answer = hostedAnswer(data, endpoint);
  const result = parseResearch(answer, imageIds, tools, definitions);
  const body = object(data);
  const message = object(object(array(body.choices)[0]).message);
  const hostedContinuation: HostedContinuation | undefined = result.research.toolCalls.length ? {
    endpoint, model,
    items: endpoint === "responses" ? array(body.output).map(object) : [{
      role: "assistant",
      content: answer.text,
      ...(Array.isArray(message.server_tool_calls) ? { server_tool_calls: message.server_tool_calls } : {}),
    }],
  } : undefined;
  return { ...result, hostedContinuation };
}

export function messagesWebActivity(blocks: Obj[]) {
  const results = new Map<string, Obj>();
  for (const block of blocks) {
    if ((block.type === "web_search_tool_result" || block.type === "web_fetch_tool_result") &&
        typeof block.tool_use_id === "string") results.set(block.tool_use_id, block);
  }
  return readActivity(blocks.flatMap(call => {
    if (call.type !== "server_tool_use" || typeof call.id !== "string" ||
        (call.name !== "deepseek_web_search" && call.name !== "deepseek_read_url")) return [];
    const input = object(call.input);
    const action = { type: input.action, queries: input.queries, url: input.url, pattern: input.pattern };
    const activity = { action, kind: call.kind };
    const result = results.get(call.id);
    const content = result?.content;
    if (!result) return [activity];
    if (action.type === "search" && result.type === "web_search_tool_result") {
      const sources = array(content).map(object);
      const failed = sources.some(source => source.type === "web_search_tool_result_error");
      return [{ ...activity, status: failed ? "failed" : "completed", sources }];
    }
    if (result.type === "web_fetch_tool_result") {
      const fetched = object(content);
      const document = object(fetched.content);
      return [{ ...activity, status: fetched.type === "web_fetch_result" ? "completed" : "failed",
        page: { url: fetched.url, title: document.title } }];
    }
    return [];
  }));
}

export function messagesResearchAnswer(content: Obj[], imageIds: ReadonlySet<string>, tools?: readonly string[],
  definitions?: readonly ConversationToolDefinition[]) {
  const parts = content.flatMap(block => {
    const text = block.text;
    if (block.type !== "text" || typeof text !== "string") return [];
    const citations = array(block.citations).map(object).flatMap(citation => {
      const citedText = citation.cited_text;
      if (citation.type !== "web_search_result_location" || typeof citedText !== "string" ||
          !citedText.trim() || !text.startsWith(citedText)) return [];
      return [{ url: citation.url, title: citation.title, start_index: 0, end_index: [...citedText].length }];
    });
    return [{ text, citations }];
  });
  const answer = parseResearch(summarize(parts, messagesWebActivity(content)), imageIds, tools, definitions);
  const hostedContinuation: HostedContinuation | undefined = answer.research.toolCalls.length ? {
    endpoint: "anthropic/v1/messages", model: "deepseek-flash", items: [{ role: "assistant", content }],
  } : undefined;
  return { ...answer, hostedContinuation };
}
