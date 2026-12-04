import { createHash, randomUUID } from "node:crypto";
import {
  parseDocumentRevision, parseUuid, referenceAt, type ChatAttemptV1, type ChatMessage, type ChatRequestSnapshot,
  type ChatRecordV1, type ResourceRecord,
  type SourceAnchorV1, type TreeRecordV1, type UUID, type ResearchScope,
} from "../../shared/forest-contracts";
import { chatTitle, type ChatSummary } from "../../shared/chat-summary";
import type { HostOperations } from "../../shared/host-contracts";
import type { ChatProviderRequest, ModelProvider, ProviderMessage } from "../../shared/provider-contracts";
import { eligible, emptyResearch, focused, policy, retrieve, type ResearchResult, type ResearchStore } from "../context/source-context";
import { resolveLocalCitations, validatedCitations, type MessageEvidence } from "../context/citations";
import { MockProvider } from "../../providers/mock-provider";
import { cheatsheetRequest, isRasterise, parseRasterise } from "../writing/cheatsheet";
import { enabledTools, nodeDefinitions } from "../../shared/nodes";
import { createMarkdownFile } from "../../shared/tools/create-markdown-file";
import { editInline } from "../../shared/tools/edit-inline";
import { ocrToMarkdown } from "../../shared/tools/ocr-to-markdown";
import { proposeMarkdownEdits } from "../../shared/tools/propose-markdown-edits";
import { requestAnchorContext, type RequestedPdfPages } from "../../shared/tools/request-anchor-context";
import { prepareConversationMarkdownEdit } from "../writing/edits";
import { publishCheatsheet, type CheatsheetStore } from "../tools/create-cheatsheet";
import { ImageOcrFailure, recognizeImageMarkdown, type ImageOcrOutput, type RecognizeImage } from "../tools/ocr-to-markdown";
import { conversation, conversationContext } from "../nodes/conversation";
import { validRange } from "../context/ranges";

interface JobStore extends ResearchStore, CheatsheetStore {
  chatSummaries(): Promise<ChatSummary[]>;
  readTree(id: string): Promise<TreeRecordV1>;
  readResource(id: string): Promise<{ resource: ResourceRecord; content: string | Uint8Array }>;
  readChat(id: string): Promise<ChatRecordV1>;
  updateChat(id: string, update: (current: ChatRecordV1 | null) => ChatRecordV1): Promise<ChatRecordV1>;
  createChat(record: ChatRecordV1, tree: TreeRecordV1, markdownApproval?: string): Promise<ChatRecordV1>;
  publishMarkdownFile(chatId: UUID, attemptId: UUID, content: string, answer: ChatMessage,
    output: { title: string; evidence: ResearchResult["history"]; conversationTitle?: string }, sourceImage?: ImageOcrOutput): Promise<void>;
}

type Target = HostOperations["chat.ask"]["input"]["target"];
type Job = { chatId: UUID; questionId: UUID; attemptId: UUID; controller: AbortController; nativeTitle?: boolean; committing?: boolean };
type Turn = ChatRecordV1["turns"][number];
const uuid = () => parseUuid(randomUUID());
const now = () => new Date().toISOString();
function message(text: string, preserveText = false): ChatMessage {
  if (!preserveText) text = text.replace(/\r\n?/g, "\n");
  return { id: uuid(), text, revision: parseDocumentRevision("sha256:" + createHash("sha256").update(text).digest("hex")), createdAt: now() };
}

function currentChat(chat: ChatRecordV1 | null): ChatRecordV1 {
  if (!chat) throw new Error("Chat is unavailable");
  return chat;
}

function inProgress(attempt: ChatAttemptV1) {
  return attempt.status === "queued" || attempt.status === "running";
}

const cleanTitle = (title: string | undefined) => title?.trim().replace(/\s+/g, " ").slice(0, 80).trimEnd();

export class ForestJobs {
  private readonly active = new Map<UUID, Job>();
  private readonly labels = new Map<UUID, { controller: AbortController; done: Promise<void> }>();
  constructor(private readonly store: JobStore, private readonly provider: ModelProvider = new MockProvider(),
    private readonly recognizeImage?: RecognizeImage, private readonly root?: string) {}

