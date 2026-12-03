import { researchInstructions } from "../research/prompts/research-reply";
import type { ChatProviderAnswer, ChatProviderRequest, ModelProvider, ProviderReply } from "../shared/provider-contracts";
import type { ProviderFailure } from "../shared/forest-contracts";

export type DeepSeekTransport = (url: string, init: RequestInit) => Promise<Response>;

interface DeepSeekOptions {
  model: string;
  readKey(): string;
  structured: boolean;
  inspect?: Parameters<ModelProvider["answer"]>[2];
  transport: DeepSeekTransport;
}

const failures: Partial<Record<number, ProviderFailure>> = {
  401: "invalid-key",
  403: "invalid-key",
  429: "rate-limit",
};

export async function answerDeepSeek(
  request: ChatProviderRequest, signal: AbortSignal, { model, readKey, structured, inspect, transport }: DeepSeekOptions,
): Promise<ProviderReply<ChatProviderAnswer>> {
  const images = request.evidence.filter(item => item.kind === "image");
  if (images.length && model !== "deepseek-flash") return { status: "completed", answer: {
    text: "This model cannot read the selected image. Choose DeepSeek Flash or select text.", citations: [],
  } };
  const timeout = AbortSignal.timeout(60_000);
  try {
    const key = readKey();
    const evidence = request.evidence.filter(item => item.kind === "text").map(item => item.id + "\n" + item.text).join("\n\n");
    const body = { model, stream: false, messages: [
        { role: "system", content: researchInstructions(structured) },
        ...(evidence ? [{ role: "user", content: "Source excerpts\n" + evidence }] : []),
        ...images.map(item => ({ role: "user", content: [{ type: "text", text: (item.page === undefined ? "Selected image" : "Page " + item.page + ": focused image region") + " (" + item.id + ")" },
          { type: "image_url", image_url: { url: "data:image/png;base64," + Buffer.from(item.bytes).toString("base64") } }] })),
        ...request.messages.map(({ role, text }) => ({ role, content: text })),
      ] };
    const pending = transport("https://api.deepseek.com/chat/completions", {
      method: "POST", redirect: "error",
      signal: AbortSignal.any([signal, timeout]),
      headers: { Authorization: "Bearer " + key, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const capture = (responseText?: string) => {
      if (!inspect) return;
      // Capture the same object that was serialized on the wire. Headers never
      // enter a forest record, and image contents stay in their saved PNGs.
      const safeBody = JSON.parse(JSON.stringify(body, (name, value) => {
        if (name === "url" && typeof value === "string" && value.startsWith("data:image/png;base64,"))
          return "[image omitted]";
        return typeof value === "string" && key && value.includes(key) ? value.replaceAll(key, "[redacted]") : value;
      })) as typeof body;
      const prompt = safeBody.messages.at(-1)?.content;
      return inspect({ provider: "deepseek", prompt: typeof prompt === "string" ? prompt : "", body: safeBody, ...(responseText === undefined ? {} : { response: key ? responseText.replaceAll(key, "[redacted]") : responseText }) }, responseText !== undefined);
    };
    const [response] = await Promise.all([pending, capture()]);
    const responseText = inspect ? await response.text() : undefined;
    if (responseText !== undefined) await capture(responseText);
    if (!response.ok) return { status: "failed", code: failures[response.status] || "unavailable" };
    const text = (responseText === undefined ? await response.json() : JSON.parse(responseText)).choices?.[0]?.message?.content;
    if (typeof text !== "string" || !text.trim()) throw new Error("Empty answer");
    if (!structured) return { status: "completed", answer: { text, citations: [] } };
    const data: { text?: unknown; claims?: unknown; suggestedSearch?: unknown } | null = JSON.parse(text.replace(/^\s*```(?:json)?\s*|\s*```\s*$/g, ""));
    if (!data || typeof data.text !== "string" || !data.text.trim()) throw new Error("Invalid answer");
    const citations: ChatProviderAnswer["citations"] = [];
    for (const claim of Array.isArray(data.claims) ? data.claims : []) {
      if (!claim || typeof claim.quote !== "string" || !claim.quote || !Array.isArray(claim.evidenceIds)) continue;
      const from = data.text.indexOf(claim.quote);
      const ids = claim.evidenceIds.filter((id: unknown): id is string => typeof id === "string" && request.evidence.some(item => item.id === id));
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