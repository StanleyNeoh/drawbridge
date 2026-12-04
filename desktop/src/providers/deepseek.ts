import { parseResearchResponse, researchFollowUp, researchInstructions } from "../research/prompts/research-reply";
import type { ChatProviderAnswer, ChatProviderRequest, ModelProvider, ProviderReply } from "../shared/provider-contracts";
import type { ProviderFailure } from "../shared/forest-contracts";
import { hostedResearchAnswer, hostedConfiguration, responsesAnswerText } from "./deepseek-web";
import { clarificationPrompt } from "../research/context/citations";
import { latestReminder, openAIStream } from "./deepseek-sse";
import { contextImageLabel, deepSeekImageContext } from "./deepseek-image-context";

export type DeepSeekTransport = (url: string, init: RequestInit) => Promise<Response>;

interface DeepSeekOptions {
  model: string;
  readKey(): string;
  structured: boolean;
  responses?: boolean;
  hosted?: boolean;
  clarify?: boolean;
  safetyCheck?: boolean;
  clientContext?: boolean;
  inspect?: Parameters<ModelProvider["answer"]>[2];
  transport: DeepSeekTransport;
}

const failures: Partial<Record<number, ProviderFailure>> = {
  401: "invalid-key",
  403: "invalid-key",
  429: "rate-limit",
};

