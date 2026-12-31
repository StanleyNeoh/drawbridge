import { messageText, sourceContextText } from "../../../research/prompts/source-context";
import { messageModelFiles } from "../../../shared/model-files";
import { type ChatProviderAnswer, type ChatProviderRequest, type ProviderReply } from "../../../shared/provider-contracts";
import { jsonDiagnosticFragments, jsonFragments, jsonStringContentOffset, type JsonObjectFragment } from "../../../shared/text-fragments";
import { parseResearchResponse, researchFollowUp, researchInstructions, researchTools } from "../../../research/prompts/research-reply";
import { exchangeChat, latestReminder, type ChatTransport } from "./chat-exchange";
import { serverEvents } from "../../chat/sse";
import { flashSearchTools, messagesResearchAnswer } from "./web";
import { contextImageLabel } from "./image-context";

const endpoint = "anthropic/v1/messages" as const;
const hostedTools = flashSearchTools.map(({ type }) => ({ type, name: type }));
const omittedImage = "[image omitted]";
const unreadableResponse = "[unreadable response omitted]";
type Block = Record<string, unknown>;
type Delta = { type?: string; text?: string; thinking?: string; signature?: string; citation?: Block; stop_reason?: string; title?: string };
type OutputEvent = {
  type?: string;
  index?: number;
  content_block?: Block;
  delta?: Delta;
  message?: { title?: string; usage?: Record<string, unknown> };
  title?: string;
  usage?: Record<string, unknown>;
  error?: unknown;
};

interface MessagesOptions extends Omit<ChatTransport, "readKey"> {
  key: string;
  structured: boolean;
  hosted?: boolean;
  safetyCheck?: boolean;
  clientContext?: boolean;
}

function isEmbeddedImageSource(source: unknown): source is { data: unknown; media_type?: unknown } {
  return !!source && typeof source === "object" && "type" in source && source.type === "base64" && "data" in source;
}

function isEmbeddedImage(value: unknown): value is { source: { data: unknown } } {
  return !!value && typeof value === "object" && "type" in value && value.type === "image" && "source" in value && isEmbeddedImageSource(value.source);
}

function omitEmbeddedImage(_field: string, value: unknown) {
  return isEmbeddedImage(value) ? { ...value, source: { ...value.source, data: omittedImage } } : value;
}

function stringField(object: JsonObjectFragment, key: string) {
  const field = object.fields.get(key);
  return field && "value" in field ? field : undefined;
}

type ImageDataRange = { from: number; to: number };

function imageDataRange(text: string, image: JsonObjectFragment, source: JsonObjectFragment, encodings: Set<string>): ImageDataRange | undefined {
  const data = stringField(source, "data");
  if (!data) return;
  const mediaType = stringField(source, "media_type");
  if (!image.complete && (!mediaType?.complete || !mediaType.value.startsWith("image/"))) return;

  const from = data.from + 1;
  if (data.complete) return encodings.has(data.value) ? { from, to: data.to - 1 } : undefined;
  // A cut inside the string can leave prose after the encoding. Match the whole
  // sent value and require a boundary where a base64 value cannot continue.
  for (const encoding of encodings) {
    if (!encoding || !data.value.startsWith(encoding) || /[a-zA-Z\d_+/=\\-]/.test(data.value[encoding.length] ?? "")) continue;
    return { from, to: jsonStringContentOffset(text, from, encoding.length) };
  }
}

