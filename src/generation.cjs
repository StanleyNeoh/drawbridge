const { gatherEvidence, citations, webUrl } = require("./evidence.cjs");
const { simulatedAnswer } = require("./session.cjs");
const { deepseekAnswer, validateDeepSeekInput } = require("./deepseek.cjs");

async function* generateWithEvidence(input, options, { root, access, apiKey }) {
  const { signal, scope, requestAccess, recordDetails } = options;
  const hosted = options.provider === "deepseek";
  signal.throwIfAborted();
  if (hosted) validateDeepSeekInput(input, apiKey);
  const reports = [], supplied = [], searches = [];
  let search;
  if (hosted && requestAccess.webQuery) {
    search = await access.searchWeb(requestAccess.webQuery, apiKey);
    if (search) searches.push(search.query);
  }
  const usage = { inputTokens: 0, outputTokens: 0 };
  const expand = hosted && input.source && (scope === "section" || scope === "document");
  let output = "";
  for (let round = 0; round < (expand ? 2 : 1); round++) {
    signal.throwIfAborted();
    const currentScope = expand && !round ? "paragraph" : scope;
    const result = await gatherEvidence({ root, input, scope: currentScope, access, signal,
      askOther: Boolean(requestAccess.otherPdfs) && round === 0 });
    reports.push(...result.reports);
    for (const item of result.evidence) {
      if (!supplied.some(prior => prior.revision === item.revision && prior.relativePath === item.relativePath &&
          prior.pageIndex === item.pageIndex && prior.start === item.start && prior.end === item.end)) {
        supplied.push({ ...item, id: "E" + (supplied.filter(e => e.kind === "pdf").length + 1) });
      }
    }
    if (search && round === 0) {
      for (const [i, hit] of search.results.entries()) {
        const url = webUrl(hit.url);
        if (url) supplied.push({ kind: "web", id: "W" + (i + 1), url, title: hit.title, snippet: hit.snippet });
      }
    }
    const checkAccess = () => {
      signal.throwIfAborted();
      if (supplied.some(item => item.other && !access.canUsePdf(item.relativePath)) ||
          (search && !access.canUseWeb(search.query))) throw new Error("Evidence access changed. Retry to use the current permissions.");
    };
    checkAccess();
    const evidence = supplied.map(item => item.kind === "web" ? { kind: "web", id: item.id, url: item.url } : item);
    const provenance = { reports, searches, extendedContext: supplied.some(item => item.other || item.kind === "web") };
    const record = () => recordDetails({ evidence, provenance: { ...provenance, citations: citations(output, evidence).map(item => item.id) } });
    record();
    if (!hosted) {
      for await (const chunk of simulatedAnswer(input, options)) { output += chunk; yield chunk; }
      const first = supplied.find(item => item.kind === "pdf");
      if (first) { const ref = " [" + first.id + "]"; output += ref; yield ref; }
      record();
      return;
    }
    const metered = counts => {
      usage.inputTokens += counts.inputTokens;
      usage.outputTokens += counts.outputTokens;
      recordDetails({ usage: { ...usage } });
    };
    const mayExpand = expand && round === 0;
    const revoked = new AbortController();
    const unwatch = access.watch(() => {
      try { checkAccess(); } catch { revoked.abort(); }
    });
    const chunks = deepseekAnswer(input, { apiKey, signal: AbortSignal.any([signal, revoked.signal]), beforeSend: checkAccess,
      mayExpand, onUsage: metered, evidence: supplied.map(item => ({ id: item.id, text: item.kind === "web" ? item.snippet : item.quote })) });
    let pending = "", checking = mayExpand;
    try {
      for await (let chunk of chunks) {
        if (checking) {
          pending += chunk;
          if ("[[EXPAND]]".startsWith(pending.trim())) continue;
          chunk = pending; pending = ""; checking = false;
        }
        output += chunk;
        yield chunk;
      }
    } catch (error) {
      if (revoked.signal.aborted) throw new Error("Evidence access was revoked. Retry with the current permissions.");
      throw error;
    } finally { unwatch(); }
    if (checking && pending.trim() === "[[EXPAND]]") continue;
    if (pending) { output += pending; yield pending; }
    record();
    return;
  }
}

module.exports = { generateWithEvidence };