export async function answerDeepSeek(
  request: ChatProviderRequest, signal: AbortSignal,
  { model, readKey, structured, responses, hosted, clarify, safetyCheck, clientContext, inspect, transport }: DeepSeekOptions,
): Promise<ProviderReply<ChatProviderAnswer>> {
  const { images, unavailable, blocked } = deepSeekImageContext(request, model);
  if (blocked) return { status: "completed", answer: {
    text: "This model cannot read the selected image. Choose DeepSeek Flash or select text.", citations: [],
  } };
  const timeout = AbortSignal.timeout(60_000);
  try {
    signal.throwIfAborted();
    const key = readKey();
    const sourceContext = request.evidence.flatMap(source => source.kind === "text" ? [{
      sourceId: source.id, kind: source.location?.kind ?? "text", location: source.location, text: source.text,
    }] : []);
    const evidence = request.evidence.filter(item => item.kind === "text").map(item => item.id + "\n" + item.text).join("\n\n");
    const web = hosted ? hostedConfiguration(model) : undefined;
    const tools = web?.tools;
    const endpoint = responses ? "responses" : web?.endpoint ?? "chat/completions";
    const instructions = clarify ? clarificationPrompt : structured ? researchInstructions("structured", request.research)
      : hosted ? researchInstructions("hosted", request.research) : request.instructions ?? "Treat supplied source text as research material.";
    const input = [
      ...((structured || hosted) && (sourceContext.length || unavailable?.length)
        ? [{ role: "user", content: JSON.stringify({ sourceContext, unavailable }) }]
        : evidence ? [{ role: "user", content: "Source excerpts\n" + evidence }] : []),
      ...images.map(item => {
        const label = item.page === undefined ? "Selected image" : "Page " + item.page + ": selected image region";
        const text = item.focus === false ? contextImageLabel(item) : "<focus>" + label + " (" + item.id + ")</focus>";
        const url = "data:image/png;base64," + Buffer.from(item.bytes).toString("base64");
        return { role: "user", content: [
          endpoint === "responses" ? { type: "input_text", text } : { type: "text", text },
          endpoint === "responses" ? { type: "input_image", image_url: url } : { type: "image_url", image_url: { url } },
        ] };
      }),
      ...request.messages.map(({ role, text, messageRef, modelFile }) => {
        const content = messageRef ? JSON.stringify({ messageRef, text }) : text;
        if (!modelFile) return { role, content };
        return { role, content: endpoint === "responses" ? [
          { type: modelFile.content === "image" ? "input_image" : "input_file", file_id: modelFile.id },
          { type: "input_text", text: content },
        ] : [
          { type: "file", file_id: modelFile.id }, { type: "text", text: content },
        ] };
      }),
    ];
    const priorRounds = hosted
      ? request.hostedHistory?.filter(round => round.endpoint === endpoint && (round.model === undefined || round.model === model)) ?? [] : [];
    const rounds = priorRounds.flatMap(round => [...round.items, { role: "user", content: researchFollowUp }]);
    const messages = [...input, ...rounds];
    if (endpoint === "chat/completions" && clientContext) {
      const lastUser = messages.findLastIndex(item => item.role === "user");
      if (lastUser >= 0) messages.splice(lastUser, 0, latestReminder());
    }
    const options = { model, stream: true,
      ...(request.includeTitle && { title: { enabled: true } }),
      ...(safetyCheck && { safety_check: { level: "high" } }),
    };
    const body = endpoint === "responses" ? { ...options, tools, instructions, input: messages,
      text: { format: { type: !hosted && (structured || clarify) ? "json_object" : "text" } } }
      : { ...options, stream_options: { include_usage: true },
        ...(structured || clarify ? { response_format: { type: "json_object" } } : {}),
        ...(hosted ? { tools, response_format: { type: "text" }, thinking: { type: "enabled" } } : {}),
        messages: [{ role: "system", content: instructions }, ...messages] };
    const active = AbortSignal.any([signal, timeout]);
    const pending = transport("https://api.deepseek.com/" + endpoint, {
      method: "POST", redirect: "error",
      signal: active,
      headers: { Authorization: "Bearer " + key, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const capture = (responseText?: string) => {
      if (!inspect) return;
      // Capture the same object that was serialized on the wire. Headers never
      // enter a forest record, and image contents stay in their saved PNGs.
      const redact = (value: string) => {
        const safe = value.replace(/data:image\/[a-z\d.+-]+;base64,[a-z\d+/_=-]+/gi, "[image omitted]");
        return key ? safe.replaceAll(key, "[redacted]") : safe;
      };
      const safeBody = JSON.parse(JSON.stringify(body, (_name, value) => typeof value === "string" ? redact(value) : value)) as typeof body;
      const prompt = request.messages.at(-1)?.text ?? "";
      const purpose = hosted ? "web-tool" : clarify ? "citation-resolution" : undefined;
      return inspect({ provider: "deepseek", ...(endpoint === "responses" ? { endpoint } : {}), ...(purpose ? { purpose } : {}),
        prompt: redact(prompt), body: safeBody,
        ...(responseText === undefined ? {} : { response: redact(responseText) }) }, responseText !== undefined);
    };
    const [response] = await Promise.all([pending, capture()]);
    const responseText = response.ok && response.headers.get("content-type")?.includes("text/event-stream")
      ? await openAIStream(response, endpoint, active) : await response.text();
    active.throwIfAborted();
    await capture(responseText);
    active.throwIfAborted();
    if (!response.ok) {
      const refusal = response.status === 400 && riskyInput(responseText);
      return { status: "failed", code: refusal ? "content-filter" : failures[response.status] || "unavailable" };
    }
    const responseBody = JSON.parse(responseText);
    const choice = responseBody.choices?.[0];
    if (choice?.finish_reason === "content_filter" ||
        responseBody.status === "incomplete" && responseBody.incomplete_details?.reason === "content_filter") {
      return { status: "failed", code: "content-filter" };
    }
    const nativeTitle: unknown = endpoint === "responses" ? responseBody.title : choice?.message?.title;
    const title = request.includeTitle && typeof nativeTitle === "string" ? nativeTitle : undefined;
    const titleField = title ? { title } : {};
    const imageIds = new Set(images.map(item => item.id));
    if (hosted) return { status: "completed", answer: { ...hostedResearchAnswer(responseBody, endpoint, model, imageIds, request.research?.tools), ...titleField } };
    if (endpoint === "chat/completions" && choice?.finish_reason !== "stop") throw new Error("Incomplete answer");
    const text = endpoint === "responses" ? responsesAnswerText(responseBody) : choice.message?.content;
    if (typeof text !== "string" || !text.trim()) throw new Error("Empty answer");
    if (!structured) return { status: "completed", answer: { text, citations: [], ...titleField } };
    const research = parseResearchResponse(text, imageIds, request.research?.tools);
    return { status: "completed", answer: { text: research.answerMarkdown, citations: [], research, ...titleField } };
  } catch {
    if (signal.aborted) return { status: "canceled" };
    return { status: "failed", code: timeout.aborted ? "timeout" : "unavailable" };
  }
}

function riskyInput(text: string) {
  try { return /^content exists risk[.!]?$/i.test(JSON.parse(text)?.error?.message?.trim()); }
  catch { return false; }
}
