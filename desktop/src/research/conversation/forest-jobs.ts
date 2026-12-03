import { createHash, randomUUID } from "node:crypto";
import {
  parseDocumentRevision, parseUuid, type ChatAttemptV1, type ChatMessage, type ChatParentV1, type ChatRequestSnapshot,
  type ChatRecordV1, type ChatTextAnchorV1, type ResourceRecord,
  type SourceAnchorV1, type TreeRecordV1, type UUID, type ResearchScope, type ResearchPrompt, type ResearchDecision,
} from "../../shared/forest-contracts";
import type { ChatSummary } from "../../shared/chat-summary";
import type { HostOperations } from "../../shared/host-contracts";
import type { ChatProviderRequest, ModelProvider, ProviderMessage } from "../../shared/provider-contracts";
import { eligible, emptyResearch, focused, maximumContextItems, policy, retrieve, searchSources, type ResearchResult, type ResearchStore } from "../context/source-context";
import type { ResearchToolCall } from "../prompts/research-reply";
import { resolveLocalCitations, validatedCitations, type MessageEvidence } from "../context/citations";
import { MockProvider } from "../../providers/mock-provider";
import { cheatsheetContent, cheatsheetRequest, isRasterise, parseRasterise } from "../writing/cheatsheet";

interface JobStore extends ResearchStore {
  chatSummaries(): Promise<ChatSummary[]>;
  readTree(id: string): Promise<TreeRecordV1>;
  readScreenshot(id: string): Promise<Uint8Array>;
  readResource(id: string): Promise<{ resource: ResourceRecord; content: string | Uint8Array }>;
  readChat(id: string): Promise<ChatRecordV1>;
  updateChat(id: string, update: (current: ChatRecordV1 | null) => ChatRecordV1): Promise<ChatRecordV1>;
  createChat(record: ChatRecordV1, tree: TreeRecordV1): Promise<ChatRecordV1>;
  publishCheatsheet(chatId: UUID, attemptId: UUID, path: string, content: string, answer: ChatMessage): Promise<void>;
}

type Target = HostOperations["chat.ask"]["input"]["target"];
type Job = { chatId: UUID; questionId: UUID; attemptId: UUID; controller: AbortController; committing?: boolean; approvedFiles?: Set<string> };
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

type HistoryMessage = { role: ProviderMessage["role"]; record: ChatMessage; attempt?: ChatAttemptV1; selection?: ChatTextAnchorV1["text"] };

function conversation(chat: ChatRecordV1, through: UUID, anchor?: ChatTextAnchorV1): HistoryMessage[] {
  const messages: HistoryMessage[] = [];
  for (const turn of chat.turns) {
    const candidates: HistoryMessage[] = [{ role: "user", record: turn.question }];
    if (turn.attempt.status === "completed") candidates.push({ role: "assistant", record: turn.attempt.answer, attempt: turn.attempt });
    for (const item of candidates) {
      const { record } = item;
      messages.push(item);
      if (record.id !== through) continue;
      if (anchor && (anchor.revision !== record.revision || !validRange(record.text, anchor.text))) throw new Error("Branch passage has changed");
      item.selection = anchor?.text;
      return messages;
    }
  }
  throw new Error("Referenced message is unavailable");
}

function validRange(content: string, text: { from: number; to: number; quote: string }) {
  return Number.isInteger(text.from) && Number.isInteger(text.to) && text.from >= 0 && text.to > text.from
    && text.to <= content.length && content.slice(text.from, text.to) === text.quote;
}

function mayUseFile(file: ResourceRecord, forest: Awaited<ReturnType<ResearchStore["readManifest"]>>, tree: TreeRecordV1, approved?: Set<string>) {
  const settings = policy(forest.settings, tree);
  return eligible(file, settings) && (tree.root.kind !== "chat" && tree.root.resourceId === file.resourceId ||
    settings.otherResources === "allow" || settings.otherResources === "ask" &&
    (approved?.has(file.resourceId) || tree.carriedApproval?.resourceIds.includes(file.resourceId)) === true);
}

