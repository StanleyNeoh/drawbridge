import type { ChatRecordV1, EvidenceHistory, UUID } from "../../shared/forest-contracts";
import { providerToolDefinitions, UnsupportedContext, type ModelProvider, type PartialAnswer } from "../../shared/provider-contracts";
import type { AttemptTrafficContext, NextAttemptCall } from "../../shared/model-calls";
import { requestAnchorContext, type RequestedPdfPages } from "../../shared/tool-contracts/request-anchor-context";
import { resolveLocalCitations, validatedCitations } from "../context/citations";
import type { ResearchStore } from "../context/local-evidence";
import { conversationTools, type ConversationToolRegistry } from "../tools";
import type { RecognizeImage } from "../tools/ocr-to-markdown";
import { prepareConversationRequest, type ConversationRequestInput } from "./request";
import { researchNodes } from "../../nodes/research";

interface AnswerStore extends ResearchStore {
  readChat(id: string): Promise<ChatRecordV1>;
}

type InspectRequest = NonNullable<Parameters<ModelProvider["answer"]>[2]>;

export class ConversationAnswer {
  constructor(private readonly store: AnswerStore,
    private readonly provider: Pick<ModelProvider, "answer" | "answerHosted" | "clarifyCitations">,
    private readonly recognizeImage?: RecognizeImage, private readonly root?: string,
    private readonly tools: ConversationToolRegistry = conversationTools) {}

  async run(input: ConversationRequestInput, questionId: UUID, label: string, signal: AbortSignal, includeTitle: boolean,
    inspect: InspectRequest, recordEvidence: (history: EvidenceHistory) => Promise<void>, nextAttemptCall: NextAttemptCall, partial?: PartialAnswer) {
    const { chat } = input;
    const prepared = await prepareConversationRequest(this.store, input, questionId, signal, {
      tools: this.tools, canRecognizeImage: this.recognizeImage !== undefined,
    });
    const { request, messageEvidence, research } = prepared;
    if (includeTitle) request.includeTitle = true;
    const traffic: AttemptTrafficContext = { root: this.root, conversation: { id: chat.id, label }, nextAttemptCall };
    const { reply, outcome } = await this.answerWithContext(prepared, chat, questionId, traffic, signal, inspect, recordEvidence, partial);
    if (reply.status !== "completed") return { ...reply, evidence: research.history };

    const output = outcome?.kind === "markdown-file" ? outcome : undefined;
    const markdownEdit = outcome?.kind === "markdown-edit" ? outcome.edit : undefined;
    const extraction = outcome?.kind === "markdown-edit" ? outcome.extraction : undefined;
    const text = reply.answer.text.trim() ? reply.answer.text
      : extraction ? "Markdown section saved. Review the proposed link."
      : output ? "Markdown file saved." : markdownEdit ? "Suggested edits are ready for review." : undefined;
    if (!text) throw new Error("The model did not return an answer.");

    const clarify = this.provider.clarifyCitations;
    const checkedRevisions = new Map<string, Promise<string | undefined>>();
    const local = reply.answer.research
      ? await resolveLocalCitations(text, reply.answer.research.localCitations, research.history.sources, messageEvidence,
        clarify && (input => clarify(input, signal, inspect, traffic)), async anchor => {
          signal.throwIfAborted();
          const id = anchor.source.resourceId;
          let revision = checkedRevisions.get(id);
          if (!revision) {
            revision = this.store.readResource(id).then(file => file.resource.revision, () => undefined);
            checkedRevisions.set(id, revision);
          }
          return await revision === anchor.revision;
        }) : undefined;
    if (reply.answer.web) research.history.sources.push(...reply.answer.web.sources);
    if (local) research.history.sources = [...research.history.sources.filter(source => source.kind !== "local"), ...local.sources];
    research.history.citations = validatedCitations(text, [...reply.answer.citations, ...(local?.citations ?? [])], research.history);
    return { status: "completed" as const, text, evidence: research.history, title: reply.answer.title, output, markdownEdit, extraction };
  }

