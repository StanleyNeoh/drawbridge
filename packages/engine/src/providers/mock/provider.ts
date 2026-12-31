import { randomUUID } from "node:crypto";
import { readFileSync, writeFileSync, renameSync } from "node:fs";
import { stat } from "node:fs/promises";
import { basename, join } from "node:path";
import { z } from "zod";
import { messageModelFiles, modelFilePurposes, type ModelFile } from "../../shared/model-files";
import type { Provider, ProviderAdapters } from "../../shared/provider";
import { resolveConversationFiles } from "../conversation-files";
import { fetchWebInput, searchWebInput } from "../../shared/web-research";
import { MockModel } from "./protocol/model";
import { markedWritingRequest } from "../../research/prompts/markdown-suggestion";
import type { ModelProvider } from "../../shared/provider-contracts";
import type { ChatRequestSnapshot } from "../../shared/forest-contracts";
import type { ProviderTrafficRecorder, TrafficOrigin } from "../traffic";
import { withAbort } from "../../shared/abort";

const fileQuery = z.strictObject({ after: z.uuid().optional(), limit: z.int().min(1).max(100).optional(),
  order: z.enum(["asc", "desc"]).optional(), purpose: z.enum(modelFilePurposes).optional() });
const fileUpload = z.strictObject({ purpose: z.enum(modelFilePurposes), expiresAfterSeconds: z.int().positive().optional() });
const now = () => Math.floor(Date.now() / 1000);
export type MockProviderModel = ModelProvider & Pick<ProviderAdapters["writing"], "propose">;
const fileOrigin = (root?: string): TrafficOrigin => ({ feature: "Provider Store", initiator: "Provider Store", root });

export class MockProvider implements Provider {
  readonly id = "mock";
  private readonly conversation: ProviderAdapters["conversation"];
  private readonly writing: ProviderAdapters["writing"];
  private controller = new AbortController();
  private readonly file: string;

  constructor(profile: string, private readonly history: ProviderTrafficRecorder, mock: MockProviderModel = new MockModel()) {
    this.file = join(profile, "mock-files.json");
    const propose: ProviderAdapters["writing"]["propose"] = (request, signal, traffic) =>
      this.local({ feature: "Markdown edit proposal", ...traffic }, request.messages.at(-1)?.text ?? "", { ...request },
        active => mock.propose(request, active), signal);
    this.conversation = {
      answer: async (request, signal, save, traffic) => {
        const active = AbortSignal.any([signal, this.controller.signal]);
        if (active.aborted) return { status: "canceled" };
        await this.attachments.resolve(request.messages.flatMap(messageModelFiles), { ...traffic, signal: active });
        return history.local({ ...traffic, feature: "Conversation reply" }, save,
          (inspect, captureSignal) => mock.answer(request, captureSignal, inspect, traffic), active);
      },
      generateLabel: mock.generateLabel && ((question, signal, conversation, root) => {
        const active = AbortSignal.any([signal, this.controller.signal]);
        return history.local({ feature: "Conversation label", conversation, root }, undefined, async (inspect, captureSignal) => {
          await inspect({ provider: "mock", prompt: question, body: { question } });
          const label = await mock.generateLabel!(question, captureSignal);
          if (label !== undefined) await inspect({ provider: "mock", prompt: question, body: { question }, response: label }, true);
          return label;
        }, active);
      }),
    };
    this.writing = {
      propose,
      complete: async (context, traffic, signal) => {
        const { prefix, suffix, mode, parent } = context;
        const prompt = mode === "full" || parent ? markedWritingRequest(context).request.messages.at(-1)!.text : prefix;
        const evidence = parent?.evidence.map(item => item.kind === "text" ? item :
          { ...item, bytes: `[image omitted: ${item.bytes.byteLength} bytes]` });
        return this.local({ feature: "Writing suggestion", ...traffic }, prompt,
          { mode, prefix, suffix, ...(parent && { parent: { ...parent, evidence } }) }, () =>
          prefix.trimEnd().endsWith(":") ? " a source-backed example." : " This follows from the source evidence.", signal);
      },
    };
  }

  setup() { this.controller = new AbortController(); }
  teardown() { this.controller.abort(new Error("Provider changed.")); }

  private local<T>(origin: TrafficOrigin, prompt: string, body: Record<string, unknown>, run: (signal: AbortSignal) => T | Promise<T>,
    signal = this.controller.signal) {
    const active = AbortSignal.any([signal, this.controller.signal]);
    return this.history.local(origin, undefined, async (inspect, captureSignal) => {
      const request: ChatRequestSnapshot = { provider: this.id, prompt, body };
      await inspect(request);
      captureSignal.throwIfAborted();
      const result = await run(captureSignal);
      captureSignal.throwIfAborted();
      if (result !== undefined) {
        const response = result && typeof result === "object" && "kind" in result && result.kind === "speak" && "bytes" in result
          && result.bytes instanceof Uint8Array ? { kind: result.kind, bytes: result.bytes.byteLength } : result;
        await inspect({ ...request, response: JSON.stringify(response) }, true);
      }
      return result;
    }, active);
  }

  private readFiles(): ModelFile[] {
    try {
      return JSON.parse(readFileSync(this.file, "utf8"));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
      throw error;
    }
  }

  private writeFiles(files: ModelFile[]) {
    writeFileSync(this.file + ".tmp", JSON.stringify(files));
    renameSync(this.file + ".tmp", this.file);
  }

