import { z } from "zod";
import { fetchWebInput, researchWebUrl, searchWebInput, type WebResearchHit } from "../shared/web-research";
import type { DeepSeekTransport } from "./deepseek";

const api = "https://api.deepseek.com/v1/tools/";
const responseLimit = 8 * 1024 * 1024;
const searchReply = z.object({
  results: z.array(z.object({
    url: researchWebUrl, title: z.string(), snippet: z.string(), summary: z.string(),
    site_name: z.string().nullish(), date: z.string().nullish(),
  })).max(50),
});
const fetchReply = z.object({ title: z.string(), content: z.string() });
const statusErrors: Partial<Record<number, string>> = {
  400: "DeepSeek rejected the query or URL.",
  401: "DeepSeek did not accept the configured API key.",
  402: "The DeepSeek account has insufficient balance.",
  403: "DeepSeek refused to fetch this URL.",
  404: "DeepSeek could not retrieve page content from this URL.",
  408: "DeepSeek's web request timed out.",
  413: "The web request is too large.",
  429: "DeepSeek's web request limit was reached. Try again later.",
  504: "DeepSeek's web request timed out.",
};

async function readBody(response: Response, signal: AbortSignal): Promise<unknown> {
  const reader = response.body?.getReader();
  if (!reader) throw new Error("DeepSeek returned an empty response.");
  const decoder = new TextDecoder();
  let bytes = 0;
  let text = "";
  try {
    while (true) {
      signal.throwIfAborted();
      const chunk = await reader.read();
      if (chunk.done) break;
      bytes += chunk.value.length;
      if (bytes > responseLimit) throw new Error("DeepSeek returned more than 8 MiB of web research data.");
      text += decoder.decode(chunk.value, { stream: true });
    }
  } catch (error) {
    await reader.cancel().catch(() => undefined);
    throw error;
  } finally { reader.releaseLock(); }
  try { return JSON.parse(text + decoder.decode()) as unknown; }
  catch { throw new Error("DeepSeek returned invalid web research data."); }
}

export function deepSeekWebResearch(transport: DeepSeekTransport,
  credential: (revision: unknown) => { key: string; signal: AbortSignal }) {
  async function request<T>(
    kind: "search" | "fetch", revision: unknown, body: object, schema: z.ZodType<T>, caller: AbortSignal,
  ) {
    caller.throwIfAborted();
    const account = credential(revision);
    const deadline = AbortSignal.timeout(60_000);
    const signal = AbortSignal.any([account.signal, caller, deadline]);
    function check() {
      account.signal.throwIfAborted();
      caller.throwIfAborted();
      if (deadline.aborted) throw new Error("DeepSeek's web request timed out.");
    }
    let response;
    try {
      response = await transport(api + kind, {
        method: "POST", redirect: "error", signal,
        headers: { Authorization: "Bearer " + account.key, "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
    } catch {
      check();
      throw new Error("Could not connect to DeepSeek web research.");
    }
    check();
    if (!response.ok) {
      void response.body?.cancel().catch(() => undefined);
      throw new Error(statusErrors[response.status] ?? "DeepSeek web research is unavailable.");
    }
    const data = await readBody(response, signal).catch(error => { check(); throw error; });
    check();
    const parsed = schema.safeParse(data);
    if (!parsed.success) throw new Error("DeepSeek returned invalid web research data.");
    return parsed.data;
  }
  return {
    async search(revision: unknown, value: unknown, signal: AbortSignal): Promise<WebResearchHit[]> {
      const query = searchWebInput.safeParse(value);
      if (!query.success) throw new Error("Enter a query of 1 to 128 characters and request at most 50 results.");
      const reply = await request("search", revision, { ...query.data, need_content: false }, searchReply, signal);
      return reply.results.map(hit => ({
        title: hit.title, url: hit.url, snippet: hit.snippet, summary: hit.summary,
        ...(hit.site_name && { site: hit.site_name }), ...(hit.date && { date: hit.date }),
      }));
    },
    async fetch(revision: unknown, value: unknown, signal: AbortSignal) {
      const page = fetchWebInput.safeParse(value);
      if (!page.success) throw new Error("Enter an HTTP or HTTPS URL without credentials.");
      const reply = await request("fetch", revision, page.data, fetchReply, signal);
      return { title: reply.title, markdown: reply.content };
    },
  };
}
