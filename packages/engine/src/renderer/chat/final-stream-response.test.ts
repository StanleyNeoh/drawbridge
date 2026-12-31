import { expect, test } from "bun:test";
import { finalStreamResponse } from "./final-stream-response";
const stream = (...events: unknown[]) => events.map(event => `data: ${typeof event === "string" ? event : JSON.stringify(event)}\r\n\r\n`).join("");
test("assembles chat content and tool arguments", () => {
  const result = finalStreamResponse(stream(
    { id: "req", choices: [{ index: 0, delta: { role: "assistant", content: "Hello ", tool_calls: [{ index: 0, id: "call", type: "function", function: { name: "find", arguments: '{"q":' } }] } }] },
    { choices: [{ index: 0, delta: { content: "world", tool_calls: [{ index: 0, function: { arguments: '"x"}' } }] }, finish_reason: "tool_calls" }] },
    { choices: [], usage: { total_tokens: 3 } }, "[DONE]")) as any;
  expect(result.choices[0].message).toEqual({ role: "assistant", content: "Hello world", tool_calls: [{ index: 0, id: "call", type: "function", function: { name: "find", arguments: '{"q":"x"}' } }] });
  expect(result.usage.total_tokens).toBe(3);
});
test("uses the terminal Responses object", () => {
  expect(finalStreamResponse(stream({ type: "response.output_text.delta", delta: "hi" }, { type: "response.completed", response: { id: "r" } }))).toEqual({ id: "r" });
});
test("assembles Messages blocks and usage", () => {
  expect(finalStreamResponse(stream({ type: "message_start", message: { id: "m", content: [], usage: { input_tokens: 2 } } },
    { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
    { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "Hi" } },
    { type: "message_delta", delta: { stop_reason: "end_turn" }, usage: { output_tokens: 1 } }, { type: "message_stop" })))
    .toEqual({ id: "m", content: [{ type: "text", text: "Hi" }], stop_reason: "end_turn", usage: { input_tokens: 2, output_tokens: 1 } });
});
test("does not present incomplete or unsupported streams as final", () => {
  expect(finalStreamResponse(stream({ choices: [{ delta: { content: "partial" } }] }))).toBeUndefined();
  expect(finalStreamResponse('data: {"type":"response.completed","response":{}}\n')).toBeUndefined();
  expect(finalStreamResponse(stream({ type: "unknown" }, "[DONE]"))).toBeUndefined();
});