  private getFile(id: unknown) {
    const file = this.readFiles().find(file => file.id === id && (file.expiresAt === undefined || file.expiresAt > now()));
    if (!file) throw new Error("This file was deleted, expired, or is unavailable to this account.");
    return file;
  }

  private listFiles(value: unknown) {
    const { after, purpose, order, limit = 20 } = fileQuery.parse(value);
    const files = this.readFiles().filter(file => (!purpose || purpose === file.purpose) &&
      (file.expiresAt === undefined || file.expiresAt > now()));
    if (order !== "asc") files.reverse();
    const start = after ? files.findIndex(file => file.id === after) + 1 : 0;
    if (after && !start) throw new Error("Invalid file cursor.");
    const page = files.slice(start, start + limit);
    return { files: page, nextCursor: start + limit < files.length ? page.at(-1)?.id : undefined };
  }

  private readonly files: ProviderAdapters["files"] = {
    list: (_revision, query = {}, root) => this.local(fileOrigin(root),
      "List files", { query }, () => this.listFiles(query)),
    read: (_revision, id, root) => this.local(fileOrigin(root),
      "Read file", { id }, () => this.getFile(id)),
    upload: (_revision, value, chooseFile, root) => this.local(fileOrigin(root),
      "Upload file", { options: value }, async signal => {
        const { purpose, expiresAfterSeconds } = fileUpload.parse(value);
        const source = await withAbort(chooseFile(), signal);
        signal.throwIfAborted();
        if (!source) return null;
        const info = await stat(source);
        signal.throwIfAborted();
        if (!info.isFile()) throw new Error("Choose a file.");
        const createdAt = now();
        const file = { id: randomUUID(), filename: basename(source), bytes: info.size, purpose, createdAt,
          ...(expiresAfterSeconds && { expiresAt: createdAt + expiresAfterSeconds }) };
        this.writeFiles([...this.readFiles(), file]);
        return file;
      }),
    remove: (_revision, id, root) => this.local(fileOrigin(root),
      "Delete file", { id }, () => {
        this.getFile(id);
        this.writeFiles(this.readFiles().filter(file => file.id !== id));
      }),
  };

  private readonly attachments: ProviderAdapters["attachments"] = {
    listForAttachment: (_revision, query = {}, root) => this.local({ feature: "Conversation attachment",
      initiator: "Conversation file picker", root }, "List files", { query }, () => this.listFiles(query)),
    resolve: (references, { root, conversation, signal, nextAttemptCall } = {}) => resolveConversationFiles(this.id, references,
      id => this.local({ feature: "Conversation attachment", root, conversation, nextAttemptCall },
        "Read file", { id }, () => this.getFile(id), signal), { signal }),
  };

  private readonly account: ProviderAdapters["account"] = {
    details: root => this.local({ feature: "Provider account", root }, "Read account", {},
      (): Awaited<ReturnType<ProviderAdapters["account"]["details"]>> => ({
        available: true, balances: [{ currency: "USD", total: "100", granted: "100", toppedUp: "0" }],
        models: [{ id: "mock", label: "Local mock", inputs: ["text", "image"] }],
      })),
  };

  private readonly media: ProviderAdapters["media"] = {
    run: (_revision, request, signal, source, root, attempt) => this.local({ feature: "Provider media", root, ...attempt }, request.kind,
      { request, source: source && ("path" in source ? basename(source.path) : source.name) }, () => {
        if (request.kind === "speak") {
          if (!request.text.trim()) throw new Error("Enter text for speech synthesis.");
          const bytes = Buffer.alloc(44 + 3200);
          bytes.write("RIFF"); bytes.writeUInt32LE(bytes.length - 8, 4); bytes.write("WAVEfmt ", 8);
          bytes.writeUInt32LE(16, 16); bytes.writeUInt16LE(1, 20); bytes.writeUInt16LE(1, 22);
          bytes.writeUInt32LE(16000, 24); bytes.writeUInt32LE(32000, 28);
          bytes.writeUInt16LE(2, 32); bytes.writeUInt16LE(16, 34);
          bytes.write("data", 36); bytes.writeUInt32LE(3200, 40);
          for (let i = 0; i < 1600; i++) bytes.writeInt16LE(Math.round(1200 * Math.sin(i * Math.PI * 440 / 8000)), 44 + i * 2);
          return { kind: "speak", bytes: Uint8Array.from(bytes) };
        }
        if (!source) throw new Error("Select a file first.");
        const name = "path" in source ? basename(source.path) : source.name;
        return { kind: request.kind, source: name, text: request.kind === "ocr"
          ? `Simulated text recognized in ${name}.` : `Simulated transcript of ${name}.` };
      }, signal),
  };

  private readonly webResearch: ProviderAdapters["web-research"] = root => ({
    search: (_revision, value, signal) => this.local({ feature: "Web Research", root }, "Search", { input: value }, () => {
      const { query } = searchWebInput.parse(value);
      return [{ url: "https://example.com/mock-research", title: `Mock result for ${query}`,
        snippet: `Simulated search result for ${query}.`, summary: "This result was generated locally." }];
    }, signal),
    fetch: (_revision, value, signal) => this.local({ feature: "Web Research", root }, "Fetch page", { input: value }, () => {
      const { url } = fetchWebInput.parse(value);
      return { title: "Mock page", markdown: `# Mock page\n\nSimulated content for ${url}.` };
    }, signal),
  });

  get capabilities(): ProviderAdapters {
    const { conversation, writing, files, attachments, account, media, webResearch } = this;
    return { conversation, writing, files, attachments, account, media, "web-research": webResearch };
  }
}
