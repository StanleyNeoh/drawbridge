import { serverEvents } from "./sse";

type Endpoint = "responses" | "chat/completions";

export function terminalResponseEvent(type: unknown) {
  return type === "response.completed" || type === "response.incomplete" || type === "response.failed";
}

export async function openAIStream(response: Response, endpoint: Endpoint, signal: AbortSignal,
  partial?: (text: string) => Promise<void>) {
  if (!response.body) throw new Error("The model response has no stream");
  let text = "", finish = "", title = "", refusal = "";
  let id: string | undefined;
  let annotations: unknown[] | undefined;
  let serverCalls: unknown[] | undefined;
  let usage: unknown;
  for await (const frame of serverEvents(response.body, signal)) {
    if (frame === "[DONE]") {
      if (endpoint !== "chat/completions" || !finish) break;
      const message = finish === "content_filter" ? { content: "" } : {
        content: text, ...(title && { title }), ...(refusal && { refusal }), ...(annotations && { annotations }),
        ...(serverCalls && { server_tool_calls: serverCalls }),
      };
      return JSON.stringify({ id, choices: [{ finish_reason: finish, message }], usage });
    }
    const event = JSON.parse(frame);
    if (event.error || event.type === "error") throw new Error("The Provider returned a stream error");
    if (endpoint === "responses") {
      if (event.type === "response.output_text.delta" && typeof event.delta === "string") {
        text += event.delta;
        await partial?.(text);
      }
      if (terminalResponseEvent(event.type) && event.response) {
        const result = event.response;
        return JSON.stringify(result.incomplete_details?.reason === "content_filter"
          ? { ...result, output: [] } : result);
      }
      continue;
    }
    const choice = event.choices?.[0];
    if (choice?.error) throw new Error("The Provider returned a stream error");
    if (typeof event.id === "string" && event.id) id ??= event.id;
    if (typeof choice?.delta?.content === "string") {
      text += choice.delta.content;
      await partial?.(text);
    }
    if (typeof choice?.delta?.refusal === "string") refusal += choice.delta.refusal;
    if (typeof choice?.delta?.title === "string") title += choice.delta.title;
    // DeepSeek sends the complete calls and annotations in the finishing delta.
    if (Array.isArray(choice?.delta?.server_tool_calls)) serverCalls = choice.delta.server_tool_calls;
    if (Array.isArray(choice?.delta?.annotations)) annotations = choice.delta.annotations;
    if (typeof choice?.finish_reason === "string") finish = choice.finish_reason;
    if (event.usage) usage = event.usage;
  }
  throw new Error("The model response ended before its final stream frame");
}
