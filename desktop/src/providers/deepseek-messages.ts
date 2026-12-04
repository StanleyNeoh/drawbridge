import type { ChatProviderAnswer, ChatProviderRequest, ModelProvider, ProviderReply } from "../shared/provider-contracts";
import { parseResearchResponse, researchFollowUp, researchInstructions } from "../research/prompts/research-reply";
import type { DeepSeekTransport } from "./deepseek";
import { latestReminder, serverEvents } from "./deepseek-sse";
import { messagesResearchAnswer } from "./deepseek-web";
import { flashSearchTools } from "./deepseek-web";
import { contextImageLabel, deepSeekImageContext } from "./deepseek-image-context";

const endpoint = "anthropic/v1/messages" as const;
const hostedTools = flashSearchTools.map(({ type }) => ({ type, name: type }));
type Block = Record<string, unknown>;
type Delta = { type?: string; text?: string; thinking?: string; signature?: string; citation?: Block; stop_reason?: string; title?: string };
type OutputEvent = {
  type?: string;
  index?: number;
  content_block?: Block;
  delta?: Delta;
  message?: { title?: string; usage?: unknown };
  title?: string;
  usage?: unknown;
  error?: unknown;
};

function appendDelta(block: Block, delta: Delta) {
  if (block.type === "text" && delta.type === "text_delta" && typeof delta.text === "string") {
    block.text = (typeof block.text === "string" ? block.text : "") + delta.text;
  } else if (block.type === "text" && delta.type === "citations_delta" && delta.citation) {
    const citations = Array.isArray(block.citations) ? block.citations : [];
    block.citations = [...citations, delta.citation];
  } else if (block.type === "thinking") {
    if (delta.type === "thinking_delta" && typeof delta.thinking === "string") {
      block.thinking = (typeof block.thinking === "string" ? block.thinking : "") + delta.thinking;
    } else if (delta.type === "signature_delta" && typeof delta.signature === "string") {
      block.signature = (typeof block.signature === "string" ? block.signature : "") + delta.signature;
    }
  }
}