export class ForestJobs {
  private readonly active = new Map<UUID, Job>();
  private readonly prompts = new Map<UUID, { prompt: ResearchPrompt; resolve(reply: ResearchDecision): void }>();
  constructor(private readonly store: JobStore, private readonly provider: ModelProvider = new MockProvider()) {}

  get pendingPrompts() { return [...this.prompts.values()].map(item => item.prompt); }

  decide(id: string, decision: ResearchDecision) {
    const pending = this.prompts.get(parseUuid(id));
    if (!pending) throw new Error("This permission request has expired");
    if (decision?.kind !== "deny" && (pending.prompt.request.kind === "web"
      ? decision?.kind !== "web" || typeof decision.query !== "string" || !decision.query.trim() || decision.query.length > 500
      : decision?.kind !== "once" && decision?.kind !== "tree")) throw new Error("Invalid permission decision");
    pending.resolve(decision);
  }

  private permission(job: Job, request: ResearchPrompt["request"]): Promise<ResearchDecision> {
    const signal = job.controller.signal;
    signal.throwIfAborted();
    const id = uuid();
    return new Promise(resolve => {
      const finish = (decision: ResearchDecision) => {
        this.prompts.delete(id);
        signal.removeEventListener("abort", abort);
        resolve(decision);
      };
      const abort = () => finish({ kind: "deny" });
      signal.addEventListener("abort", abort, { once: true });
      this.prompts.set(id, { prompt: { id, chatId: job.chatId, attemptId: job.attemptId, request }, resolve: finish });
    });
  }