  async ask(resourceOrTarget: string | null | Target, question: string, chatId?: string, scope?: ResearchScope,
    modelFile?: import("../../shared/model-files").ModelFileReference, markdownApproval?: string) {
    if (typeof question !== "string" || !question.trim()) throw new Error("A question is required");
    const target = typeof resourceOrTarget === "object" ? resourceOrTarget : null;
    const continuing = target?.kind === "continue" ? target.chatId : chatId;
    const rasterise = isRasterise(question);
    if (rasterise) {
      if (!continuing) throw new Error("Start the conversation before creating a cheat sheet.");
      parseRasterise(question);
    }
    const sourcePage = scope?.sourcePage;
    const turn: Turn = { question: { ...message(question.trim()), ...(modelFile && { modelFile }) },
      ...(sourcePage !== undefined && Number.isSafeInteger(sourcePage) && sourcePage >= 0 ? { sourcePage } : {}),
      attempt: { id: uuid(), status: "queued", startedAt: now() } };
    let chat: ChatRecordV1;
    if (continuing !== undefined) {
      chat = await this.store.updateChat(parseUuid(continuing), old => {
        const record = currentChat(old);
        if (record.turns.some(item => inProgress(item.attempt))) throw new Error("A question is already running in this chat");
        if (rasterise && !record.turns.some(item => item.attempt.status === "completed")) throw new Error("A completed conversation answer is required");
        return { ...record, turns: [...record.turns, turn] };
      });
    } else {
      const id = uuid();
      const record = { version: 1, id, turns: [turn],
        ...(this.provider.titleInAnswer || this.provider.generateLabel ? { labelOrigin: "pending" } : {}),
      } as const satisfies Omit<ChatRecordV1, "treeId">;
      if (target?.kind === "branch" || target?.kind === "unanchored-branch") {
        const anchor = target.kind === "branch" ? target.anchor : undefined;
        const ancestor = await this.store.readChat(parseUuid(target.kind === "branch" ? target.anchor.chatId : target.chatId));
        if (anchor) conversation(ancestor, parseUuid(anchor.messageId), anchor);
        chat = await this.store.updateChat(id, () => ({
          ...record, treeId: ancestor.treeId,
          reference: anchor ? referenceAt(anchor) : { parent: { kind: "chat", id: ancestor.id } },
        }));
      } else {
        const treeId = uuid();
        const anchor = target?.kind === "source" ? target.anchor : undefined;
        const resourceId = anchor?.source.resourceId ?? (typeof resourceOrTarget === "string" ? resourceOrTarget : null);
        let tree: TreeRecordV1 = { version: 1, id: treeId, root: { kind: "chat", chatId: id }, title: turn.question.text.slice(0, 80), overrides: {} };
        let reference = anchor ? referenceAt(anchor) : undefined;
        if (resourceId !== null) {
          const manifest = await this.store.readManifest();
          const resource = manifest.resources.find(file => file.resourceId === parseUuid(resourceId));
          if (!resource) throw new Error("Forest node is unavailable");
          const existing = manifest.trees.find(item => item.root.kind !== "chat" && item.root.resourceId === resourceId);
          if (anchor) {
            if (!eligible(resource, policy(manifest.settings, existing))) throw new Error("This source is excluded from research");
            const loaded = await this.store.readResource(resourceId);
            validateSource(anchor, loaded.resource, loaded.content);
          }
          const { kind, relativePath, resourceId: key } = resource;
          tree = { ...tree, root: { kind, relativePath, resourceId: key }, title: relativePath.split("/").at(-1)! };
          reference ??= { parent: { kind, id: key } };
        }
        chat = await this.store.createChat({ ...record, ...(reference && { reference }), treeId }, tree, markdownApproval);
      }
      const generate = this.provider.generateLabel;
      if (chat.labelOrigin === "pending" && !this.provider.titleInAnswer && generate) this.generateLabel(chat, generate);
    }
    return this.launch(chat, turn);
  }

