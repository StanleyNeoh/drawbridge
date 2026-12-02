import { createHash, randomUUID } from "node:crypto";
import {
  parseDocumentRevision, parseUuid, visiblePassageText, type ChatAttemptV1, type ChatMessage, type ChatParentV1, type ChatRequestSnapshot,
  type ChatRecordV1, type ChatTextAnchorV1, type ResourceRecord,
  type SourceAnchorV1, type TreeRecordV1, type UUID, type ResearchScope, type ResearchPrompt, type ResearchDecision,
} from "../shared/forest-contracts";
import type { HostOperations } from "../shared/host-contracts";
import type { ModelProvider, ProviderMessage } from "../shared/provider-contracts";
import { eligible, emptyResearch, parseScope, policy, retrieve, searchWikipedia, validatedCitations, type ResearchResult, type ResearchStore, type WebSearch } from "../evidence/research";
import { MockProvider } from "./mock-provider";

interface JobStore extends ResearchStore {
  snapshot(): Promise<{ chats: ChatRecordV1[] }>;
  readTree(id: string): Promise<TreeRecordV1>;
  readScreenshot(id: string): Promise<Uint8Array>;
  readResource(id: string): Promise<{ resource: ResourceRecord; content: string | Uint8Array }>;
  readChat(id: string): Promise<ChatRecordV1>;
  updateChat(id: string, update: (current: ChatRecordV1 | null) => ChatRecordV1): Promise<ChatRecordV1>;
  createChat(record: ChatRecordV1, tree: TreeRecordV1): Promise<ChatRecordV1>;
}

type Target = HostOperations["chat.ask"]["input"]["target"];
type Job = { chatId: UUID; questionId: UUID; attemptId: UUID; controller: AbortController };
type Turn = ChatRecordV1["turns"][number];
const uuid = () => parseUuid(randomUUID());
const now = () => new Date().toISOString();
function message(text: string): ChatMessage {
  text = text.replace(/\r\n?/g, "\n");
  return { id: uuid(), text, revision: parseDocumentRevision("sha256:" + createHash("sha256").update(text).digest("hex")), createdAt: now() };
}

function currentChat(chat: ChatRecordV1 | null): ChatRecordV1 {
  if (!chat) throw new Error("Chat is unavailable");
  return chat;
}

function inProgress(attempt: ChatAttemptV1) {
  return attempt.status === "queued" || attempt.status === "running";
}

function conversation(chat: ChatRecordV1, through: UUID, anchor?: ChatTextAnchorV1): ProviderMessage[] {
  const messages: ProviderMessage[] = [];
  for (const turn of chat.turns) {
    const candidates: { role: ProviderMessage["role"]; record: ChatMessage }[] = [{ role: "user", record: turn.question }];
    if (turn.attempt.status === "completed") candidates.push({ role: "assistant", record: turn.attempt.answer });
    for (const { role, record } of candidates) {
      messages.push({ role, text: record.text });
      if (record.id !== through) continue;
      if (anchor && (anchor.revision !== record.revision || !validRange(record.text, anchor.text))) throw new Error("Branch passage has changed");
      return messages;
    }
  }
  throw new Error("Referenced message is unavailable");
}

function validRange(content: string, text: { from: number; to: number; quote: string }) {
  return Number.isInteger(text.from) && Number.isInteger(text.to) && text.from >= 0 && text.to > text.from
    && text.to <= content.length && content.slice(text.from, text.to) === text.quote;
}

