const endpoint = "https://api.deepseek.com/v1/tools/search";

function validQuery(query) {
  return typeof query === "string" && Boolean(query.trim()) && Array.from(query).length <= 128;
}

function webUrl(value) {
  if (typeof value !== "string") return false;
  try {
    const url = new URL(value);
    return (url.protocol === "https:" || url.protocol === "http:") && !url.username && !url.password;
  } catch { return false; }
}

async function searchDeepSeek(query, { apiKey, signal, fetchImpl = fetch }) {
  if (!validQuery(query)) throw new Error("Enter a search query of 1 to 128 characters.");
  if (!apiKey?.trim()) throw new Error("Set your DeepSeek API key to search the web.");
  const timeout = AbortSignal.timeout(20000);
  const requestSignal = signal ? AbortSignal.any([signal, timeout]) : timeout;
  let response, result;
  try {
    requestSignal.throwIfAborted();
    response = await fetchImpl(endpoint, {
      method: "POST", redirect: "error", signal: requestSignal,
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + apiKey.trim() },
      body: JSON.stringify({ query, count: 5, need_content: false })
    });
    if (response.ok) result = await response.json();
  } catch {
    if (signal?.aborted) throw new Error("Web search cancelled.");
    throw new Error(timeout.aborted ? "DeepSeek Search timed out." : "DeepSeek Search could not return results.");
  } finally {
    await response?.body?.cancel().catch(() => {});
  }
  if (!response.ok) {
    const help = { 401: "Check your API key.", 402: "Check your account balance.", 429: "Wait and retry." };
    throw new Error("DeepSeek Search returned HTTP " + response.status + ". " + (help[response.status] ?? "Retry the search later."));
  }
  if (!Array.isArray(result?.results)) throw new Error("DeepSeek Search returned an invalid result list.");
  return { query, results: result.results.filter(item => webUrl(item?.url)).slice(0, 5).map(item => ({
    url: item.url,
    title: typeof item.title === "string" ? item.title.slice(0, 240) : "",
    snippet: typeof item.snippet === "string" ? item.snippet.slice(0, 640) : ""
  })) };
}

module.exports = { searchDeepSeek, validQuery, webUrl };
