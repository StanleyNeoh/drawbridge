import { createHash } from "node:crypto";
import { posix } from "node:path";
import { chatLink, parseUuid, type ChatRequestSnapshot, type ProviderFailure } from "../../../shared/forest-contracts";
import type {
  ChatProviderAnswer, ChatProviderRequest, MarkdownProviderAnswer, MarkdownProviderRequest,
  ModelProvider, ProviderMessage, ProviderReply,
} from "../../../shared/provider-contracts";
import { branchAnswerFixture, markdownEditsFixture } from "../../../shared/provider-fixtures";
import mockChatReplies from "./chat-replies.json";
import type { ModelCallConversation, TrafficContext } from "../../../shared/model-calls";
import { editInline } from "../../../shared/tool-contracts/edit-inline";
import { createMarkdownFile } from "../../../shared/tool-contracts/create-markdown-file";
import { markdownTarget, parseMarkdownEdits } from "../../../research/writing/edits";

function waitForReply(delay: number, signal: AbortSignal): Promise<void> {
  return new Promise(resolve => {
    if (signal.aborted) return resolve();
    const done = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", done);
      resolve();
    };
    const timer = setTimeout(done, delay);
    signal.addEventListener("abort", done, { once: true });
  });
}

function failure(instruction: string): ProviderFailure | undefined {
  const command = instruction.trim().match(/^\/fail(?:\s+(timeout|invalid-key|rate-limit|unavailable))?$/i);
  if (command) return (command[1]?.toLowerCase() ?? "timeout") as ProviderFailure;
}

function instructionOf(messages: ProviderMessage[]): string {
  return messages.findLast(message => message.role === "user")?.text ?? "";
}

function requestedReplacements(instruction: string) {
  return [...instruction.matchAll(/replace\s+"([^"]+)"\s+with\s+"([^"]*)"/gi)]
    .map(([, before, replacement]) => ({ before, replacement }));
}