export class ForestJobs {
  private readonly active = new Map<UUID, Job>();
  private readonly prompts = new Map<UUID, { prompt: ResearchPrompt; resolve(reply: ResearchDecision): void }>();
  constructor(private readonly store: JobStore, private readonly provider: ModelProvider = new MockProvider(), private readonly search: WebSearch = searchWikipedia) {}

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
    const turn: Turn = { question: message(question.trim()), scope: parseScope(scope), attempt: { id: uuid(), status: "queued", startedAt: now() } };
    let chat: ChatRecordV1;
    if (continuing !== undefined) {
      chat = await this.store.updateChat(parseUuid(continuing), old => {
        const record = currentChat(old);
        if (record.turns.some(item => inProgress(item.attempt))) throw new Error("A question is already running in this chat");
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
    if (!job) return;
    job.controller.abort();
    await this.transition(job, attempt => ({ ...attempt, status: "canceled", finishedAt: now() }));
  }

  async cancelAll() {
    await Promise.all([...this.active.keys()].map(id => this.cancel(id)));
  }

  // Invoke once when the host takes ownership of a forest, before accepting new jobs.
  async recoverInterrupted() {
    const { chats } = await this.store.snapshot();
    for (const chat of chats) {
      if (!chat.turns.some(turn => inProgress(turn.attempt))) continue;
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
      const { request, research, scope, question } = await this.requestFor(chat, job);
      if (job.controller.signal.aborted) return;
      if (scope.requestWebSearch) await this.web(job, chat, research, question.slice(0, 500));
      job.controller.signal.throwIfAborted();
      const inspect = async (snapshot: ChatRequestSnapshot) => {
        await this.transition(job, attempt => ({ ...attempt, requests: [...attempt.requests ?? [], snapshot] }));
      };
      let reply = await this.provider.answer(request, job.controller.signal, inspect);
      if (!scope.requestWebSearch && reply.status === "completed" && typeof reply.answer.suggestedSearch === "string" && reply.answer.suggestedSearch.trim()) {
        const ran = await this.web(job, chat, research, reply.answer.suggestedSearch.trim().slice(0, 500));
        if (ran) reply = await this.provider.answer(request, job.controller.signal, inspect);
      }
      await this.transition(job, attempt => {
        const base = { ...attempt, finishedAt: now(), evidence: research.history };
        if (reply.status === "completed") {
          const answer = message(reply.answer.text);
          research.history.citations = validatedCitations(answer.text, reply.answer.citations, research.history);
          return { ...base, status: "completed", answer };
        }
        return { ...base, ...reply };
      });
    } catch {
      await this.transition(job, attempt => ({ ...attempt, status: "failed", code: "unavailable", finishedAt: now() }));
    }
  }

  private async web(job: Job, chat: ChatRecordV1, research: ResearchResult, query: string) {
    const manifest = await this.store.readManifest();
    const settings = policy(manifest.settings, manifest.trees.find(tree => tree.id === chat.treeId));
    if (settings.webSearch === "ask") {
      const consent = await this.permission(job, { kind: "web", query });
      if (consent.kind !== "web") return false;
      query = consent.query.trim();
    }
    job.controller.signal.throwIfAborted();
    const entry = { query, status: "dispatched" as "dispatched" | "completed" | "failed" };
    research.history.searches.push(entry);
    await this.transition(job, attempt => ({ ...attempt, evidence: research.history }));
    job.controller.signal.throwIfAborted();
    try {
      const hits = await this.search(query, job.controller.signal);
      for (const hit of hits.slice(0, 4)) {
        if (!/^https:\/\/en\.wikipedia\.org\/\?curid=[1-9]\d*$/.test(hit.url)) continue;
        const id = "web-" + (research.history.sources.filter(source => source.kind === "web").length + 1);
        research.history.sources.push({ id, kind: "web", ...hit });
        research.payload.push({ id, kind: "text", text: hit.title + "\n" + hit.excerpt });
      }
      entry.status = "completed";
    } catch { entry.status = "failed"; }
    job.controller.signal.throwIfAborted();
    await this.transition(job, attempt => ({ ...attempt, evidence: research.history }));
    return true;
  }

  private async requestFor(chat: ChatRecordV1, job: Job) {
    const turn = chat.turns.find(item => item.question.id === job.questionId)!;
    const scope = parseScope(turn.scope);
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
    const initial = policy(manifest.settings, tree);
    const requested = manifest.resources.filter(file => file.resourceId !== rootId && scope.resourceIds.includes(file.resourceId) && eligible(file, initial));
    const missing = requested.filter(file => !tree.carriedApproval?.resourceIds.includes(file.resourceId));
    let once: string[] = [];
    if (initial.otherResources === "ask" && missing.length) {
      const decision = await this.permission(job, { kind: "resources", paths: missing.map(file => file.relativePath) });
      if (decision.kind === "tree") await this.store.grantResources(tree.id, missing.map(file => file.resourceId));
      if (decision.kind === "once") once = missing.map(file => file.resourceId);
    }
    for (const id of [rootId, ...requested.map(file => file.resourceId)]) {
      job.controller.signal.throwIfAborted();
      const fresh = await this.store.readManifest();
      const current = fresh.trees.find(item => item.id === tree.id);
      if (!current) throw new Error("Tree is unavailable");
      const rules = policy(fresh.settings, current);
      const file = fresh.resources.find(file => file.resourceId === id);
      if (!file || !eligible(file, rules) || (id !== rootId && (rules.otherResources === "deny" ||
        rules.otherResources === "ask" && !once.includes(file.resourceId) && !current.carriedApproval?.resourceIds.includes(file.resourceId)))) continue;
      try { await retrieve(this.store, research, file, id === rootId ? anchor : undefined, scope.maximumSourceContext, turn.question.text, job.controller.signal); }
      catch { job.controller.signal.throwIfAborted(); research.history.skipped.push(file.relativePath + " (unavailable)"); }
    }
    // Each branch starts with the passage that prompted it. Keep preceding parent
    // turns through the branch point and omit later turns and sibling conversations.
    const messages = segments.reverse().flatMap(({chat: entry, messages}) => {
      const parent = entry.parent;
      if (!parent) return messages;
      let passage: string | undefined;
      if (parent.kind === "branch") passage = visiblePassageText(parent.anchor.text);
      else {
        const source = parent.anchor;
        // A saved source anchor alone does not grant access. Only reattach material
        // included by this request's current retrieval and permission checks.
        const included = research.history.sources.some(item => item.kind === "local" &&
          item.anchor.source.resourceId === source.source.resourceId && item.anchor.revision === source.revision &&
          (source.kind === "pdf-region" ? item.anchor.kind === "pdf-region" && item.anchor.screenshotId === source.screenshotId :
            "text" in item.anchor && item.anchor.kind === source.kind &&
            (source.kind !== "pdf-text" || item.anchor.kind === "pdf-text" && source.pageIndex === item.anchor.pageIndex) &&
            item.anchor.text.from <= source.text.from && source.text.to <= item.anchor.text.to));
        if (included) passage = source.kind === "pdf-region" ? "Image region on page " + (source.pageIndex + 1) : visiblePassageText(source.text);
      }
      if (passage) messages[0] = { role:"user", text: messages[0].text + "\n\nSelected passage:\n" + passage };
      return messages;
    });
    return { request: { messages, evidence: research.payload }, research, scope, question: turn.question.text };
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