  async retry(chatId: string, questionId: string, expectedAttemptId: string) {
    const id = parseUuid(questionId);
    const expected = parseUuid(expectedAttemptId);
    const attempt: ChatAttemptV1 = { id: uuid(), status: "queued", startedAt: now() };
    const chat = await this.store.updateChat(parseUuid(chatId), old => {
      const chat = currentChat(old);
      const turn = chat.turns.at(-1);
      if (!turn || turn.question.id !== id || turn.attempt.id !== expected || inProgress(turn.attempt) || turn.attempt.status === "completed") {
        throw new Error("This question cannot be retried");
      }
      return { ...chat, turns: [...chat.turns.slice(0, -1), { ...turn, attempt }] };
    });
    return this.launch(chat, chat.turns.at(-1)!);
  }

  private launch(chat: ChatRecordV1, turn: Turn) {
    const receipt = { chatId: chat.id, questionId: turn.question.id, attemptId: turn.attempt.id };
    const nativeTitle = chat.labelOrigin === "pending" && chat.turns[0].question.id === turn.question.id && !this.labels.has(chat.id);
    const job = { ...receipt, controller: new AbortController(), nativeTitle };
    this.active.set(job.attemptId, job);
    void this.run(job, chat).catch(() => console.error("Could not persist the mock job outcome"))
      .finally(() => this.active.delete(job.attemptId));
    return receipt;
  }

  private generateLabel(chat: ChatRecordV1, generate: NonNullable<ModelProvider["generateLabel"]>) {
    const controller = new AbortController();
    const done = (async () => {
      let generated: string | undefined;
      try {
        const reply = await generate.call(this.provider, chat.turns[0].question.text, controller.signal,
          { id: chat.id, label: chatTitle(chat) }, this.root);
        generated = cleanTitle(reply);
      } catch { /* The saved first question already supplies a label. */ }
      await this.store.updateChat(chat.id, old => {
        const current = currentChat(old);
        if (current.labelOrigin !== "pending") return current;
        const label = controller.signal.aborted ? undefined : generated;
        return { ...current, label, labelOrigin: label ? "generated" : undefined };
      });
    })().catch(() => {}).finally(() => this.labels.delete(chat.id));
    this.labels.set(chat.id, { controller, done });
  }

  get activeCount() { return this.active.size + this.labels.size; }
  get activeAnswers() { return this.active.size; }

  async cancel(attemptId: string) {
    const job = this.active.get(parseUuid(attemptId));
    if (!job || job.committing) return;
    job.controller.abort();
    await this.transition(job, attempt => ({ ...attempt, status: "canceled", finishedAt: now() }));
  }

  async cancelAll() {
    const labels = [...this.labels.values()];
    for (const { controller } of labels) controller.abort();
    await Promise.all([...this.active.keys()].map(id => this.cancel(id)).concat(labels.map(({ done }) => done)));
  }

  // Invoke once when the host takes ownership of a forest, before accepting new jobs.
  async recoverInterrupted() {
    for (const chat of await this.store.chatSummaries()) {
      const status = chat.latestAttempt?.status;
      if (status !== "queued" && status !== "running" && !chat.labelPending) continue;
      await this.store.updateChat(chat.id, old => {
        const record = currentChat(old);
        return { ...record, ...(record.labelOrigin === "pending" && !this.labels.has(record.id) ? { labelOrigin: undefined } : {}),
          turns: record.turns.map(turn => inProgress(turn.attempt) && !this.active.has(turn.attempt.id)
          ? { ...turn, attempt: { ...turn.attempt, status: "interrupted", finishedAt: now() } } : turn) };
      });
    }
  }

  private async transition(job: Job, change: (attempt: ChatAttemptV1) => ChatAttemptV1, title?: string) {
    return this.store.updateChat(job.chatId, old => {
      const chat = currentChat(old);
      let finishTitle = false;
      const turns = chat.turns.map(turn => {
        if (turn.question.id !== job.questionId || turn.attempt.id !== job.attemptId || !inProgress(turn.attempt)) return turn;
        const attempt = job.controller.signal.aborted
          ? { ...turn.attempt, status: "canceled" as const, finishedAt: now() }
          : change(turn.attempt);
        finishTitle = Boolean(job.nativeTitle) && !inProgress(attempt);
        return { ...turn, attempt };
      });
      if (finishTitle && chat.labelOrigin === "pending") {
        const label = job.controller.signal.aborted ? undefined : cleanTitle(title);
        return { ...chat, turns, label, labelOrigin: label ? "generated" : undefined };
      }
      return { ...chat, turns };
    });
  }

