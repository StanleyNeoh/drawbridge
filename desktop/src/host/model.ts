import fs from "node:fs";
import path from "node:path";
import { parseMarkdownEdits } from "../research/writing/edits";
import { answerDeepSeek, type DeepSeekTransport } from "../providers/deepseek";
import { deepSeekFiles } from "../providers/deepseek-files";
import { readDeepSeekAccount } from "../providers/deepseek-account";
import { runDeepSeekMedia, type SpeechSocketConnect } from "../providers/deepseek-media";
import { deepSeekWebResearch } from "../providers/deepseek-web-research";
import type { MediaRequest } from "../shared/model-media";
import { markdownEditRequest } from "../research/prompts/markdown-edit";
import { completeDeepSeek } from "../providers/deepseek-writing";
import type { ChatProviderRequest, MarkdownProviderRequest, ModelProvider } from "../shared/provider-contracts";
import { isModelId, type ModelId, type ModelStatus } from "../shared/model-catalog";
import type { ModelCallConversation } from "../shared/model-calls";
import type { ModelFilesAccount } from "../shared/model-files";
import { ModelCallHistory, type TrafficOrigin } from "./model-calls";

interface StoredModelSettings { model: ModelId; encrypted: string }
interface CredentialStorage {
  isEncryptionAvailable(): boolean;
  encryptString(value: string): Buffer;
  decryptString(value: Buffer): string;
}

