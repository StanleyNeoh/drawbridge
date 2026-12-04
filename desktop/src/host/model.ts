import fs from "node:fs";
import path from "node:path";
import { parseMarkdownEdits } from "../research/writing/edits";
import { answerDeepSeek, type DeepSeekTransport } from "../providers/deepseek";
import { deepSeekFiles } from "../providers/deepseek-files";
import { readDeepSeekAccount } from "../providers/deepseek-account";
import { runDeepSeekMedia } from "../providers/deepseek-media";
import { deepSeekWebResearch } from "../providers/deepseek-web-research";
import { answerDeepSeekMessages } from "../providers/deepseek-messages";
import { clarificationPrompt } from "../research/context/citations";
import type { MediaRequest } from "../shared/model-media";
import { markdownEditRequest } from "../research/prompts/markdown-edit";
import { completeDeepSeek } from "../providers/deepseek-writing";
import type { ChatProviderRequest, MarkdownProviderRequest, ModelProvider } from "../shared/provider-contracts";
import { isModelId, isModelProtocol, type ModelId, type ModelProtocol } from "../shared/model-catalog";
import type { ModelCallConversation } from "../shared/model-calls";
import type { ModelFilesAccount } from "../shared/model-files";
import { ModelCallHistory } from "./model-calls";

interface StoredModelSettings { model: ModelId; encrypted: string; safetyCheck?: boolean; protocol?: ModelProtocol; clientContext?: boolean }
interface CredentialStorage {
  isEncryptionAvailable(): boolean;
  encryptString(value: string): Buffer;
  decryptString(value: Buffer): string;
}

