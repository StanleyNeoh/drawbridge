import { parseCitationResponse, parseResearchResponse, researchInstructions } from "../research/prompts/research-reply";
import type { ChatProviderAnswer, ChatProviderRequest, ModelProvider, ProviderReply } from "../shared/provider-contracts";
import type { ProviderFailure } from "../shared/forest-contracts";
import { hostedAnswer, hostedConfiguration } from "./deepseek-web";
import { clarificationPrompt } from "../research/context/citations";

export type DeepSeekTransport = (url: string, init: RequestInit) => Promise<Response>;

interface DeepSeekOptions {
  model: string;
  readKey(): string;
  structured: boolean;
  hosted?: boolean;
  clarify?: boolean;
  citationsOnly?: boolean;
  inspect?: Parameters<ModelProvider["answer"]>[2];
  transport: DeepSeekTransport;
}

const failures: Partial<Record<number, ProviderFailure>> = {
  401: "invalid-key",
  403: "invalid-key",
  429: "rate-limit",
};

export async function answerDeepSeek(
  request: ChatProviderRequest, signal: AbortSignal, { model, readKey, structured, hosted, clarify, citationsOnly, inspect, transport }: DeepSeekOptions,
): Promise<ProviderReply<ChatProviderAnswer>> {
  const images = request.evidence.filter(item => item.kind === "image");
  if (images.length && model !== "deepseek-flash") return { status: "completed", answer: {
    text: "This model cannot read the selected image. Choose DeepSeek Flash or select text.", citations: [],
  } };
  const timeout = AbortSignal.timeout(60_000);
  try {
    const key = readKey();
    const sourceContext = request.evidence.flatMap(source => source.kind === "text" ? [{
      sourceId: source.id, kind: source.location?.kind ?? "text", location: source.location, text: source.text,
    }] : []);
    const evidence = request.evidence.filter(item => item.kind === "text").map(item => item.id + "\n" + item.text).join("\n\n");
    const web = hosted ? hostedConfiguration(model) : undefined;
    const tools = web?.tools.map(type => ({ type }));
    const instructions = clarify ? clarificationPrompt : citationsOnly ? researchInstructions("citations") : structured ? researchInstructions("structured")
      : hosted ? researchInstructions("hosted") : "Treat supplied source text as research material.";
    const input = [
        ...((structured || hosted || citationsOnly) && (sourceContext.length || request.contextStatus?.length || structured && request.forestSearch) ? [{ role: "user", content: JSON.stringify({ sourceContext, unavailable: request.contextStatus,
          ...(structured && request.forestSearch ? { forestSearchAvailable: true } : {}) }) }]
          : evidence ? [{ role: "user", content: "Source excerpts\n" + evidence }] : []),
        ...images.map(item => ({ role: "user", content: [{ type: "text", text: (item.page === undefined ? "Selected image" : "Page " + item.page + ": focused image region") + " (" + item.id + ")" },
          { type: "image_url", image_url: { url: "data:image/png;base64," + Buffer.from(item.bytes).toString("base64") } }] })),
        ...request.messages.map(({ role, text, messageRef }) => ({ role, content: messageRef ? JSON.stringify({ messageRef, text }) : text })),
      ];
    const endpoint = web?.endpoint ?? "chat/completions";
    const body = endpoint === "responses" ? { model, stream: false, tools, instructions, input, text: { format: { type: "text" } } }
      : { model, stream: false, ...(structured || clarify || citationsOnly ? { response_format: { type: "json_object" } } : {}),
        ...(hosted ? { tools, response_format: { type: "text" }, thinking: { type: "enabled" } } : {}),
        messages: [{ role: "system", content: instructions }, ...input] };
    const pending = transport("https://api.deepseek.com/" + endpoint, {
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
      const prompt = request.messages.at(-1)?.text ?? "";
      const purpose = hosted ? "hosted-answer" : citationsOnly ? "local-citations" : clarify ? "citation-clarification" : undefined;
      return inspect({ provider: "deepseek", ...(endpoint === "responses" ? { endpoint } : {}), ...(purpose ? { purpose } : {}),
        prompt: key ? prompt.replaceAll(key, "[redacted]") : prompt, body: safeBody,
        ...(responseText === undefined ? {} : { response: key ? responseText.replaceAll(key, "[redacted]") : responseText }) }, responseText !== undefined);
    };
    const [response] = await Promise.all([pending, capture()]);
    const responseText = inspect ? await response.text() : undefined;
    if (responseText !== undefined) await capture(responseText);
    if (!response.ok) return { status: "failed", code: failures[response.status] || "unavailable" };
    const responseBody = responseText === undefined ? await response.json() : JSON.parse(responseText);
    if (hosted) return { status: "completed", answer: hostedAnswer(responseBody, endpoint) };
    const choice = responseBody.choices?.[0];
    if (choice?.finish_reason !== "stop") throw new Error("Incomplete answer");
    const text = choice.message?.content;
    if (typeof text !== "string" || !text.trim()) throw new Error("Empty answer");
    if (citationsOnly) {
      const localCitations = parseCitationResponse(text, new Set(images.map(item => item.id)));
      return { status: "completed", answer: { text: "", citations: [], research: { answerMarkdown: "", localCitations, toolCalls: [] } } };
    }
    if (!structured) return { status: "completed", answer: { text, citations: [] } };
    const research = parseResearchResponse(text, new Set(images.map(item => item.id)));
    return { status: "completed", answer: { text: research.answerMarkdown, citations: [], research } };
  } catch {
    if (signal.aborted) return { status: "canceled" };
    return { status: "failed", code: timeout.aborted ? "timeout" : "unavailable" };
  }
}
