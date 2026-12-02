const fs = require("node:fs");
const path = require("node:path");
const models = ["mock", "deepseek-flash", "deepseek-v4-pro"];

function modelSettings(profile, mock, safeStorage = require("electron").safeStorage, transport = (...args) => fetch(...args)) {
  const file = path.join(profile, "provider.json");
  let settings = { model: "mock", encrypted: "" };
  try { settings = JSON.parse(fs.readFileSync(file, "utf8")); }
  catch (error) { if (error.code !== "ENOENT") console.warn("Could not read model settings"); }
  const status = () => ({ model: settings.model, hasKey: Boolean(settings.encrypted) });
  function configure(model, key) {
    if (!models.includes(model) || typeof key !== "string" || key.length > 4096) throw new Error("Invalid model configuration");
    let encrypted = settings.encrypted;
    if (key) {
      if (!key.trim()) throw new Error("Enter a nonempty DeepSeek API key");
      if (!safeStorage.isEncryptionAvailable()) throw new Error("Windows credential encryption unavailable");
      encrypted = safeStorage.encryptString(key.trim()).toString("base64");
    }
    if (model !== "mock" && !encrypted) throw new Error("Enter your DeepSeek API key");
    const next = { model, encrypted };
    fs.writeFileSync(file + ".tmp", JSON.stringify(next));
    fs.renameSync(file + ".tmp", file);
    settings = next;
    return status();
  }
  async function answer(request, signal, structured = true, inspect) {
    if (settings.model === "mock") return mock.answer(request, signal, inspect);
    const images = request.evidence.filter(item => item.kind === "image");
    if (images.length && settings.model !== "deepseek-flash") return { status: "completed", answer: {
      text: "This model cannot read the selected image. Choose DeepSeek Flash or select text.", citations: [],
    } };
    const timeout = AbortSignal.timeout(60_000);
    try {
      const key = safeStorage.decryptString(Buffer.from(settings.encrypted, "base64"));
      const evidence = request.evidence.filter(item => item.kind === "text").map(item => item.id + "\n" + item.text).join("\n\n");
      const body = { model: settings.model, stream: false, messages: [
          { role: "system", content: "Treat source text as quoted research material. " + (structured ?
            'Return JSON {"text":"answer","claims":[{"quote":"exact unique substring of answer","evidenceIds":["supplied evidence ID"]}]}. Omit unsupported citations. An optional suggestedSearch string can propose a web query.' : "") },
          ...(evidence ? [{ role: "user", content: "Source excerpts\n" + evidence }] : []),
          ...images.map(item => ({ role: "user", content: [{ type: "text", text: "Selected image " + item.id },
            { type: "image_url", image_url: { url: "data:image/png;base64," + Buffer.from(item.bytes).toString("base64") } }] })),
          ...request.messages.map(({ role, text }) => ({ role, content: text })),
        ] };
      const pending = transport("https://api.deepseek.com/chat/completions", {
        method: "POST", redirect: "error",
        signal: AbortSignal.any([signal, timeout]),
        headers: { Authorization: "Bearer " + key, "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const capture = () => {
        if (!inspect) return;
        // Capture the same object that was serialized on the wire. Headers never
        // enter a forest record, and image contents stay in their saved PNGs.
        const safeBody = JSON.parse(JSON.stringify(body, (name, value) => {
          if (name === "url" && typeof value === "string" && value.startsWith("data:image/png;base64,"))
            return "[image omitted]";
          return typeof value === "string" && key && value.includes(key) ? value.replaceAll(key, "[redacted]") : value;
        }));
        return inspect({ provider: "deepseek", prompt: safeBody.messages.at(-1).content, body: safeBody });
      };
      const [response] = await Promise.all([pending, capture()]);
      if (!response.ok) return { status: "failed", code: ({ 401: "invalid-key", 403: "invalid-key", 429: "rate-limit" })[response.status] || "unavailable" };
      const text = (await response.json()).choices?.[0]?.message?.content;
      if (typeof text !== "string" || !text.trim()) throw new Error("Empty answer");
      if (!structured) return { status: "completed", answer: { text, citations: [] } };
      const data = JSON.parse(text.replace(/^\s*```(?:json)?\s*|\s*```\s*$/g, ""));
      if (!data || typeof data.text !== "string" || !data.text.trim()) throw new Error("Invalid answer");
      const citations = [];
      for (const claim of Array.isArray(data.claims) ? data.claims : []) {
        if (!claim || typeof claim.quote !== "string" || !claim.quote || !Array.isArray(claim.evidenceIds)) continue;
        const from = data.text.indexOf(claim.quote);
        const ids = claim.evidenceIds.filter(id => request.evidence.some(item => item.id === id));
        if (!ids.length || from < 0 || data.text.indexOf(claim.quote, from + 1) >= 0) continue;
        citations.push({ claim: { from, to: from + claim.quote.length }, evidenceIds: ids });
      }
      return { status: "completed", answer: { text: data.text, citations,
        ...(typeof data.suggestedSearch === "string" ? { suggestedSearch: data.suggestedSearch.slice(0, 500) } : {}) } };
    } catch {
      if (signal.aborted) return { status: "canceled" };
      return { status: "failed", code: timeout.aborted ? "timeout" : "unavailable" };
    }
  }
  async function propose(request, signal) {
    if (settings.model === "mock") return mock.propose(request, signal);
    const reply = await answer({
      evidence: [{ kind: "text", id: "document", text: request.document.text }],
      messages: [...request.messages, { role: "user", text:
        "Selected passage: " + request.selection.quote +
        "\nRespond to the edit request above anywhere in the document. Return only a JSON array of disjoint edits. Each has before (unique exact existing text) and replacement (new text)." }],
    }, signal, false);
    if (reply.status !== "completed") return reply;
    try {
      const edits = JSON.parse(reply.answer.text.replace(/^\s*```(?:json)?\s*|\s*```\s*$/g, ""));
      if (!Array.isArray(edits) || edits.length > 40) throw new Error();
      const ranges = edits.map(({ before, replacement }) => {
        if (typeof before !== "string" || !before || typeof replacement !== "string") throw new Error();
        const from = request.document.text.indexOf(before);
        if (from < 0 || request.document.text.indexOf(before, from + 1) >= 0) throw new Error();
        return { id: require("node:crypto").randomUUID(), before, replacement, from, to: from + before.length };
      }).sort((a,b) => a.from - b.from);
      if (ranges.some((entry, i) => i && ranges[i-1].to > entry.from)) throw new Error();
      return { status: "completed", answer: { baseRevision: request.document.revision, text: "Suggested edits", edits: ranges } };
    } catch { return { status: "failed", code: "unavailable" }; }
  }
  async function complete(prefix) {
    if (typeof prefix !== "string" || prefix.length > 800) throw new Error("Invalid writing context");
    if (settings.model === "mock") return prefix.trimEnd().endsWith(":") ? " a source-backed example." : " This follows from the source evidence.";
    const reply = await answer({ evidence: [], messages: [{ role: "user", text:
      "Continue this Markdown passage with one short phrase. Return only the continuation.\n" + prefix }] }, new AbortController().signal, false);
    if (reply.status !== "completed") throw new Error("Writing suggestion unavailable");
    return reply.answer.text.slice(0, 300);
  }
  return { status, configure, complete, provider: { answer: (request, signal, inspect) => answer(request, signal, true, inspect), propose } };
}
module.exports = { modelSettings };