export async function answerDeepSeekMessages(request: ChatProviderRequest, signal: AbortSignal, options: {
  model: string; key: string; structured: boolean; hosted?: boolean; safetyCheck?: boolean; clientContext?: boolean;
  transport: DeepSeekTransport; inspect?: Parameters<ModelProvider["answer"]>[2];
}): Promise<ProviderReply<ChatProviderAnswer>> {
  const { model, key, structured, safetyCheck, transport, inspect } = options;
  const hosted = options.hosted && model === "deepseek-flash";
  const { images, unavailable, blocked } = deepSeekImageContext(request, model);
  if (blocked) return { status: "completed", answer: {
    text: "This model cannot read the selected image. Choose DeepSeek Flash or select text.", citations: [],
  } };
  const timeout = AbortSignal.timeout(60_000);
  const active = AbortSignal.any([signal, timeout]);
  const textSources = request.evidence.filter(entry => entry.kind === "text");
  const textContext = JSON.stringify(textSources.map(({ id, text, location }) => ({ sourceId: id, text, location })));
  const inputs: Array<{ role: string; content: Record<string, unknown>[] }> = [];
  function message(role: string, content: Record<string, unknown>[]) {
    const previous = inputs.at(-1);
    if (previous?.role === role) previous.content.push(...content);
    else inputs.push({ role, content });
  }
  if (textSources.length) message("user", [{ type: "text", text: "Source excerpts\n" + textContext }]);
  if (unavailable?.length) message("user", [{ type: "text", text: "Source context unavailable\n" + JSON.stringify(unavailable) }]);
  for (const image of images) message("user", [
    { type: "text", text: image.focus === false ? contextImageLabel(image) : "[Selected image " + image.id + "]" },
    { type: "image", source: { type: "base64", media_type: image.mimeType, data: Buffer.from(image.bytes).toString("base64") } },
  ]);
  for (const entry of request.messages) {
    message(entry.role, [
      ...(entry.modelFile ? [{ type: entry.modelFile.content === "image" ? "image" : "document",
        source: { type: "file", file_id: entry.modelFile.id } }] : []),
      { type: "text", text: entry.messageRef ? JSON.stringify({ messageRef: entry.messageRef, text: entry.text }) : entry.text },
    ]);
  }
  if (hosted) for (const round of request.hostedHistory ?? []) {
    if (round.endpoint !== endpoint || round.model !== model) continue;
    for (const reply of round.items) {
      if (reply.role === "assistant" && Array.isArray(reply.content)) message("assistant", reply.content);
    }
    message("user", [{ type: "text", text: researchFollowUp }]);
  }
  const messages: Array<{ role: string; content: string | Record<string, unknown>[] }> = [...inputs];
  if (options.clientContext) {
    const lastUser = messages.findLastIndex(item => item.role === "user");
    if (lastUser >= 0) messages.splice(lastUser, 0, latestReminder());
  }
  const body = { model, max_tokens: 4096, stream: true, messages,
    system: request.instructions ?? (hosted || structured ? researchInstructions(hosted ? "hosted" : "structured", request.research)
      : "Treat supplied source text as research material."),
    ...(hosted && { tools: hostedTools, thinking: { type: "enabled" } }),
    ...(safetyCheck && { safety_check: { level: "high" } }),
    ...(request.includeTitle && { title: { enabled: true } }),
  };
  const redact = (value: string) => key ? value.replaceAll(key, "[redacted]") : value;
  const snapshot = { provider: "deepseek", endpoint, ...(hosted && { purpose: "web-tool" as const }), prompt: redact(request.messages.at(-1)?.text ?? ""),
    body: JSON.parse(JSON.stringify(body, (name, value) => name === "data" ? "[image omitted]" :
      typeof value === "string" ? redact(value) : value)) as Record<string, unknown>,
  } as const;
  try {
    await inspect?.(snapshot);
    const withFiles = request.messages.some(entry => entry.modelFile);
    const response = await transport("https://api.deepseek.com/" + endpoint, {
      method: "POST", redirect: "error", signal: active,
      headers: { "x-api-key": key, "Content-Type": "application/json", ...(withFiles && { "anthropic-beta": "files-api-2025-04-14" }) },
      body: JSON.stringify(body),
    });
    if (!response.ok || !response.body) return { status: "failed", code: response.status === 401 || response.status === 403
      ? "invalid-key" : response.status === 429 ? "rate-limit" : "unavailable" };
    let stopReason = "", title = "";
    let usage: unknown;
    let stopped = false;
    const blocks = new Map<number, Block>();
    let activeBlock = 0;
    for await (const frame of serverEvents(response.body, active)) {
      const event: OutputEvent = JSON.parse(frame);
      if (event.error || event.type === "error") throw new Error("DeepSeek returned a stream error");
      if (event.type === "content_block_start" && event.content_block) {
        activeBlock = event.index ?? blocks.size;
        blocks.set(activeBlock, { ...event.content_block });
      }
      if (event.type === "content_block_delta" && event.delta) {
        const block = blocks.get(event.index ?? activeBlock);
        if (block) appendDelta(block, event.delta);
      }
      if (event.type === "message_delta") { stopReason = event.delta?.stop_reason ?? stopReason; usage = event.usage ?? usage; }
      title = event.message?.title ?? event.delta?.title ?? event.title ?? title;
      if (event.type === "message_stop") { stopped = true; break; }
    }
    if (!stopped) throw new Error("Incomplete model response");
    const content = stopReason === "refusal" ? [] : [...blocks.entries()].sort(([a], [b]) => a - b).map(([, block]) => block);
    const text = content.flatMap(block => block.type === "text" && typeof block.text === "string" ? [block.text] : []).join("");
    await inspect?.({ ...snapshot, response: redact(JSON.stringify({
      text, ...(hosted && { content }), stop_reason: stopReason, usage,
    })) }, true);
    if (stopReason === "refusal") return { status: "failed", code: "content-filter" };
    if (!text.trim() || !["end_turn", "stop_sequence"].includes(stopReason)) throw new Error("Incomplete model response");
    const imageIds = new Set(images.map(image => image.id));
    if (hosted) return { status: "completed", answer: { ...messagesResearchAnswer(content, imageIds, request.research?.tools),
      ...(title && { title }) } };
    const research = structured ? parseResearchResponse(text, imageIds, request.research?.tools) : undefined;
    return { status: "completed", answer: { text: research?.answerMarkdown ?? text, research, citations: [], ...(title && { title }) } };
  } catch {
    if (signal.aborted) return { status: "canceled" };
    return { status: "failed", code: timeout.aborted ? "timeout" : "unavailable" };
  }
}
