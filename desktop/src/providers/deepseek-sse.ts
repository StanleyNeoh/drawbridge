export async function* serverEvents(body: ReadableStream<Uint8Array>, signal: AbortSignal) {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let data: string[] = [];
  let bytes = 0;
  try {
    for (;;) {
      signal.throwIfAborted();
      const chunk = await reader.read();
      if (chunk.done) break;
      bytes += chunk.value.byteLength;
      if (bytes > 8 * 1024 * 1024) throw new Error("The model response exceeded the stream limit");
      buffer += decoder.decode(chunk.value, { stream: true });
      let end: number;
      while ((end = buffer.indexOf("\n")) !== -1) {
        const line = buffer.slice(0, end).replace(/\r$/, "");
        buffer = buffer.slice(end + 1);
        if (line.startsWith("data:")) data.push(line.slice(5).replace(/^ /, ""));
        else if (!line && data.length) {
          yield data.join("\n");
          data = [];
        }
      }
    }
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

export async function openAIStream(response: Response, endpoint: "responses" | "chat/completions", signal: AbortSignal) {
  if (!response.body) throw new Error("The model response has no stream");
  let text = "", finish = "", title = "";
  let id: string | undefined;
  let annotations: unknown[] | undefined;
  let serverCalls: unknown[] | undefined;
  let usage: unknown;
  for await (const frame of serverEvents(response.body, signal)) {
    if (frame === "[DONE]" && endpoint === "chat/completions" && finish) {
      const message = finish === "content_filter" ? { content: "" } : {
        content: text, ...(title && { title }), ...(annotations && { annotations }),
        ...(serverCalls && { server_tool_calls: serverCalls }),
      };
      return JSON.stringify({ id, choices: [{ finish_reason: finish, message }], usage });
    }
    const event = JSON.parse(frame);
    if (event.error || event.type === "error") throw new Error("DeepSeek returned a stream error");
    if (endpoint === "responses") {
      if (["response.completed", "response.incomplete", "response.failed"].includes(event.type) && event.response) {
        const result = event.response;
        return JSON.stringify(result.incomplete_details?.reason === "content_filter"
          ? { ...result, output: [] } : result);
      }
      continue;
    }
    const choice = event.choices?.[0];
    if (typeof event.id === "string" && event.id) id ??= event.id;
    if (typeof choice?.delta?.content === "string") text += choice.delta.content;
    if (typeof choice?.delta?.title === "string") title += choice.delta.title;
    // DeepSeek sends the complete calls and annotations in the finishing delta.
    if (Array.isArray(choice?.delta?.server_tool_calls)) serverCalls = choice.delta.server_tool_calls;
    if (Array.isArray(choice?.delta?.annotations)) annotations = choice.delta.annotations;
    if (typeof choice?.finish_reason === "string") finish = choice.finish_reason;
    if (event.usage) usage = event.usage;
  }
  throw new Error("The model response ended before its final stream frame");
}

const dayParts = new Intl.DateTimeFormat("en-US", { year: "numeric", month: "2-digit", day: "2-digit", weekday: "long" });
export function latestReminder(now = new Date()) {
  const fields = Object.fromEntries(dayParts.formatToParts(now).map(part => [part.type, part.value]));
  return { role: "latest_reminder", content: `${fields.year}-${fields.month}-${fields.day},${fields.weekday},,App,English` };
}
