import { messageModelFiles } from "../../../shared/model-files";
import type { WritingContext } from "../../../shared/markdown-suggestions";
import { parseMarkdownEdits } from "../../../research/writing/edits";
import { deepSeekTraffic } from "../protocol/traffic";
import { answerDeepSeek } from "../protocol/requests";
import { markdownEditRequest } from "../../../research/prompts/markdown-edit";
import { markedWritingRequest } from "../../../research/prompts/markdown-suggestion";
import { deepSeekImageContext } from "../protocol/image-context";
import { completeDeepSeek } from "../protocol/writing";
import type { ChatProviderRequest, ConversationSelection, MarkdownProviderRequest, ModelProvider } from "../../../shared/provider-contracts";
import type { TrafficContext } from "../../../shared/model-calls";
import type { createProviderFiles } from "./files";
import type { DeepSeekTransport } from "../protocol/requests";
import type { ProviderTrafficRecorder } from "../../traffic";
import type { ProviderCredentials } from "../../credentials";

export function createModelRequests(settings: ProviderCredentials, transport: DeepSeekTransport,
  history: ProviderTrafficRecorder, resolve: ReturnType<typeof createProviderFiles>["resolve"]) {
  const { credential } = settings;
  async function answer(request: ChatProviderRequest, signal: AbortSignal, mode: "structured" | "plain" | "hosted" | "clarification" | "suggestion",
    feature: string, traffic?: TrafficContext, save?: Parameters<ModelProvider["answer"]>[2], partial?: Parameters<ModelProvider["answer"]>[4],
    selection?: ConversationSelection) {
    const revision = selection?.revision ?? settings.revision();
    const references = request.messages.flatMap(messageModelFiles);
    if (references.length) {
      const files = await resolve(references, { ...traffic, signal,
        inlineImages: request.evidence.filter(item => item.kind === "image"),
      }, selection);
      let offset = 0;
      request = { ...request, messages: request.messages.map(message => {
        const count = messageModelFiles(message).length;
        if (!count) return message;
        const modelFiles = files.slice(offset, offset + count);
        offset += count;
        return { ...message, modelFile: undefined, modelFiles };
      }) };
    }
    const model = selection?.model ?? settings.status().model;
    const active = AbortSignal.any([signal, settings.signal()]);
    return history.request(transport, { ...traffic, feature, responseMetadata: deepSeekTraffic }, save, ({ inspect, transport }) => answerDeepSeek(request, active, {
      model,
      readKey: () => credential(revision).key,
      structured: mode === "structured", hosted: mode === "hosted", clarify: mode === "clarification",
      suggestion: mode === "suggestion",
      inspect, transport, partial,
    }));
  }
  const propose = async (request: MarkdownProviderRequest, signal: AbortSignal, traffic?: TrafficContext) => {
    const feature = "Markdown edit proposal";
    const reply = await answer(markdownEditRequest(request), signal, "plain", feature, traffic);
    if (reply.status !== "completed") return reply;
    return parseMarkdownEdits(reply.answer.text, request);
  };
  async function complete(context: WritingContext, traffic?: TrafficContext, cancellation = AbortSignal.timeout(30_000)) {
    const feature = "Writing suggestion";
    const model = settings.status().model;
    if (model === "mock") throw new Error("Choose a DeepSeek Model.");
    if (context.mode === "full" || context.parent) {
      const { marker, request } = markedWritingRequest(context);
      if (deepSeekImageContext(request, model).blocked) throw new Error("Choose DeepSeek Flash to include the selected image.");
      const reply = await answer(request, cancellation, "suggestion", feature, traffic, undefined, undefined,
        { model, revision: settings.revision() });
      if (reply.status === "failed" && reply.statusMessage) throw new Error(reply.statusMessage);
      if (reply.status !== "completed" || reply.answer.text.includes(marker)) throw new Error("Writing suggestion unavailable");
      return reply.answer.text.slice(0, 300);
    }
    const { key, signal } = settings.currentCredential();
    return history.request(transport, { ...traffic, feature, responseMetadata: deepSeekTraffic }, undefined, ({ transport, inspect }) =>
      completeDeepSeek(transport, model, key, AbortSignal.any([signal, cancellation]), context.prefix, context.suffix, inspect));
  }
  const hosted: ModelProvider["answer"] = (request, signal, inspect, traffic, partial, selection) =>
    answer(request, signal, "hosted", traffic?.conversation ? "Conversation reply" : "Web research", traffic, inspect, partial, selection);
  const clarify: NonNullable<ModelProvider["clarifyCitations"]> = async (citations, signal, inspect, traffic, selection) => {
    const reply = await answer({ messages: [{ role: "user", text: JSON.stringify({ citations }) }], evidence: [] },
      signal, "clarification", "Citation resolution", traffic, inspect, undefined, selection);
    return reply.status === "completed" ? reply.answer.text : undefined;
  };
  const provider: ModelProvider = {
    titleInAnswer: true,
    answer: (request, signal, inspect, traffic, partial, selection) =>
      answer(request, signal, "structured", "Conversation reply", traffic, inspect, partial, selection),
    answerHosted: hosted,
    clarifyCitations: clarify,
  };
  return { provider, propose, complete };
}