function requestedExtraction(instruction: string, before: string, relativePath = "") {
  if (!/^(?:(?:please|can you|could you)\s+)?(?:extract|factor out)\b/i.test(instruction) || !before.trim()) return;
  const filename = /\b(?:as|to|into)\s+["'`]?(.+?\.(?:markdown|md))["'`]?[.!]?$/i.exec(instruction)?.[1];
  const heading = /^#{1,6}[ \t]+(.+)$/m.exec(before)?.[1];
  const slug = heading?.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "extracted-section";
  return { kind: "extract" as const, before, path: filename ?? posix.join(posix.dirname(relativePath), slug + ".md") };
}

// Runs in the trusted host. Its entire input is the supplied request and abort signal.
export class MockModel implements ModelProvider {
  constructor(private readonly delayMs = 350) {}

  async generateLabel(question: string, signal: AbortSignal) {
    await waitForReply(this.delayMs + 300, signal);
    if (signal.aborted || failure(question)) return;
    const lead = /^(?:please\s+)?(?:explain|describe|summari[sz]e|tell me about|what (?:is|are))\s+/i;
    const trimmed = question.trim();
    if (trimmed.length <= 64 && !lead.test(trimmed)) return trimmed;
    const words = trimmed.replace(lead, "").replace(/[?!.]+$/, "").split(/\s+/);
    const label = words.slice(0, 8).join(" ");
    return label.charAt(0).toUpperCase() + label.slice(1);
  }

  async answer(request: ChatProviderRequest, signal: AbortSignal, inspect?: (snapshot: ChatRequestSnapshot, received?: boolean) => Promise<void>,
    traffic?: TrafficContext): Promise<ProviderReply<ChatProviderAnswer>> {
    const prompt = instructionOf(request.messages);
    const snapshot: ChatRequestSnapshot = { provider: "mock", prompt, body: {
      messages: request.messages.map(message => ({ ...message })),
      ...(request.research ? { research: request.research } : {}),
      ...(request.contextStatus?.length ? { contextStatus: [...request.contextStatus] } : {}),
      evidence: request.evidence.map(item => item.kind === "text" ? { ...item } :
        { id: item.id, kind: item.kind, mimeType: item.mimeType, page: item.page, ...(item.focus === false && { focus: false }), bytes: `[image omitted: ${item.bytes.byteLength} bytes]` }),
    } };
    if (!signal.aborted) await inspect?.(snapshot);
    const reply = await this.reply(request, prompt, signal, traffic?.conversation);
    if (!signal.aborted) await inspect?.({ ...snapshot, response: JSON.stringify(reply, null, 2) }, true);
    return reply;
  }

  private async reply(request: ChatProviderRequest, question: string, signal: AbortSignal,
    conversation?: ModelCallConversation): Promise<ProviderReply<ChatProviderAnswer>> {
    await waitForReply(this.delayMs, signal);
    if (signal.aborted) return { status: "canceled" };
    const code = failure(question);
    if (code) return { status: "failed", code };
    if (JSON.stringify({ messages: request.messages, evidence: request.evidence }) === JSON.stringify(branchAnswerFixture.request)) {
      return structuredClone(branchAnswerFixture.reply);
    }
    const title = /^(?:please\s+)?(?:create|save) a Markdown (?:document|file) titled "([^"\n]+)"/i.exec(question)?.[1]?.trim();
    if (title && request.research?.tools.includes(createMarkdownFile.name)) {
      const terms: string[] = title.toLowerCase().match(/[\p{L}\d]{3,}/gu) ?? [];
      const sentences = [...new Set(request.messages.filter(message => message.role === "assistant")
        .flatMap(message => message.text.split(/(?<=[.!?])\s+|\n+/)).map(line => line.trim()).filter(Boolean))];
      const relevant = sentences.filter(line => terms.some(term => line.toLowerCase().includes(term)));
      const excerpts = request.evidence.find(item => item.kind === "text");
      const link = conversation && /\blink back\b/i.test(question)
        ? `[Open conversation](${chatLink(parseUuid(conversation.id))})\n\n` : "";
      const summary = (relevant.length ? relevant : sentences).slice(0, 8).map(line => "- " + line).join("\n");
      const markdown = `# ${title}\n\n${link}## Conversation summary (unverified)\n\n${summary || "No earlier answers in this Conversation."}` +
        (excerpts?.kind === "text" ? "\n\n## Saved source\n\n" + excerpts.text.split("\n").map(line => "> " + line).join("\n") : "");
      return { status: "completed", answer: { text: "", citations: [], research: { answerMarkdown: "", localCitations: [],
        toolCalls: [{ name: createMarkdownFile.name, title, markdown }] } } };
    }

    if (request.research?.tools.includes(editInline.name)) {
      const parent = request.research.parentMarkdown;
      const evidence = request.evidence.find(item => item.id === parent?.sourceId);
      const beforeCursor = evidence?.kind === "text" && evidence.focus ? evidence.text.slice(0, evidence.focus.from) : undefined;
      const section = beforeCursor?.split(/(?=^#{1,6} )/m).at(-1);
      const extraction = section && requestedExtraction(question, section, parent?.relativePath);
      const initialText = parent && !parent.sourceId && /^insert "([\s\S]+)"\.?$/i.exec(question)?.[1];
      const changes = initialText && initialText.trim() ? [{ before: "", range: { from: 0, to: 0 }, replacement: initialText }]
        : extraction ? [extraction] : requestedReplacements(question);
      if (changes.length) return { status: "completed", answer: { text: "", citations: [],
        research: { answerMarkdown: "", localCitations: [], toolCalls: [{ name: editInline.name, changes }] } } };
    }

    // The persisted transcript keeps retries and reopened conversations deterministic.
    const previousAnswers = request.messages.filter(message => message.role === "assistant").length;
    const sample = mockChatReplies[previousAnswers % mockChatReplies.length];
    const lead = `Mock response to “${question}”.\n\n${sample}`;
    const excerpt = request.evidence.find(item => item.kind === "text" && item.text.trim());
    const image = request.evidence.find(item => item.kind === "image");
    if (!excerpt && image) {
      const label = image.focus === false ? "supplied image" : "selected page image";
      return { status: "completed", answer: { text: lead + "\n\nThe mock model cannot interpret the " + label + ".", citations: [] } };
    }
    if (!excerpt || excerpt.kind !== "text") return { status: "completed", answer: { text: lead, citations: [] } };
    const prefix = lead + "\n\n### Source excerpt\n\n";
    const text = prefix + excerpt.text;
    return { status: "completed", answer: { text, citations: [{ claim: { from: prefix.length, to: text.length }, evidenceIds: [excerpt.id] }] } };
  }

  async propose(request: MarkdownProviderRequest, signal: AbortSignal): Promise<ProviderReply<MarkdownProviderAnswer>> {
    await waitForReply(this.delayMs, signal);
    if (signal.aborted) return { status: "canceled" };
    const instruction = instructionOf(request.messages).trim();
    const code = failure(instruction);
    if (code) return { status: "failed", code };
    const fixture = markdownEditsFixture;
    if (request.document.text === fixture.request.document.text && request.document.revision === fixture.request.document.revision
      && request.selection.quote === fixture.request.selection.quote && instruction === instructionOf(fixture.request.messages)) {
      return structuredClone(fixture.reply);
    }

    const before = request.selection.quote;
    const extraction = requestedExtraction(instruction, before, request.document.relativePath);
    if (extraction) return parseMarkdownEdits(JSON.stringify([extraction]), request);
    const target = before && markdownTarget(request.document.text, before, undefined, request.selection);
    const answer: MarkdownProviderAnswer = { text: "Select a passage to suggest an edit.", baseRevision: request.document.revision, edits: [] };
    // A repeatable whole-file request also exercises changes outside the starting selection.
    for (const { before: original, replacement } of requestedReplacements(instruction)) {
      const range = markdownTarget(request.document.text, original, undefined, request.selection);
      if (!range) continue;
      const { from: start, to: end } = range;
      if (answer.edits.some(edit => edit.from < end && start < edit.to)) continue;
      answer.edits.push({ id: parseUuid("00000000-0000-4000-8000-" + String(answer.edits.length + 1).padStart(12, "0")),
        from: start, to: end, before: original, replacement });
    }
    if (/replace\s+"/i.test(instruction)) {
      answer.text = answer.edits.length ? "Suggested replacements in the current document." : "The requested text has changed.";
      return { status: "completed", answer };
    }
    if (target && instruction) {
      const digest = createHash("sha256").update(JSON.stringify([answer.baseRevision, before, instruction])).digest("hex");
      const id = parseUuid(`${digest.slice(0, 8)}-${digest.slice(8, 12)}-8${digest.slice(13, 16)}-8${digest.slice(17, 20)}-${digest.slice(20, 32)}`);
      answer.text = "Mock suggestion for the selected passage.";
      answer.edits.push({ id, ...target, before, replacement: before + "\n\n" + instruction });
    }
    return { status: "completed", answer };
  }
}