  private async run(job: Job, chat: ChatRecordV1) {
    try {
      const running = await this.transition(job, attempt => ({ ...attempt, status: "running" }));
      if (!running.turns.some(turn => turn.attempt.id === job.attemptId && turn.attempt.status === "running")) return;
      const { request, messages, research, markdown, file } = await this.requestFor(chat, job);
      if (job.nativeTitle && running.labelOrigin === "pending") request.includeTitle = true;
      if (job.controller.signal.aborted) return;
      job.controller.signal.throwIfAborted();
      const inspect = async (snapshot: ChatRequestSnapshot, received = false) => {
        await this.transition(job, attempt => ({ ...attempt, requests: [...(received ? attempt.requests?.slice(0, -1) : attempt.requests) ?? [], snapshot] }));
      };
      const command = chat.turns.find(turn => turn.question.id === job.questionId)!.question.text;
      const cheatsheet = isRasterise(command) ? parseRasterise(command) : undefined;
      if (cheatsheet) {
        if (!request.research.tools.includes(createMarkdownFile.name)) throw new Error("Create Markdown file is disabled in Settings.");
        request.messages.at(-1)!.text = cheatsheetRequest(cheatsheet.topic);
      }
      const answer = (!cheatsheet && this.provider.answerHosted) || this.provider.answer;
      const reply = await this.answerWithContext(answer, request, research, job, running, inspect);
      if (cheatsheet && reply.status === "completed") {
        const calls = reply.answer.research?.toolCalls;
        const call = calls?.length === 1 ? calls[0] : undefined;
        job.controller.signal.throwIfAborted();
        job.committing = true;
        await publishCheatsheet(this.store, call, job.chatId, job.attemptId, cheatsheet.filename, message("Cheatsheet saved."));
        return;
      }
      if (reply.status !== "completed") {
        await this.transition(job, attempt => ({ ...attempt, finishedAt: now(), evidence: research.history, ...reply }));
        return;
      }
      const markdownCalls = reply.answer.research?.toolCalls.filter(call => call.name === createMarkdownFile.name) ?? [];
      const editCalls = reply.answer.research?.toolCalls.filter(call => call.name === editInline.name) ?? [];
      const ocrCalls = reply.answer.research?.toolCalls.filter(call => call.name === ocrToMarkdown.name) ?? [];
      if (markdownCalls.length + editCalls.length + ocrCalls.length > 1) throw new Error("Use one Markdown tool call per Turn.");
      const output = markdownCalls[0];
      const ocr = ocrCalls[0];
      const anchor = running.reference?.anchor;
      const redirectPath = anchor?.kind === "markdown-text" ? anchor.redirectPath : undefined;
      const markdownEdit = editCalls.length && markdown
        ? prepareConversationMarkdownEdit(markdown, editCalls[0], redirectPath) : undefined;
      if (editCalls.length && !markdownEdit) throw new Error("The Parent Markdown Document is unavailable.");
      const text = reply.answer.text.trim() ? reply.answer.text
        : output || ocr ? "Markdown file saved." : markdownEdit ? "Suggested edits are ready for review." : undefined;
      if (!text) throw new Error("The model did not return an answer.");
      const clarify = this.provider.clarifyCitations;
      const checkedRevisions = new Map<string, Promise<string | undefined>>();
      const local = reply.answer.research
        ? await resolveLocalCitations(text, reply.answer.research.localCitations, research.history.sources, messages,
          clarify && (input => clarify(input, job.controller.signal, inspect, { id: chat.id, label: chatTitle(running) }, this.root)), async anchor => {
            job.controller.signal.throwIfAborted();
            const id = anchor.source.resourceId;
            let revision = checkedRevisions.get(id);
            if (!revision) {
              revision = this.store.readResource(id).then(file => file.resource.revision, () => undefined);
              checkedRevisions.set(id, revision);
            }
            return await revision === anchor.revision;
          }) : undefined;
      const response = message(text, true);
      if (reply.answer.web) research.history.sources.push(...reply.answer.web.sources);
      if (local) research.history.sources = [...research.history.sources.filter(source => source.kind !== "local"), ...local.sources];
      research.history.citations = validatedCitations(response.text, [...reply.answer.citations, ...(local?.citations ?? [])], research.history);
      if (output || ocr) {
        if (ocr && (!file || !request.evidence.some(item => item.kind === "image"))) throw new ImageOcrFailure("The source Image is unavailable.");
        const recognized = ocr && file ? await recognizeImageMarkdown(this.store, this.recognizeImage, ocr,
          { reference: chat.reference, revision: file.revision }, job.controller.signal) : undefined;
        job.controller.signal.throwIfAborted();
        job.committing = true;
        try {
          await this.store.publishMarkdownFile(job.chatId, job.attemptId, recognized?.body ?? output!.markdown, response, {
            title: recognized?.title ?? output!.title.trim(), evidence: research.history,
            conversationTitle: job.nativeTitle ? cleanTitle(reply.answer.title) : undefined,
          }, recognized?.sourceImage);
        } catch (error) {
          if (ocr) throw new ImageOcrFailure(error instanceof Error ? error.message : "Image OCR could not be saved.");
          throw error;
        }
        return;
      }
      await this.transition(job, attempt => ({ ...attempt, status: "completed", finishedAt: now(),
        evidence: research.history, answer: response, ...(markdownEdit && { markdownEdit }) }), reply.answer.title);
    } catch (error) {
      const question = chat.turns.find(turn => turn.question.id === job.questionId)?.question.text ?? "";
      const statusMessage = isRasterise(question) ? "Could not save cheatsheet. " + (error instanceof Error ? error.message : "Try again.")
        : error instanceof ImageOcrFailure || error instanceof Error && error.name === "UnavailableModelFile" ? error.message : undefined;
      await this.transition(job, attempt => ({ ...attempt, status: "failed", code: "unavailable", finishedAt: now(), statusMessage }));
    }
  }