  private async answerWithContext(prepared: Awaited<ReturnType<typeof prepareConversationRequest>>, chat: ChatRecordV1,
    questionId: UUID, traffic: AttemptTrafficContext, signal: AbortSignal, inspect: InspectRequest,
    recordEvidence: (history: EvidenceHistory) => Promise<void>, partial?: PartialAnswer) {
    const answer = prepared.allowWeb ? this.provider.answerHosted ?? this.provider.answer : this.provider.answer;
    const { research } = prepared;
    let { request, toolSource } = prepared;
    let title: string | undefined;
    const previousRequests: RequestedPdfPages[] = [];
    const windows: RequestedPdfPages[] = [];
    let stopped: string | undefined;
    let previous: Pick<typeof prepared, "request" | "toolSource" | "research"> | undefined;
    const maxRequests = 4;
    for (let round = 0; ; round++) {
      signal.throwIfAborted();
      if (round >= maxRequests || stopped) {
        request = {
          ...request,
          research: { ...request.research, tools: request.research.tools.filter(name => name !== requestAnchorContext.name) },
          [providerToolDefinitions]: request[providerToolDefinitions]?.filter(tool => tool.name !== requestAnchorContext.name),
        };
      }
      if (research.pdf) {
        windows.push(research.pdf.window);
        const pdfContext = {
          ...research.pdf,
          previousWindows: windows.slice(0, -1),
          ...(stopped && { stopped }),
          textPages: request.evidence.flatMap(item => item.kind === "text" && item.location?.kind === "pdf" ? [item.location.page] : []),
          imagePages: request.evidence.flatMap(item => item.kind === "image" && item.page ? [item.page] : []),
          previousRequests: [...previousRequests],
          remainingCalls: request.research.tools.includes(requestAnchorContext.name) ? maxRequests - round : 0,
        };
        request = { ...request, research: { ...request.research, pdfContext } };
      }
      const reply = await answer.call(this.provider, {
        ...request,
        ...(round > 0 && { includeTitle: false }),
        ...(research.history.skipped.length ? { contextStatus: research.history.skipped } : {}),
      }, signal, inspect, traffic, partial).catch(error => {
        if (!(error instanceof UnsupportedContext) || !previous) throw error;
        return { status: "failed", code: "unavailable", statusMessage: error.message, contextRejected: true } as const;
      });
      if (previous && reply.status === "failed" && reply.contextRejected && reply.statusMessage) {
        stopped = reply.statusMessage;
        windows.pop();
        ({ request, toolSource } = previous);
        Object.assign(research, previous.research);
        previous = undefined;
        (research.history.toolActivity ??= []).push({ label: stopped, status: "skipped" });
        await recordEvidence(research.history);
        continue;
      }
      previous = undefined;
      if (reply.status !== "completed") return { reply };
      if (reply.answer.text) await partial?.(reply.answer.text);
      if (!round) title = reply.answer.title;
      if (reply.answer.web) {
        research.history.searches.push(...reply.answer.web.searches);
        (research.history.webActivity ??= []).push(...reply.answer.web.activity);
      }
      const outcome = await this.tools.execute(reply.answer.research?.toolCalls ?? [], request.research.tools, {
        signal,
        ...toolSource,
        readResource: id => this.store.readResource(id),
        recognizeImage: this.recognizeImage && ((bytes, name, signal) =>
          this.recognizeImage!(bytes, name, signal, traffic)),
      });
      if (outcome?.kind === "request-anchor-context") {
        const { range } = outcome;
        previousRequests.push(range);
        const anchor = chat.reference?.anchor;
        const window = research.pdf && researchNodes.pdf.requestedWindow(range, research.pdf.pageCount,
          anchor && "source" in anchor ? anchor : undefined);
        if (!research.pdf || range.from > research.pdf.pageCount) stopped = "Requested pages outside the PDF";
        else if (windows.some(item => item.from === window?.from && item.to === window.to)) stopped = "Window already supplied";
        if (stopped) {
          (research.history.toolActivity ??= []).push({ label: stopped, status: "skipped" });
          await recordEvidence(research.history);
          continue;
        }
        const updated = await prepareConversationRequest(this.store, { chat, history: prepared.history }, questionId, signal, {
          tools: this.tools, canRecognizeImage: this.recognizeImage !== undefined, requestedPages: range,
        });
        previous = { request, toolSource, research: { ...research,
          history: { ...research.history, toolActivity: [...research.history.toolActivity ?? []] } } };
        Object.assign(research.history, {
          sources: updated.research.history.sources,
          skipped: updated.research.history.skipped,
        });
        (research.history.toolActivity ??= []).push({
          label: `Anchor Context · PDF pages ${range.from}–${range.to}`,
          status: updated.research.payload.length ? "completed" : "skipped",
        });
        research.payload = updated.research.payload;
        research.pdf = updated.research.pdf;
        request = { ...request, evidence: research.payload, research: updated.request.research, [providerToolDefinitions]: updated.request[providerToolDefinitions] };
        toolSource = updated.toolSource;
        await recordEvidence(research.history);
        continue;
      }
      return { reply: title ? { ...reply, answer: { ...reply.answer, title } } : reply, outcome };
    }
  }
}