  async ask(resourceOrTarget: string | null | Target, question: string, chatId?: string, scope?: ResearchScope) {
    if (typeof question !== "string" || !question.trim()) throw new Error("A question is required");
    const target = typeof resourceOrTarget === "object" ? resourceOrTarget : null;
    const continuing = target?.kind === "continue" ? target.chatId : chatId;
    const rasterise = isRasterise(question);
    if (rasterise) {
      if (!continuing) throw new Error("Start the conversation before creating a cheatsheet.");
      parseRasterise(question);
    }
    const sourcePage = scope?.sourcePage;
    const turn: Turn = { question: message(question.trim()),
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
      let treeId = uuid();
      const parent: ChatParentV1 | null = target?.kind === "source" || target?.kind === "branch" ? target : null;
      if (parent?.kind === "branch") {
        const ancestor = await this.store.readChat(parseUuid(parent.anchor.chatId));
        conversation(ancestor, parseUuid(parent.anchor.messageId), parent.anchor);
        treeId = ancestor.treeId;
        chat = await this.store.updateChat(id, () => ({ version: 1, id, treeId, parent, turns: [turn] }));
      } else {
        const resourceId = parent?.kind === "source" ? parent.anchor.source.resourceId : typeof resourceOrTarget === "string" ? resourceOrTarget : null;
        let tree: TreeRecordV1 = { version: 1, id: treeId, root: { kind: "chat", chatId: id }, title: turn.question.text.slice(0, 80), overrides: {} };
        if (resourceId !== null) {
          const manifest = await this.store.readManifest();
          const resource = manifest.resources.find(file => file.resourceId === parseUuid(resourceId));
          if (!resource) throw new Error("Unknown forest resource");
          const existing = manifest.trees.find(item => item.root.kind !== "chat" && item.root.resourceId === resourceId);
          if (parent?.kind === "source") {
            if (!eligible(resource, policy(manifest.settings, existing))) throw new Error("This source is excluded from research");
            const loaded = await this.store.readResource(resourceId);
            validateSource(parent.anchor, loaded.resource, loaded.content);
          }
          const { kind, relativePath, resourceId: key } = resource;
          tree = { ...tree, root: { kind, relativePath, resourceId: key }, title: relativePath.split("/").at(-1)! };
        }
        chat = await this.store.createChat({ version: 1, id, treeId, parent, turns: [turn] }, tree);
      }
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
    const job = { ...receipt, controller: new AbortController() };
    this.active.set(job.attemptId, job);
    void this.run(job, chat).catch(() => console.error("Could not persist the mock job outcome"))
      .finally(() => this.active.delete(job.attemptId));
    return receipt;
  }

  get activeCount() { return this.active.size; }

  async cancel(attemptId: string) {
    const job = this.active.get(parseUuid(attemptId));
    if (!job || job.committing) return;
    job.controller.abort();
    await this.transition(job, attempt => ({ ...attempt, status: "canceled", finishedAt: now() }));
  }

  async cancelAll() {
    await Promise.all([...this.active.keys()].map(id => this.cancel(id)));
  }

  // Invoke once when the host takes ownership of a forest, before accepting new jobs.
  async recoverInterrupted() {
    for (const chat of await this.store.chatSummaries()) {
      const status = chat.latestAttempt?.status;
      if (status !== "queued" && status !== "running") continue;
      await this.store.updateChat(chat.id, old => {
        const record = currentChat(old);
        return { ...record, turns: record.turns.map(turn => inProgress(turn.attempt) && !this.active.has(turn.attempt.id)
          ? { ...turn, attempt: { ...turn.attempt, status: "interrupted", finishedAt: now() } } : turn) };
      });
    }
  }

  private async transition(job: Job, change: (attempt: ChatAttemptV1) => ChatAttemptV1) {
    return this.store.updateChat(job.chatId, old => {
      const chat = currentChat(old);
      return { ...chat, turns: chat.turns.map(turn => {
        if (turn.question.id !== job.questionId || turn.attempt.id !== job.attemptId || !inProgress(turn.attempt)) return turn;
        const attempt = job.controller.signal.aborted
          ? { ...turn.attempt, status: "canceled" as const, finishedAt: now() }
          : change(turn.attempt);
        return { ...turn, attempt };
      }) };
    });
  }

  private async run(job: Job, chat: ChatRecordV1) {
    try {
      const running = await this.transition(job, attempt => ({ ...attempt, status: "running" }));
      if (!running.turns.some(turn => turn.attempt.id === job.attemptId && turn.attempt.status === "running")) return;
      const { request, messages, research } = await this.requestFor(chat, job);
      if (job.controller.signal.aborted) return;
      job.controller.signal.throwIfAborted();
      const inspect = async (snapshot: ChatRequestSnapshot, received = false) => {
        await this.transition(job, attempt => ({ ...attempt, requests: [...(received ? attempt.requests?.slice(0, -1) : attempt.requests) ?? [], snapshot] }));
      };
      const command = chat.turns.find(turn => turn.question.id === job.questionId)!.question.text;
      const cheatsheet = isRasterise(command) ? parseRasterise(command) : undefined;
      if (cheatsheet) request.messages.at(-1)!.text = cheatsheetRequest(cheatsheet.topic);
      const reply = await this.researchAnswer(request, research, job, chat.treeId, !!cheatsheet, inspect);
      if (cheatsheet && reply.status === "completed") {
        const calls = reply.answer.research?.toolCalls;
        const call = calls?.length === 1 ? calls[0] : undefined;
        if (!call || call.name !== "create_cheatsheet") throw new Error("The model did not return a cheatsheet.");
        job.controller.signal.throwIfAborted();
        job.committing = true;
        await this.store.publishCheatsheet(job.chatId, job.attemptId, cheatsheet.filename,
          cheatsheetContent(call.title, call.markdown, chat.id), message("Cheatsheet saved."));
        return;
      }
      if (reply.status === "completed" && !reply.answer.text.trim()) throw new Error("The model did not return an answer.");
      const clarify = this.provider.clarifyCitation;
      const checkedRevisions = new Map<string, Promise<string | undefined>>();
      const local = reply.status === "completed" && reply.answer.research
        ? await resolveLocalCitations(reply.answer.text, reply.answer.research.localCitations, research.history.sources, messages,
          clarify && (input => clarify(input, job.controller.signal, inspect)), async anchor => {
            job.controller.signal.throwIfAborted();
            const id = anchor.source.resourceId;
            let revision = checkedRevisions.get(id);
            if (!revision) {
              revision = this.store.readResource(id).then(file => file.resource.revision, () => undefined);
              checkedRevisions.set(id, revision);
            }
            return await revision === anchor.revision;
          }) : undefined;
      await this.transition(job, attempt => {
        const base = { ...attempt, finishedAt: now(), evidence: research.history };
        if (reply.status === "completed") {
          const answer = message(reply.answer.text, true);
          if (reply.answer.web) {
            research.history.sources.push(...reply.answer.web.sources);
            research.history.searches.push(...reply.answer.web.searches);
            research.history.webActivity = reply.answer.web.activity;
          }
          if (local) research.history.sources = [...research.history.sources.filter(source => source.kind !== "local"), ...local.sources];
          research.history.citations = validatedCitations(answer.text, [...reply.answer.citations, ...(local?.citations ?? [])], research.history);
          return { ...base, status: "completed", answer };
        }
        return { ...base, ...reply };
      });
    } catch (error) {
      const question = chat.turns.find(turn => turn.question.id === job.questionId)?.question.text ?? "";
      const statusMessage = isRasterise(question) ? "Could not save cheatsheet. " + (error instanceof Error ? error.message : "Try again.") : undefined;
      await this.transition(job, attempt => ({ ...attempt, status: "failed", code: "unavailable", finishedAt: now(), statusMessage }));
    }
  }

  private async researchAnswer(request: ChatProviderRequest, research: ResearchResult, job: Job, treeId: UUID, cheatsheet: boolean,
    inspect: NonNullable<Parameters<ModelProvider["answer"]>[2]>) {
    const hosted = this.provider.answerHosted;
    if (cheatsheet || !hosted) return this.answerWithContext(request, research, job, treeId, inspect);
    const local = request.evidence.length > 0 || request.messages.some(message => message.messageRef);
    const seed = local || request.forestSearch ? await this.answerWithContext(request, research, job, treeId, inspect) : undefined;
    const signal = job.controller.signal;
    if (seed?.status === "canceled") return seed;
    signal.throwIfAborted();
    const expanded = { ...request, contextStatus: research.history.skipped };
    const reply = await hosted(expanded, signal, inspect);
    if (reply.status !== "completed") return reply.status === "failed" && seed?.status === "completed" ? seed : reply;
    const cite = this.provider.citeAnswer;
    if ((local || request.evidence.length > 0) && cite) {
      signal.throwIfAborted();
      const text = reply.answer.text;
      const localCitations = await cite(expanded, text, signal, inspect).catch(() => []);
      return { status: "completed", answer: { ...reply.answer, research: { answerMarkdown: text, localCitations, toolCalls: [] } } } as const;
    }
    return reply;
  }

  private async answerWithContext(request: ChatProviderRequest, research: ResearchResult, job: Job, treeId: UUID,
    inspect: NonNullable<Parameters<ModelProvider["answer"]>[2]>) {
    const signal = job.controller.signal;
    for (let round = 0; round <= 4; round++) {
      signal.throwIfAborted();
      const reply = await this.provider.answer(research.history.skipped.length ? { ...request, contextStatus: research.history.skipped } : request, signal, inspect);
      if (reply.status !== "completed") return reply;
      const calls = reply.answer.research?.toolCalls.filter(call => call.name === "expand_source_context" || call.name === "search_forest") ?? [];
      if (!calls.length) return reply;
      if (round === 4) break;
      const seen = new Set(research.history.skipped);
      for (const call of calls.slice(0, 8)) {
        if (call.name === "expand_source_context") await this.expandContext(research, treeId, call, job);
        else await this.searchForest(research, treeId, call.query, job);
      }
      if (calls.length > 8) seen.add("Only eight source ranges can be requested per reply");
      research.history.skipped = [...new Set([...seen, ...research.history.skipped])];
      await this.transition(job, attempt => ({ ...attempt, evidence: research.history }));
    }
    research.history.skipped.push("Source expansion limit reached");
    return { status: "failed", code: "unavailable" } as const;
  }

  private async expandContext(research: ResearchResult, treeId: UUID,
    call: Extract<ResearchToolCall, { name: "expand_source_context" }>, job: Job) {
    const signal = job.controller.signal;
    const { unit, from, to } = call.range;
    const label = `${call.sourceId} ${unit} ${from}–${to}`;
    const source = research.history.sources.find(item => item.kind === "local" && item.id === call.sourceId);
    if (source?.kind !== "local" || !Number.isSafeInteger(from) || !Number.isSafeInteger(to) || from < 1 ||
      to < from || to - from >= (unit === "page" ? 8 : 200) || research.payload.length >= maximumContextItems) {
      research.history.skipped.push(label + " (outside source scope)");
      return;
    }
    const forest = await this.store.readManifest();
    const tree = forest.trees.find(item => item.id === treeId);
    const file = forest.resources.find(item => item.resourceId === source.anchor.source.resourceId && item.revision === source.anchor.revision);
    if (!tree || !file || !mayUseFile(file, forest, tree, job.approvedFiles) || unit !== (file.kind === "pdf" ? "page" : "line")) {
      research.history.skipped.push(label + " (source or revision unavailable)");
      return;
    }
    try {
      const previous = research.history.skipped.length;
      await retrieve(this.store, research, file, undefined, "resource", "", signal, undefined, 0, call.range);
      (research.history.toolActivity ??= []).push({ label: `Source context · ${file.relativePath} · ${unit} ${from}–${to}`,
        status: previous === research.history.skipped.length ? "completed" : "skipped" });
    } catch {
      signal.throwIfAborted();
      research.history.skipped.push(label + " (range unavailable)");
    }
  }

  private async searchForest(research: ResearchResult, treeId: UUID, query: string, job: Job) {
    const status = (detail: string) => research.history.skipped.push(`Forest search · ${query} · ${detail}`);
    const forest = await this.store.readManifest();
    const tree = forest.trees.find(item => item.id === treeId);
    const settings = policy(forest.settings, tree);
    if (!tree || settings.otherResources === "deny" || !query.trim() || query.length > 500) { status("unavailable"); return; }
    const root = tree.root.kind !== "chat" ? tree.root.resourceId : undefined;
    const candidates = forest.resources.filter(file => file.resourceId !== root && eligible(file, settings));
    let files = candidates.filter(file => mayUseFile(file, forest, tree, job.approvedFiles));
    if (settings.otherResources === "ask" && candidates.length && !files.length) {
      const decision = await this.permission(job, { kind: "resources", paths: candidates.map(file => file.relativePath), query });
      if (decision.kind !== "once" && decision.kind !== "tree") { status("declined"); return; }
      const ids = candidates.map(file => file.resourceId);
      job.approvedFiles = new Set([...job.approvedFiles ?? [], ...ids]);
      if (decision.kind === "tree") await this.store.grantResources(treeId, ids);
      const current = await this.store.readManifest();
      const effectiveTree = current.trees.find(item => item.id === treeId);
      files = effectiveTree ? current.resources.filter(file => ids.includes(file.resourceId) && mayUseFile(file, current, effectiveTree, job.approvedFiles)) : [];
    }
    if (!files.length) { status("no eligible files"); return; }
    const found = await searchSources(this.store, research, files, query, job.controller.signal);
    (research.history.toolActivity ??= []).push({ label: `Forest search · ${query} · ${found} passages`, status: "completed" });
    if (!found) status("no matching passages");
  }

  private async requestFor(chat: ChatRecordV1, job: Job) {
    const turn = chat.turns.find(item => item.question.id === job.questionId)!;
    const segments = [{ chat, messages: conversation(chat, job.questionId) }];
    const visited = new Set([chat.id]);
    let root = chat;
    while (root.parent?.kind === "branch") {
      const anchor = root.parent.anchor;
      if (visited.has(anchor.chatId)) throw new Error("Invalid branch cycle");
      visited.add(anchor.chatId);
      root = await this.store.readChat(anchor.chatId);
      if (root.treeId !== chat.treeId) throw new Error("Branch is outside this tree");
      segments.push({ chat: root, messages: conversation(root, anchor.messageId, anchor) });
    }
    const research = emptyResearch();
    const anchor = root.parent?.kind === "source" ? root.parent.anchor : undefined;
    const manifest = await this.store.readManifest();
    const tree = manifest.trees.find(tree => tree.id === chat.treeId)!;
    const rootId = anchor?.source.resourceId ?? (tree.root.kind === "chat" ? null : tree.root.resourceId);
    const file = manifest.resources.find(record => record.resourceId === rootId);
    if (file && eligible(file, policy(manifest.settings, tree))) {
      try {
        await retrieve(this.store, research, file, anchor, "resource", turn.question.text, job.controller.signal,
          manifest.settings.pageWindow ?? { before: 0, after: 0 },
          turn.sourcePage ?? root.turns[0]?.sourcePage ?? root.turns[0]?.scope?.sourcePage);
      } catch {
        job.controller.signal.throwIfAborted();
        research.history.skipped.push(file.relativePath + " (unavailable)");
      }
    }
    const history = segments.reverse().flatMap(segment => segment.messages.map(item => ({ ...item, chatId: segment.chat.id })));
    if (segments.length > 1) {
      const reused = new Set<string>();
      for (const { attempt } of history) {
        if (!attempt?.evidence) continue;
        const ids = new Set(attempt.evidence.citations.flatMap(citation => citation.evidenceIds));
        for (const item of attempt.evidence.sources) {
          if (item.kind !== "local" || !ids.has(item.id) || research.payload.length >= 12) continue;
          const anchor = item.anchor;
          const key = JSON.stringify(anchor);
          if (reused.has(key)) continue;
          reused.add(key);
          const file = manifest.resources.find(entry => entry.resourceId === anchor.source.resourceId && entry.revision === anchor.revision);
          if (!file || !mayUseFile(file, manifest, tree)) continue;
          try { await retrieve(this.store, research, file, anchor, "passage", "", job.controller.signal); }
          catch {
            job.controller.signal.throwIfAborted();
            research.history.skipped.push(file.relativePath + " (cited passage unavailable)");
          }
        }
      }
    }
    const messages: ProviderMessage[] = history.map(({ role, record, selection }, i) => ({ role,
      text: selection ? focused(record.text, selection) : record.text,
      ...(i < history.length - 1 ? { messageRef: "msg-" + (i + 1) } : {}),
    }));
    const refs = new Map<string, MessageEvidence>();
    for (const [i, item] of history.entries()) {
      const ref = messages[i].messageRef;
      if (ref) refs.set(ref, item);
    }
    const forestSearch = policy(manifest.settings, tree).otherResources !== "deny" &&
      manifest.resources.some(resource => resource.resourceId !== rootId && eligible(resource, policy(manifest.settings, tree)));
    return { request: { messages, evidence: research.payload, ...(forestSearch ? { forestSearch } : {}) }, messages: refs, research };
  }
}

function validateSource(anchor: SourceAnchorV1, resource: ResourceRecord, content: string | Uint8Array) {
  if (anchor.version !== 1 || anchor.revision !== resource.revision || anchor.source.kind !== resource.kind) throw new Error("Source has changed");
  if (anchor.kind === "markdown-text") {
    if (typeof content !== "string" || !validRange(content, anchor.text)) throw new Error("Invalid Markdown passage");
  } else {
    if (resource.kind !== "pdf" || !Number.isInteger(anchor.pageIndex) || anchor.pageIndex < 0) throw new Error("Invalid PDF page");
    if (anchor.kind === "pdf-text") {
      if (!anchor.extractionVersion || !anchor.text.quote || !Number.isInteger(anchor.text.from) || anchor.text.from < 0
        || anchor.text.to !== anchor.text.from + anchor.text.quote.length) throw new Error("Invalid PDF passage");
    } else if (anchor.kind === "pdf-region") {
      parseUuid(anchor.screenshotId);
      const { x, y, width, height } = anchor.region;
      if (![x, y, width, height].every(Number.isFinite) || x < 0 || y < 0 || width <= 0 || height <= 0 || x + width > 1 || y + height > 1) throw new Error("Invalid PDF region");
    } else throw new Error("Unknown source anchor");
  }
}