function imageEchoRanges(text: string, encodings: Set<string>): { edits: ImageDataRange[]; unclassifiedSource: boolean } {
  const edits: ImageDataRange[] = [];
  let unclassifiedSource = false;
  const { objects, strings } = jsonDiagnosticFragments(text);
  for (const image of objects) {
    const type = image.fields.get("type");
    if (type === null || (type && !("value" in type))) continue;
    const source = image.fields.get("source");
    if ((type?.complete && type.value !== "image") || !source || !("fields" in source)) continue;
    const sourceType = stringField(source, "type");
    if (sourceType?.complete && sourceType.value !== "base64") continue;
    // The cut may fall before or inside an Image type that follows the source.
    const sourceBeforeCut = !image.complete && source.complete && !type?.complete;
    const range = (type?.complete || sourceBeforeCut) && sourceType?.complete ? imageDataRange(text, image, source, encodings) : undefined;
    if (range) edits.push(range);
    else if (!image.complete) unclassifiedSource = true;
  }
  for (const string of strings) {
    if (!/[[{"]/.test(string.value)) continue;
    const nested = imageEchoRanges(string.value, encodings);
    unclassifiedSource ||= nested.unclassifiedSource;
    let decodedOffset = 0;
    let sourceOffset = string.from + 1;
    for (const { from, to } of nested.edits) {
      if (from < decodedOffset) continue;
      const start = jsonStringContentOffset(text, sourceOffset, from - decodedOffset);
      const end = jsonStringContentOffset(text, start, to - from);
      edits.push({ from: start, to: end });
      decodedOffset = to;
      sourceOffset = end;
    }
  }
  return { edits: edits.sort((left, right) => left.from - right.from), unclassifiedSource };
}

function omitImageEchoes(text: string, encodings: Set<string>, raw = false) {
  const { edits, unclassifiedSource } = imageEchoRanges(text, encodings);
  if (raw && unclassifiedSource) return unreadableResponse;
  let safe = "";
  let offset = 0;
  for (const { from, to } of edits) {
    if (from < offset) continue;
    safe += text.slice(offset, from) + omittedImage;
    offset = to;
  }
  return safe + text.slice(offset);
}

function failureSnapshot(raw: string, encodings: Set<string>) {
  let diagnostic: unknown;
  try { diagnostic = JSON.parse(raw); }
  catch {
    const fragments = jsonFragments(raw);
    // A truncated structured error may contain part of an Image block.
    const structured = /^\s*(?:\{|\[\s*(?:\{|\[|"))/.test(raw) && fragments[0]?.from !== raw.search(/\S/);
    return structured ? unreadableResponse : omitImageEchoes(raw, encodings, true);
  }
  return JSON.stringify(diagnostic, (field, value: unknown) => typeof value === "string" && encodings.size
    ? omitImageEchoes(value, encodings) : omitEmbeddedImage(field, value));
}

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

async function readMessages(response: Response, signal: AbortSignal) {
  if (!response.body) throw new Error("The model response has no stream");
  let stopReason = "", title = "";
  let usage: Record<string, unknown> | undefined;
  const blocks = new Map<number, Block>();
  let activeBlock = 0;
  for await (const frame of serverEvents(response.body, signal)) {
    const event: OutputEvent = JSON.parse(frame);
    if (event.error || event.type === "error") throw new Error("DeepSeek returned a stream error");
    if (event.type === "message_start") usage = event.message?.usage;
    if (event.type === "content_block_start" && event.content_block) {
      activeBlock = event.index ?? blocks.size;
      blocks.set(activeBlock, { ...event.content_block });
    }
    if (event.type === "content_block_delta" && event.delta) {
      const block = blocks.get(event.index ?? activeBlock);
      if (block) appendDelta(block, event.delta);
    }
    if (event.type === "message_delta") {
      stopReason = event.delta?.stop_reason ?? stopReason;
      if (event.usage) usage = { ...usage, ...event.usage };
    }
    title = event.message?.title ?? event.delta?.title ?? event.title ?? title;
    if (event.type === "message_stop") {
      const content = stopReason === "refusal" ? [] : [...blocks.entries()].sort(([a], [b]) => a - b).map(([, block]) => block);
      const text = content.flatMap(block => block.type === "text" && typeof block.text === "string" ? [block.text] : []).join("");
      return { text, content, stopReason, title, usage };
    }
  }
  throw new Error("The model response ended before its final stream frame");
}

export function answerDeepSeekMessages(request: ChatProviderRequest, signal: AbortSignal, options: MessagesOptions) {
  const { model, structured, safetyCheck, clientContext } = options;
  const hosted = options.hosted && model === "deepseek-flash";
  return exchangeChat<Awaited<ReturnType<typeof readMessages>>>(request, signal, { ...options, readKey: () => options.key },
    (key, { images, unavailable }) => {
      const context = sourceContextText(request, unavailable);
      const inputs: Array<{ role: string; content: Record<string, unknown>[] }> = [];
      function message(role: string, content: Record<string, unknown>[]) {
        const previous = inputs.at(-1);
        if (previous?.role === role) previous.content.push(...content);
        else inputs.push({ role, content });
      }
      if (context) message("user", [{ type: "text", text: context }]);
      for (const image of images) message("user", [
        { type: "text", text: image.focus === false ? contextImageLabel(image) : "[Selected image " + image.id + "]" },
        { type: "image", source: { type: "base64", media_type: image.mimeType, data: Buffer.from(image.bytes).toString("base64") } },
      ]);
      for (const entry of request.messages) {
        message(entry.role, [
          ...messageModelFiles(entry).map(file => ({ type: file.content === "image" ? "image" : "document",
            source: { type: "file", file_id: file.id } })),
          { type: "text", text: messageText(entry) },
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
      if (clientContext) {
        const lastUser = messages.findLastIndex(item => item.role === "user");
        if (lastUser >= 0) messages.splice(lastUser, 0, latestReminder());
      }
      const withFiles = request.messages.some(entry => messageModelFiles(entry).length);
      return {
        endpoint,
        purpose: hosted ? "web-tool" : undefined,
        headers: { "x-api-key": key, ...(withFiles && { "anthropic-beta": "files-api-2025-04-14" }) },
        snapshotReplacer: omitEmbeddedImage,
        failureSnapshot: raw => {
          // The Provider can quote a serialized Image block inside a diagnostic string.
          const imageEncodings = new Set<string>();
          for (const { content } of inputs) {
            for (const block of content) {
              if (isEmbeddedImage(block) && typeof block.source.data === "string") imageEncodings.add(block.source.data);
            }
          }
          return failureSnapshot(raw, imageEncodings);
        },
        body: { model, max_tokens: 4096, stream: true, messages,
          system: request.instructions ?? (hosted || structured ? researchInstructions(hosted ? "hosted" : "structured", request)
            : "Treat supplied source text as research material."),
          ...(hosted && { tools: hostedTools, thinking: { type: "enabled" } }),
          ...(safetyCheck && { safety_check: { level: "high" } }),
          ...(request.includeTitle && { title: { enabled: true } }),
        },
        async read(response, active) {
          const payload = await readMessages(response, active);
          const { text, content, stopReason, usage } = payload;
          const snapshot = JSON.stringify({ text, ...(hosted && { content }), stop_reason: stopReason, usage }, omitEmbeddedImage);
          return { payload, snapshot };
        },
        answer({ text, content, stopReason, title }): ProviderReply<ChatProviderAnswer> {
          if (stopReason === "refusal") return { status: "failed", code: "content-filter" };
          if (!text.trim() || !["end_turn", "stop_sequence"].includes(stopReason)) throw new Error("Incomplete model response");
          const imageIds = new Set(images.filter(image => image.focus !== false).map(image => image.id));
          const titleField = title ? { title } : {};
          if (hosted) return { status: "completed", answer: {
            ...messagesResearchAnswer(content, imageIds, request.research?.tools, researchTools(request)), ...titleField,
          } };
          const research = structured ? parseResearchResponse(text, imageIds, request.research?.tools, researchTools(request)) : undefined;
          return { status: "completed", answer: { text: research?.answerMarkdown ?? text, research, citations: [], ...titleField } };
        },
      };
    });
}
