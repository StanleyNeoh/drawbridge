export interface WebResult { title: string; url: string; excerpt: string }
export type WebSearch = (query: string, signal: AbortSignal) => Promise<WebResult[]>;
export const searchWikipedia: WebSearch = async (query, signal) => {
  const url = new URL("https://en.wikipedia.org/w/api.php");
  url.search = new URLSearchParams({ action: "query", format: "json", list: "search", srsearch: query, srlimit: "4", srprop: "snippet" }).toString();
  const response = await fetch(url, { redirect: "error", signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]), headers: { "User-Agent": "DrawbridgeResearchDesktop/0.1 (MediaWiki search)" } });
  if (!response.ok) throw new Error("Wikipedia search unavailable");
  const data = await response.json() as { query?: { search?: { pageid: number; title: string; snippet: string }[] } };
  if (!Array.isArray(data.query?.search)) throw new Error("Wikipedia search unavailable");
  return data.query.search.filter(item => Number.isSafeInteger(item.pageid) && item.pageid > 0 && typeof item.title === "string" && typeof item.snippet === "string")
    .map(item => ({ title: item.title, url: "https://en.wikipedia.org/?curid=" + item.pageid, excerpt: item.snippet.replace(/<[^>]*>/g, "").replaceAll("&quot;", '"').replaceAll("&amp;", "&").slice(0, 1600) }));
};
