import { serverEvents } from "../chat/sse";

export async function anthropicStream(response: Response, signal: AbortSignal, partial?: (text: string) => Promise<void>) {
  if (!response.body) throw new Error("The model response has no stream");
  let message: Record<string, unknown> | undefined;
  const blocks: Array<{ type: string; text?: string }> = [];
  let usage = {};
  for await (const frame of serverEvents(response.body, signal)) {
    const event = JSON.parse(frame);
    if (event.type === "error") throw new Error("The Provider returned a stream error");
    if (event.type === "message_start") { message = event.message; usage = event.message?.usage ?? {}; }
    if (event.type === "content_block_start") blocks[event.index] = { ...event.content_block };
    if (event.type === "content_block_delta" && event.delta?.type === "text_delta") {
      const block = blocks[event.index];
      if (!block || block.type !== "text" || typeof event.delta.text !== "string") throw new Error("Invalid Anthropic text delta");
      block.text = (block.text ?? "") + event.delta.text;
      await partial?.(blocks.filter(block => block.type === "text").map(block => block.text ?? "").join(""));
    }
    if (event.type === "message_delta" && message) {
      Object.assign(message, event.delta);
      usage = { ...usage, ...event.usage };
    }
    if (event.type === "message_stop" && message) return JSON.stringify({ ...message, content: blocks, usage });
  }
  throw new Error("The model response ended before its final stream frame");
}