export function modelSettings(
  profile: string, mock: ModelProvider, safeStorage: CredentialStorage,
  transport: DeepSeekTransport = (url, init) => fetch(url, init),
  history = new ModelCallHistory(),
  connectSpeech?: SpeechSocketConnect,
) {
  const file = path.join(profile, "provider.json");
  let settings: StoredModelSettings = { model: "mock", encrypted: "" };
  let credentialRevision = 0;
  let credentialController = new AbortController();
  const credentialChanged = "The DeepSeek credential changed. Refresh Provider Store and try again.";
  try {
    const saved = JSON.parse(fs.readFileSync(file, "utf8")) as Partial<StoredModelSettings> & Record<string, unknown> | null;
    if (!saved || !isModelId(saved.model) || typeof saved.encrypted !== "string") throw new Error("Invalid model settings");
    settings = { model: saved.model, encrypted: saved.encrypted };
    if ("protocol" in saved || "safetyCheck" in saved || "clientContext" in saved) {
      try { writeSettings(settings); }
      catch { console.warn("Could not update saved model settings"); }
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") console.warn("Could not read model settings");
  }
  const status = (): ModelStatus => ({ model: settings.model, hasKey: Boolean(settings.encrypted) });
  const filesAccount = (): ModelFilesAccount => ({ hasKey: Boolean(settings.encrypted), revision: credentialRevision });
  function credential(revision: unknown) {
    if (revision !== credentialRevision) throw new Error(credentialChanged);
    if (!settings.encrypted) throw new Error("Add a DeepSeek API key in Settings.");
    const signal = credentialController.signal;
    try {
      const key = safeStorage.decryptString(Buffer.from(settings.encrypted, "base64"));
      if (key.trim()) return { key, signal };
    } catch { /* The stored credential can be unavailable to this Windows user. */ }
    throw new Error("Could not unlock the DeepSeek API key. Re-enter it in Settings.");
  }
  function fileRequest<T>(origin: TrafficOrigin, run: (files: ReturnType<typeof deepSeekFiles>) => Promise<T>) {
    return history.request(transport, origin, undefined, ({ transport }) => run(deepSeekFiles(transport, credential)));
  }
  const storeOrigin = (root?: string): TrafficOrigin => ({ root, feature: "Provider Store", initiator: "Provider Store" });
  const files = {
    list: (revision: unknown, query?: unknown, root?: string) => fileRequest(storeOrigin(root), files => files.list(revision, query)),
    read: (revision: unknown, id: unknown, root?: string) => fileRequest(storeOrigin(root), files => files.read(revision, id)),
    upload: (revision: unknown, options: unknown, chooseFile: () => Promise<string | undefined>, root?: string) =>
      fileRequest(storeOrigin(root), files => files.upload(revision, options, chooseFile)),
    remove: (revision: unknown, id: unknown, root?: string) => fileRequest(storeOrigin(root), files => files.remove(revision, id)),
    listForAttachment: (revision: unknown, query: unknown, root: string) =>
      fileRequest({ root, feature: "Conversation attachment", initiator: "Conversation file picker" }, files => files.list(revision, query)),
  };
  function webResearch(root?: string): ReturnType<typeof deepSeekWebResearch> {
    const origin = { root, feature: "Web research" };
    return {
      search: (...args) => history.request(transport, origin, undefined, ({ transport }) =>
        deepSeekWebResearch(transport, credential).search(...args)),
      fetch: (...args) => history.request(transport, origin, undefined, ({ transport }) =>
        deepSeekWebResearch(transport, credential).fetch(...args)),
    };
  }
  function accountDetails(root?: string) {
    const { key, signal } = credential(credentialRevision);
    return readDeepSeekAccount(transport, key, signal, request =>
      history.request(transport, { root, feature: "Provider account", initiator: "Provider Store" }, undefined,
        ({ transport }) => request(transport)));
  }
  function media(revision: unknown, request: MediaRequest, signal: AbortSignal, source?: Parameters<typeof runDeepSeekMedia>[4], root?: string) {
    const key = credential(revision);
    const active = AbortSignal.any([signal, key.signal, AbortSignal.timeout(180_000)]);
    const feature = request.kind === "ocr" ? "OCR" : request.kind === "transcribe" ? "Transcription" : "Text to speech";
    if (request.kind === "speak" && request.mode === "stream") {
      return history.speechSocket({ root, feature }, key.key, active, (events, signal) =>
        runDeepSeekMedia(transport, key.key, signal, request, source, { connect: connectSpeech, events }));
    }
    const binaryResponse = request.kind === "speak" ? { filename: "speech.wav", mediaType: "audio/wav" } : undefined;
    return history.request(transport, { root, feature, binaryResponse }, undefined, ({ transport }) =>
      runDeepSeekMedia(transport, key.key, active, request, source));
  }
  function writeSettings(next: StoredModelSettings) {
    fs.writeFileSync(file + ".tmp", JSON.stringify(next));
    fs.renameSync(file + ".tmp", file);
  }
  function persist(next: StoredModelSettings) {
    writeSettings(next);
    const changed = next.encrypted !== settings.encrypted;
    settings = next;
    if (changed) {
      credentialRevision += 1;
      credentialController.abort(new Error(credentialChanged));
      credentialController = new AbortController();
    }
    return status();
  }
  function configure(model: unknown, key: unknown) {
    if (!isModelId(model) || typeof key !== "string" || key.length > 4096)
      throw new Error("Invalid model configuration");
    let encrypted = settings.encrypted;
    if (key) {
      if (!key.trim()) throw new Error("Enter a nonempty DeepSeek API key");
      if (!safeStorage.isEncryptionAvailable()) throw new Error("Windows credential encryption unavailable");
      encrypted = safeStorage.encryptString(key.trim()).toString("base64");
    }
    if (model !== "mock" && !encrypted) throw new Error("Enter your DeepSeek API key");
    return persist({ model, encrypted });
  }
  function clearKey(provider: unknown) {
    if (provider !== "deepseek") throw new Error("Unknown provider credential");
    return settings.encrypted ? persist({ ...settings, encrypted: "" }) : status();
  }
  async function attachment(id: string, root?: string, conversation?: ModelCallConversation, signal?: AbortSignal) {
    function unavailable(message: string) {
      const error = new Error(message);
      error.name = "UnavailableModelFile";
      return error;
    }
    if (settings.model !== "deepseek-flash") throw unavailable("Provider files require DeepSeek Flash.");
    try {
      const revision = credentialRevision;
      const file = await history.request(transport, { root, feature: "Conversation attachment", conversation }, undefined,
        ({ transport }) => deepSeekFiles(transport, revision => {
          const current = credential(revision);
          return signal ? { ...current, signal: AbortSignal.any([current.signal, signal]) } : current;
        }).read(revision, id));
      if (file.expiresAt !== undefined && file.expiresAt <= Math.floor(Date.now() / 1000)) throw new Error();
      return { id: file.id, filename: file.filename };
    } catch {
      signal?.throwIfAborted();
      throw unavailable("The attached DeepSeek file is unavailable. It may have expired, been deleted, or belong to another account.");
    }
  }
  async function answer(request: ChatProviderRequest, signal: AbortSignal, mode: "structured" | "plain" | "hosted" | "clarification",
    feature: string, conversation?: ModelCallConversation, save?: Parameters<ModelProvider["answer"]>[2], root?: string) {
    const origin = { root, feature, conversation };
    const attachmentIds = new Set(request.messages.flatMap(message => message.modelFile ? [message.modelFile.id] : []));
    const currentFiles = new Map<string, Awaited<ReturnType<typeof attachment>>>();
    const revision = credentialRevision;
    for (const id of attachmentIds) {
      signal.throwIfAborted();
      currentFiles.set(id, await attachment(id, root, conversation, signal));
    }
    if (attachmentIds.size && revision !== credentialRevision) {
      const error = new Error("The DeepSeek credential changed. Retry with the account that owns the attached file.");
      error.name = "UnavailableModelFile";
      throw error;
    }
    if (settings.model === "mock") return history.local(origin, save, inspect => mock.answer(request, signal, inspect));
    if (currentFiles.size) {
      request = { ...request, messages: request.messages.map(message => message.modelFile
        ? { ...message, modelFile: currentFiles.get(message.modelFile.id) } : message) };
    }
    const model = settings.model;
    const active = AbortSignal.any([signal, credentialController.signal]);
    return history.request(transport, origin, save, ({ inspect, transport }) => answerDeepSeek(request, active, {
      model,
      readKey: () => credential(revision).key,
      structured: mode === "structured", hosted: mode === "hosted", clarify: mode === "clarification",
      inspect, transport,
    }));
  }
  async function localCall<T>(feature: string, body: Record<string, unknown>, prompt: string, run: () => T | Promise<T>,
    conversation?: ModelCallConversation, root?: string) {
    return history.local({ feature, conversation, root }, undefined, async inspect => {
      const snapshot = { provider: "mock", prompt, body } as const;
      await inspect(snapshot);
      const result = await run();
      const response = typeof result === "string" ? result : JSON.stringify(result);
      if (response !== undefined) await inspect({ ...snapshot, response }, true);
      return result;
    });
  }
  const propose = async (request: MarkdownProviderRequest, signal: AbortSignal, root?: string) => {
    const feature = "Markdown edit proposal";
    if (settings.model === "mock") return localCall(feature, { ...request }, request.messages.at(-1)?.text ?? "",
      () => mock.propose(request, signal), undefined, root);
    const reply = await answer(markdownEditRequest(request), signal, "plain", feature, undefined, undefined, root);
    if (reply.status !== "completed") return reply;
    return parseMarkdownEdits(reply.answer.text, request);
  };
  async function complete(prefix: unknown, suffix: unknown = "", root?: string) {
    if (typeof prefix !== "string" || prefix.length > 800 || typeof suffix !== "string" || suffix.length > 800) {
      throw new Error("Invalid writing context");
    }
    const feature = "Writing suggestion";
    if (settings.model === "mock") return localCall(feature, { prefix }, prefix,
      () => prefix.trimEnd().endsWith(":") ? " a source-backed example." : " This follows from the source evidence.", undefined, root);
    const { key, signal } = credential(credentialRevision);
    const model = settings.model;
    return history.request(transport, { root, feature }, undefined, ({ transport, inspect }) =>
      completeDeepSeek(transport, model, key, signal, prefix, suffix, inspect));
  }
  const hosted: ModelProvider["answer"] = (request, signal, inspect, conversation, root) =>
    answer(request, signal, "hosted", conversation ? "Conversation reply" : "Web research", conversation, inspect, root);
  const clarify: NonNullable<ModelProvider["clarifyCitations"]> = async (citations, signal, inspect, conversation, root) => {
    const reply = await answer({ messages: [{ role: "user", text: JSON.stringify({ citations }) }], evidence: [] },
      signal, "clarification", "Citation resolution", conversation, inspect, root);
    return reply.status === "completed" ? reply.answer.text : undefined;
  };
  const provider: ModelProvider = { get titleInAnswer() { return settings.model !== "mock"; }, answer: (request, signal, inspect, conversation, root) =>
    answer(request, signal, "structured", "Conversation reply", conversation, inspect, root),
    get generateLabel(): ModelProvider["generateLabel"] {
      if (settings.model !== "mock" || !mock.generateLabel) return undefined;
      return (question, signal, conversation, root) =>
        localCall("Conversation label", { question }, question, () => mock.generateLabel!(question, signal), conversation, root);
    },
    get answerHosted() { return settings.model === "mock" ? undefined : hosted; },
    get clarifyCitations() { return settings.model === "mock" ? undefined : clarify; }, propose };
  return { status, configure, clearKey, complete, propose, provider, history, files, filesAccount, accountDetails, attachment, media, webResearch };
}