  private async answerWithContext(answer: ModelProvider["answer"], request: ChatProviderRequest & { research: NonNullable<ChatProviderRequest["research"]> },
    research: ResearchResult, job: Job, chat: ChatRecordV1,
    inspect: NonNullable<Parameters<ModelProvider["answer"]>[2]>) {
    const signal = job.controller.signal;
    const origin = { id: chat.id, label: chatTitle(chat) };
    let title: string | undefined;
    for (let round = 0; round <= 4; round++) {
      signal.throwIfAborted();
      const reply = await answer.call(this.provider, {
        ...request,
        ...(round > 0 && { includeTitle: false }),
        ...(research.history.skipped.length ? { contextStatus: research.history.skipped } : {}),
      }, signal, inspect, origin, this.root);
      if (reply.status !== "completed") return reply;
      if (!round) title = reply.answer.title;
      if (reply.answer.web) {
        research.history.searches.push(...reply.answer.web.searches);
        (research.history.webActivity ??= []).push(...reply.answer.web.activity);
      }
      const toolCalls = reply.answer.research?.toolCalls ?? [];
      if (toolCalls.some(call => !request.research.tools.includes(call.name))) throw new Error("The model returned a disabled tool.");
      const contextRequest = toolCalls.find(call => call.name === requestAnchorContext.name);
      if (contextRequest) {
        if (round === 4) break;
        if (toolCalls.length !== 1) throw new Error("An Anchor Context request must be sent on its own.");
        const { range } = requestAnchorContext.schema.parse(contextRequest);
        const updated = await this.requestFor(chat, job, range);
        Object.assign(research.history, {
          sources: updated.research.history.sources,
          skipped: updated.research.history.skipped,
        });
        (research.history.toolActivity ??= []).push({
          label: `Anchor Context · PDF pages ${range.from}–${range.to}`,
          status: updated.research.payload.length ? "completed" : "skipped",
        });
        research.payload = updated.research.payload;
        request = { ...request, evidence: research.payload, research: updated.request.research };
        await this.transition(job, attempt => ({ ...attempt, evidence: research.history }));
        continue;
      }
      return title ? { ...reply, answer: { ...reply.answer, title } } : reply;
    }
    research.history.skipped.push("Context request limit reached");
    return { status: "failed", code: "unavailable" } as const;
  }

