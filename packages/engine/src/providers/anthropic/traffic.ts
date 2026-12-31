import { responseHeaders, tokenCount } from "../response-metadata";
import type { ResponseMetadataReader } from "../traffic";

interface Message {
  request_id?: unknown;
  requestId?: unknown;
  id?: unknown;
  usage?: Record<string, unknown>;
}

function requestId(message?: Message) {
  return [message?.request_id, message?.requestId, message?.id].find((id): id is string => typeof id === "string" && !!id);
}

function messageUsage(usage?: Message["usage"]) {
  const outputTokens = tokenCount(usage?.output_tokens);
  const input = tokenCount(usage?.input_tokens);
  const inputTokens = input === undefined ? undefined : input + (tokenCount(usage?.cache_creation_input_tokens) ?? 0)
    + (tokenCount(usage?.cache_read_input_tokens) ?? 0);
  return inputTokens === undefined && outputTokens === undefined ? undefined : {
    ...(inputTokens !== undefined && { inputTokens }),
    ...(outputTokens !== undefined && { outputTokens }),
  };
}

export const anthropicTraffic: ResponseMetadataReader = {
  headers: responseHeaders,
  json(body) {
    if (!body || typeof body !== "object") return;
    const message = body as Message;
    return { requestId: requestId(message), usage: messageUsage(message.usage) };
  },
  event({ json }) {
    if (!json || typeof json !== "object") return;
    const event = json as Message & { type?: string; message?: Message };
    return {
      requestId: requestId(event.message) ?? requestId(event),
      usage: messageUsage(event.message?.usage ?? event.usage),
      terminal: event.type === "message_stop",
    };
  },
};
