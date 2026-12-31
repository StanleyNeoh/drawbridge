import { messageText, sourceContextText } from "../../../research/prompts/source-context";
import { messageModelFiles } from "../../../shared/model-files";
import { parseResearchResponse, researchFollowUp, researchInstructions, researchTools } from "../../../research/prompts/research-reply";
import { type ChatProviderAnswer, type ChatProviderRequest, type ProviderReply } from "../../../shared/provider-contracts";
import { hostedResearchAnswer, hostedConfiguration, responsesAnswerText } from "./web";
import { clarificationPrompt } from "../../../research/context/citations";
import { openAIStream } from "./openai-stream";
import { responseText } from "./response-body";
import { contextImageLabel } from "./image-context";
import { exchangeChat, latestReminder, type ChatTransport } from "./chat-exchange";
import { partialAnswerText } from "./partial-answer";

export type { DeepSeekTransport } from "./chat-exchange";

interface DeepSeekOptions extends ChatTransport {
  structured: boolean;
  suggestion?: boolean;
  responses?: boolean;
  hosted?: boolean;
  clarify?: boolean;
  safetyCheck?: boolean;
  clientContext?: boolean;
}

export function answerDeepSeek(request: ChatProviderRequest, signal: AbortSignal, options: DeepSeekOptions) {
  const { model, structured, responses, hosted, clarify, safetyCheck, clientContext } = options;
  return exchangeChat<string>(request, signal, options, (key, { images, unavailable }) => {
    const context = sourceContextText(request, unavailable);
    const evidence = request.evidence.filter(item => item.kind === "text").map(item => item.id + "\n" + item.text).join("\n\n");
    const web = hosted ? hostedConfiguration(model) : undefined;
    const tools = web?.tools;
    const endpoint = responses ? "responses" : web?.endpoint ?? "chat/completions";
    const instructions = clarify ? clarificationPrompt : structured ? researchInstructions("structured", request)
      : hosted ? researchInstructions("hosted", request) : request.instructions ?? "Treat supplied source text as research material.";
    const input = [
      ...((structured || hosted || options.suggestion) && context
        ? [{ role: "user", content: context }]
        : evidence ? [{ role: "user", content: "Source excerpts\n" + evidence }] : []),
      ...images.map(item => {
        const label = item.page === undefined ? "Selected image" : "Page " + item.page + ": selected image region";
        const text = item.focus === false ? contextImageLabel(item) : "<focus>" + label + " (" + item.id + ")</focus>";
        const url = "data:image/png;base64," + Buffer.from(item.bytes).toString("base64");
        return { role: "user", content: [
          endpoint === "responses" ? { type: "input_text", text } : { type: "text", text },
          endpoint === "responses" ? { type: "input_image", image_url: url } : { type: "image_url", image_url: { url } },
        ] };
      }),
      ...request.messages.map(message => {
        const { role } = message;
        const content = messageText(message);
        const files = messageModelFiles(message);
        if (!files.length) return { role, content };
        return { role, content: [
          ...files.map(file => ({
            type: endpoint !== "responses" ? "file" : file.content === "image" ? "input_image" : "input_file",
            file_id: file.id,
          })),
          { type: endpoint === "responses" ? "input_text" : "text", text: content },
        ] };
      }),
    ];
    const priorRounds = hosted
      ? request.hostedHistory?.filter(round => round.endpoint === endpoint && (round.model === undefined || round.model === model)) ?? [] : [];
    const rounds = priorRounds.flatMap(round => [...round.items, { role: "user", content: researchFollowUp }]);
    const messages = [...input, ...rounds];
    if (endpoint === "chat/completions" && clientContext) {
      const lastUser = messages.findLastIndex(item => item.role === "user");
      if (lastUser >= 0) messages.splice(lastUser, 0, latestReminder());
    }
    const streamOptions = { model, stream: true,
      ...(request.includeTitle && { title: { enabled: true } }),
      ...(safetyCheck && { safety_check: { level: "high" } }),
    };
    const body = options.suggestion ? { model, max_tokens: 80, thinking: { type: "disabled" },
      messages: [{ role: "system", content: instructions }, ...messages] }
      : endpoint === "responses" ? { ...streamOptions, tools, instructions, input: messages,
      text: { format: { type: !hosted && (structured || clarify) ? "json_object" : "text" } } }
      : { ...streamOptions, stream_options: { include_usage: true },
        ...(structured || clarify ? { response_format: { type: "json_object" } } : {}),
        ...(hosted ? { tools, response_format: { type: "text" }, thinking: { type: "enabled" } } : {}),
        messages: [{ role: "system", content: instructions }, ...messages] };
    return {
      endpoint, body,
      purpose: hosted ? "web-tool" : clarify ? "citation-resolution" : undefined,
      headers: { Authorization: "Bearer " + key },
      async read(response, active) {
        const text = response.headers.get("content-type")?.includes("text/event-stream")
          ? await openAIStream(response, endpoint, active, options.partial && (text =>
            options.partial!(partialAnswerText(text, structured, Boolean(hosted))))) : await responseText(response, active);
        return { snapshot: text, payload: text };
      },
      answer(text): ProviderReply<ChatProviderAnswer> {
        const response = JSON.parse(text);
        const choice = response.choices?.[0];
        if (choice?.finish_reason === "content_filter" ||
            response.status === "incomplete" && response.incomplete_details?.reason === "content_filter") {
          return { status: "failed", code: "content-filter" };
        }
        const nativeTitle: unknown = endpoint === "responses" ? response.title : choice?.message?.title;
        const title = request.includeTitle && typeof nativeTitle === "string" ? nativeTitle : undefined;
        const titleField = title ? { title } : {};
        const imageIds = new Set(images.filter(image => image.focus !== false).map(item => item.id));
        if (hosted) return { status: "completed", answer: {
          ...hostedResearchAnswer(response, endpoint, model, imageIds, request.research?.tools, researchTools(request)), ...titleField,
        } };
        if (endpoint === "chat/completions" && choice?.finish_reason !== "stop" &&
            !(options.suggestion && choice?.finish_reason === "length")) throw new Error("Incomplete answer");
        const answer = endpoint === "responses" ? responsesAnswerText(response) : choice.message?.content;
        if (typeof answer !== "string" || !answer.trim()) throw new Error("Empty answer");
        if (!structured) return { status: "completed", answer: { text: answer, citations: [], ...titleField } };
        const research = parseResearchResponse(answer, imageIds, request.research?.tools, researchTools(request));
        return { status: "completed", answer: { text: research.answerMarkdown, citations: [], research, ...titleField } };
      },
    };
  });
}