export function modelSettings(
  profile: string, mock: ModelProvider, safeStorage: CredentialStorage,
  transport: DeepSeekTransport = (url, init) => fetch(url, init),
  history = new ModelCallHistory(undefined, profile),
) {
  const file = path.join(profile, "provider.json");
  let settings: StoredModelSettings = { model: "mock", encrypted: "" };
  let credentialRevision = 0;
  let credentialController = new AbortController();
  const credentialChanged = "The DeepSeek credential changed. Refresh Model files and try again.";
  try {
    const saved = JSON.parse(fs.readFileSync(file, "utf8")) as Partial<StoredModelSettings> | null;
    if (!saved || !isModelId(saved.model) || typeof saved.encrypted !== "string") throw new Error("Invalid model settings");
    settings = { model: saved.model, encrypted: saved.encrypted, ...(saved.safetyCheck === true && { safetyCheck: true }),
      ...(isModelProtocol(saved.protocol) && saved.protocol !== "openai" && { protocol: saved.protocol }),
      ...(saved.clientContext === true && { clientContext: true }) };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") console.warn("Could not read model settings");
  }
  const status = () => ({ model: settings.model, hasKey: Boolean(settings.encrypted), ...(settings.safetyCheck && { safetyCheck: true }),
    ...(settings.protocol && { protocol: settings.protocol }), ...(settings.clientContext && { clientContext: true }) });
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
  const files = deepSeekFiles(transport, credential, () => settings.protocol === "messages");
  const webResearch = deepSeekWebResearch(transport, credential);
  function accountDetails() {
    const { key, signal } = credential(credentialRevision);
    return readDeepSeekAccount(transport, key, signal);
  }
  function media(revision: unknown, request: MediaRequest, signal: AbortSignal, source?: Parameters<typeof runDeepSeekMedia>[4]) {
    const key = credential(revision);
    return runDeepSeekMedia(transport, key.key, AbortSignal.any([signal, key.signal, AbortSignal.timeout(180_000)]), request, source);
  }
  function persist(next: StoredModelSettings) {
    fs.writeFileSync(file + ".tmp", JSON.stringify(next));
    fs.renameSync(file + ".tmp", file);
    const changed = next.encrypted !== settings.encrypted || next.protocol !== settings.protocol;
    settings = next;
    if (changed) {
      credentialRevision += 1;
      credentialController.abort(new Error(credentialChanged));
      credentialController = new AbortController();
    }
    return status();
  }
  function configure(model: unknown, key: unknown, safetyCheck: unknown = settings.safetyCheck ?? false,
    protocol: unknown = settings.protocol ?? "openai", clientContext: unknown = settings.clientContext ?? false) {
    if (!isModelId(model) || typeof key !== "string" || key.length > 4096 || typeof safetyCheck !== "boolean" ||
      !isModelProtocol(protocol) || typeof clientContext !== "boolean")
      throw new Error("Invalid model configuration");
    let encrypted = settings.encrypted;
    if (key) {
      if (!key.trim()) throw new Error("Enter a nonempty DeepSeek API key");
      if (!safeStorage.isEncryptionAvailable()) throw new Error("Windows credential encryption unavailable");
      encrypted = safeStorage.encryptString(key.trim()).toString("base64");
    }
    if (model !== "mock" && !encrypted) throw new Error("Enter your DeepSeek API key");
    return persist({ model, encrypted, ...(safetyCheck && { safetyCheck: true }), ...(protocol !== "openai" && { protocol }),
      ...(clientContext && { clientContext: true }) });
  }
  function clearKey(provider: unknown) {
    if (provider !== "deepseek") throw new Error("Unknown provider credential");
    return settings.encrypted ? persist({ ...settings, encrypted: "" }) : status();
  }
  async function attachment(id: string) {
    function unavailable(message: string) {
      const error = new Error(message);
      error.name = "UnavailableModelFile";
      return error;
    }
    if (settings.model !== "deepseek-flash") throw unavailable("Model files require DeepSeek Flash.");
    try {
      const file = await files.read(credentialRevision, id);
      if (file.expiresAt !== undefined && file.expiresAt <= Math.floor(Date.now() / 1000)) throw new Error();
      const visual = file.purpose === "user_data" || file.purpose === undefined;
      const content = visual && (file.mediaType?.startsWith("image/") || /\.(png|jpe?g|webp|gif)$/i.test(file.filename)) ? "image" as const : "document" as const;
      return { id: file.id, filename: file.filename, ...(settings.protocol && { content }) };
    } catch {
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
      currentFiles.set(id, await attachment(id));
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
    if (settings.protocol === "messages") {
      const current = credential(credentialRevision);
      const model = settings.model;
      return history.request(transport, origin, save, ({ transport, inspect }) => answerDeepSeekMessages(
        mode === "clarification" ? { ...request, instructions: clarificationPrompt } : request,
        AbortSignal.any([signal, current.signal]), { key: current.key, model,
          structured: mode === "structured", hosted: mode === "hosted",
          safetyCheck: settings.safetyCheck, clientContext: settings.clientContext, transport, inspect }));
    }
    const responses = settings.protocol === "responses";
    const current = responses ? credential(credentialRevision) : undefined;
    const model = settings.model;
    return history.request(transport, origin, save, ({ inspect, transport }) => answerDeepSeek(request, current ? AbortSignal.any([signal, current.signal]) : signal, {
      model,
      readKey: () => current?.key ?? safeStorage.decryptString(Buffer.from(settings.encrypted, "base64")),
      structured: mode === "structured", hosted: mode === "hosted", clarify: mode === "clarification",
      responses, safetyCheck: settings.safetyCheck, clientContext: settings.clientContext, inspect, transport,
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
    answer(request, signal, "hosted", "Web research", conversation, inspect, root);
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
    get answerHosted() { return settings.model === "mock" || settings.protocol === "messages" && settings.model !== "deepseek-flash" ? undefined : hosted; },
    get clarifyCitations() { return settings.model === "mock" ? undefined : clarify; }, propose };
  return { status, configure, clearKey, complete, propose, provider, history, files, filesAccount, accountDetails, attachment, media, webResearch };
}