  private async requestFor(chat: ChatRecordV1, job: Job, requestedPages?: RequestedPdfPages) {
    const turn = chat.turns.find(item => item.question.id === job.questionId)!;
    const research = emptyResearch();
    const manifest = await this.store.readManifest();
    const tree = manifest.trees.find(tree => tree.id === chat.treeId)!;
    const { reference } = chat;
    const kind = reference?.parent.kind ?? "chat";
    const file = reference && kind !== "chat" ? manifest.resources.find(record =>
      record.resourceId === reference.parent.id && record.kind === kind) : undefined;
    const parent = reference?.parent.kind === "chat" ? await this.store.readChat(reference.parent.id) : undefined;
    const overrides = parent?.sourceContext ?? file?.sourceContext;
    const anchor = reference?.anchor;
    const source = requestedPages ? { kind: "pdf", mode: "requested-pages", ...requestedPages } as const
      : kind === "pdf" && !anchor ? { kind: "pdf", mode: "all-pages" } as const
      : nodeDefinitions[kind].sourceContext.resolve(overrides, manifest.settings);
    const history = conversationContext(chat, job.questionId, parent, anchor, source.kind === "chat" ? source.mode : undefined);
    let markdown: Awaited<ReturnType<typeof retrieve>>;
    if (file && eligible(file, policy(manifest.settings, tree))) {
      try {
        markdown = await retrieve(this.store, research, file, anchor && "source" in anchor ? anchor : undefined,
          "resource", turn.question.text, job.controller.signal, undefined,
          turn.sourcePage ?? chat.turns[0]?.sourcePage ?? chat.turns[0]?.scope?.sourcePage, undefined, source);
      } catch {
        job.controller.signal.throwIfAborted();
        research.history.skipped.push(file.relativePath + " (unavailable)");
      }
    }
    const messages: ProviderMessage[] = history.map(({ role, record, selection }, i) => ({ role,
      text: selection ? focused(record.text, selection) : record.text,
      ...(role === "user" && record.modelFile && { modelFile: record.modelFile }),
      ...(i < history.length - 1 ? { messageRef: "msg-" + (i + 1) } : {}),
    }));
    const refs = new Map<string, MessageEvidence>();
    for (const [i, item] of history.entries()) {
      const ref = messages[i].messageRef;
      if (ref) refs.set(ref, item);
    }
    const request: ChatProviderRequest & { research: NonNullable<ChatProviderRequest["research"]> } = {
      messages, evidence: research.payload,
      research: { kind, source, tools: enabledTools(kind, manifest.settings.toolPreferences).filter(name =>
        name !== proposeMarkdownEdits.name && (name !== editInline.name || markdown !== undefined)) },
    };
    return { request, messages: refs, research, markdown, file };
  }
}

function validateSource(anchor: SourceAnchorV1, resource: ResourceRecord, content: string | Uint8Array) {
  if (anchor.version !== 1 || anchor.revision !== resource.revision || anchor.source.kind !== resource.kind) throw new Error("Source has changed");
  if (anchor.kind === "markdown-text") {
    if (typeof content !== "string" || !validRange(content, anchor.text)) throw new Error("Invalid Markdown passage");
  } else {
    if ("pageIndex" in anchor && (resource.kind !== "pdf" || !Number.isInteger(anchor.pageIndex) || anchor.pageIndex < 0)) throw new Error("Invalid PDF page");
    if (anchor.kind === "pdf-text") {
      if (!anchor.extractionVersion || !anchor.text.quote || !Number.isInteger(anchor.text.from) || anchor.text.from < 0
        || anchor.text.to !== anchor.text.from + anchor.text.quote.length) throw new Error("Invalid PDF passage");
    } else {
      parseUuid(anchor.screenshotId);
      const { x, y, width, height } = anchor.region;
      if (![x, y, width, height].every(Number.isFinite) || x < 0 || y < 0 || width <= 0 || height <= 0 || x + width > 1 || y + height > 1) throw new Error("Invalid PDF region");
    }
  }
}
