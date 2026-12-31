import { messageText, sourceContextText } from "../../research/prompts/source-context";
import { messageModelFiles } from "../../shared/model-files";
import { UnsupportedContext, type ChatProviderRequest } from "../../shared/provider-contracts";
import { parseResearchResponse, researchInstructions, researchTools } from "../../research/prompts/research-reply";
import { exchangeChat, type ChatTransport } from "../chat/exchange";
import { partialAnswerText } from "../chat/partial-answer";
import { responseText } from "../chat/response-body";
import { anthropicStream } from "./stream";

export function answerAnthropic(request: ChatProviderRequest, signal: AbortSignal,
  options: Omit<ChatTransport, "provider" | "baseUrl">) {
  if (request.evidence.some(source => source.kind === "image") || request.messages.some(message => messageModelFiles(message).length)) {
    return Promise.reject(new UnsupportedContext("Anthropic Conversations currently support text context only. Select text or choose a compatible Model."));
  }
  return exchangeChat<string>(request, signal, { ...options, provider: "anthropic", baseUrl: "https://api.anthropic.com/" }, key => {
    const context = sourceContextText(request);
    return {
      endpoint: "v1/messages",
      headers: { "x-api-key": key, "anthropic-version": "2026-10-21" },
      body: {
        model: options.model, stream: true, max_tokens: 8192,
        system: researchInstructions("structured", request),
        messages: [
          ...(context ? [{ role: "user", content: context }] : []),
          ...request.messages.map(message => ({ role: message.role, content: messageText(message) })),
        ],
      },
      async read(response, active) {
        const text = response.headers.get("content-type")?.includes("text/event-stream")
          ? await anthropicStream(response, active, options.partial && (text => options.partial!(partialAnswerText(text, true, false))))
          : await responseText(response, active);
        return { snapshot: text, payload: text };
      },
      answer(text) {
        const message = JSON.parse(text);
        if (message.stop_reason === "refusal") return { status: "failed", code: "content-filter" };
        if (message.type !== "message" || message.stop_reason !== "end_turn" || !Array.isArray(message.content)
          || !message.content.length || message.content.some((block: { type?: string; text?: unknown }) => !["text", "thinking", "redacted_thinking"].includes(block.type ?? "") || (block.type === "text" && typeof block.text !== "string"))) {
          throw new Error("Incomplete Anthropic answer");
        }
        const research = parseResearchResponse(message.content.filter((block: { type: string }) => block.type === "text").map((block: { text: string }) => block.text).join(""), new Set(), request.research?.tools, researchTools(request));
        return { status: "completed", answer: { text: research.answerMarkdown, research, citations: [] } };
      },
    };
  });
}
