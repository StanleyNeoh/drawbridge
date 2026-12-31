type Event = Record<string, any>;

// Assemble the captured, already redacted SSE payload; incomplete events are never treated as a final response.
export function finalStreamResponse(source: string): unknown | undefined {
  const events: Event[] = [];
  let done = false;
  const frames = source.replace(/\r\n|\r/g, "\n").split("\n\n");
  frames.pop(); // The last segment has no terminating blank line.
  for (const frame of frames) {
    const data = frame.split("\n").filter(line => line === "data" || line.startsWith("data:"))
      .map(line => line === "data" ? "" : line.slice(5).replace(/^ /, "")).join("\n");
    if (!data) continue;
    if (data === "[DONE]") { done = true; continue; }
    try {
      const event: unknown = JSON.parse(data);
      if (!event || typeof event !== "object" || Array.isArray(event)) return undefined;
      events.push(event as Event);
    } catch { return undefined; }
  }
  const terminal = events.findLast(event => ["response.completed", "response.incomplete", "response.failed"].includes(event.type));
  if (terminal?.response) return terminal.response;
  if (events.some(event => event.type === "message_stop")) {
    const start = events.find(event => event.type === "message_start")?.message;
    if (!start) return undefined;
    const result: Event = { ...start, content: [] };
    const blocks = new Map<number, Event>();
    const inputs = new Map<number, string>();
    for (const event of events) {
      const index = event.index;
      if (event.type === "content_block_start" && Number.isInteger(index) && event.content_block) blocks.set(index, { ...event.content_block });
      if (event.type === "content_block_delta" && blocks.has(index)) {
        const block = blocks.get(index)!;
        const delta = event.delta ?? {};
        const field = ({ text_delta: "text", thinking_delta: "thinking", signature_delta: "signature" } as Record<string, string>)[delta.type];
        if (field && typeof delta[field] === "string") block[field] = (block[field] ?? "") + delta[field];
        else if (delta.type === "citations_delta" && delta.citation) block.citations = [...(block.citations ?? []), delta.citation];
        else if (delta.type === "input_json_delta" && typeof delta.partial_json === "string") inputs.set(index, (inputs.get(index) ?? "") + delta.partial_json);
      }
      if (event.type === "message_delta") {
        Object.assign(result, event.delta);
        if (event.usage) result.usage = { ...result.usage, ...event.usage };
      }
    }
    for (const [index, input] of inputs) {
      try { blocks.get(index)!.input = JSON.parse(input); } catch { return undefined; }
    }
    result.content = [...blocks.entries()].sort(([a], [b]) => a - b).map(([, block]) => block);
    return result;
  }
  if (!done) return undefined;
  const chunks = events.filter(event => Array.isArray(event.choices));
  if (!chunks.length) return undefined;
  const choices = new Map<number, Event>();
  const result: Event = {};
  for (const event of events) {
    for (const field of ["id", "model", "created", "system_fingerprint", "usage"]) if (event[field] != null) result[field] = event[field];
    for (const choice of event.choices ?? []) {
      const index = choice.index ?? 0;
      const accumulated = choices.get(index) ?? { index, message: {}, finish_reason: null };
      for (const [field, value] of Object.entries(choice.delta ?? {})) {
        if (typeof value === "string" && ["content", "reasoning_content", "title"].includes(field)) accumulated.message[field] = (accumulated.message[field] ?? "") + value;
        else if (field === "tool_calls" && Array.isArray(value)) {
          const calls = accumulated.message.tool_calls ??= [];
          for (const part of value) {
            const call = calls[part.index] ??= { index: part.index, function: {} };
            if (part.id) call.id = part.id;
            if (part.type) call.type = part.type;
            if (part.function?.name) call.function.name = (call.function.name ?? "") + part.function.name;
            if (part.function?.arguments) call.function.arguments = (call.function.arguments ?? "") + part.function.arguments;
          }
        } else if (value != null) accumulated.message[field] = value;
      }
      if (choice.finish_reason != null) accumulated.finish_reason = choice.finish_reason;
      choices.set(index, accumulated);
    }
  }
  if (![...choices.values()].some(choice => choice.finish_reason)) return undefined;
  result.object = "chat.completion";
  result.choices = [...choices.values()].sort((a, b) => a.index - b.index);
  return result;
}
