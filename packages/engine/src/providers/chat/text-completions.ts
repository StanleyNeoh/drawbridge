import { messageText, sourceContextText } from "../../research/prompts/source-context";
import { modelCatalog } from "../../shared/model-catalog";
import { messageModelFiles } from "../../shared/model-files";
import { UnsupportedContext, type ChatProviderRequest } from "../../shared/provider-contracts";
import { parseResearchResponse, researchInstructions, researchTools } from "../../research/prompts/research-reply";
import { responseFormat } from "./response-format";
import { exchangeChat, type ChatProtocol, type ChatTransport } from "./exchange";
import { openAIStream } from "./openai-stream";
import { partialAnswerText } from "./partial-answer";
import { responseText } from "./response-body";

interface TextChatTransport extends ChatTransport {
  bodyFields: Record<string, unknown>;
  httpFailure?: ChatProtocol<string>["httpFailure"];
  rejectEmbeddedErrors?: boolean;
}

export function answerTextChatCompletions(request: ChatProviderRequest, signal: AbortSignal, options: TextChatTransport) {
  const label = modelCatalog[options.provider].label;
  if (request.evidence.some(source => source.kind === "image") || request.messages.some(message => messageModelFiles(message).length)) {
    return Promise.reject(new UnsupportedContext(label + " Conversations currently support text context only. Select text or choose a compatible Model."));
  }
  return exchangeChat<string>(request, signal, options, key => {
    const context = sourceContextText(request);
    const headers: Record<string, string> = {};
    if (key) headers.Authorization = "Bearer " + key;
    return {
      endpoint: "chat/completions",
      headers,
      body: {
        model: options.model, stream: true, stream_options: { include_usage: true }, ...options.bodyFields,
        response_format: responseFormat(options.model, request),
        messages: [
          { role: "system", content: researchInstructions("structured", request) },
          ...(context ? [{ role: "user", content: context }] : []),
          ...request.messages.map(message => ({ role: message.role, content: messageText(message) })),
        ],
      },
      httpFailure: options.httpFailure,
      async read(response, active) {
        const text = response.headers.get("content-type")?.includes("text/event-stream")
          ? await openAIStream(response, "chat/completions", active, options.partial && (text => options.partial!(partialAnswerText(text, true, false))))
          : await responseText(response, active);
        return { snapshot: text, payload: text };
      },
      answer(text) {
        const payload = JSON.parse(text);
        const choice = payload.choices?.[0];
        if (options.rejectEmbeddedErrors && (payload.error || choice?.error)) throw new Error(label + " returned an answer error");
        if (choice?.finish_reason === "content_filter" || choice?.message?.refusal) return { status: "failed", code: "content-filter" };
        if (choice?.finish_reason !== "stop" || typeof choice.message?.content !== "string") throw new Error("Incomplete " + label + " answer");
        const research = parseResearchResponse(choice.message.content, new Set(), request.research?.tools, researchTools(request));
        return { status: "completed", answer: { text: research.answerMarkdown, research, citations: [] } };
      },
    };
  });
}
