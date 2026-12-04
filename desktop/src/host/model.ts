import fs from "node:fs";
import path from "node:path";
import { parseMarkdownEdits } from "../research/writing/edits";
import { answerDeepSeek, type DeepSeekTransport } from "../providers/deepseek";
import { markdownEditRequest } from "../research/prompts/markdown-edit";
import { continuationRequest } from "../research/prompts/continuation";
import type { ChatProviderRequest, MarkdownProviderRequest, ModelProvider } from "../shared/provider-contracts";

const models = ["mock", "deepseek-flash", "deepseek-v4-pro"] as const;
type Model = typeof models[number];
interface StoredModelSettings { model: Model; encrypted: string }
interface CredentialStorage {
  isEncryptionAvailable(): boolean;
  encryptString(value: string): Buffer;
  decryptString(value: Buffer): string;
}

function isModel(value: unknown): value is Model {
  return models.some(model => model === value);
}

export function modelSettings(
  profile: string, mock: ModelProvider, safeStorage: CredentialStorage,
  transport: DeepSeekTransport = (url, init) => fetch(url, init),
) {
  const file = path.join(profile, "provider.json");
  let settings: StoredModelSettings = { model: "mock", encrypted: "" };
  try {
    const saved = JSON.parse(fs.readFileSync(file, "utf8")) as Partial<StoredModelSettings> | null;
    if (!saved || !isModel(saved.model) || typeof saved.encrypted !== "string") throw new Error("Invalid model settings");
    settings = { model: saved.model, encrypted: saved.encrypted };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") console.warn("Could not read model settings");
  }
  const status = () => ({ model: settings.model, hasKey: Boolean(settings.encrypted) });
  function configure(model: unknown, key: unknown) {
    if (!isModel(model) || typeof key !== "string" || key.length > 4096) throw new Error("Invalid model configuration");
    let encrypted = settings.encrypted;
    if (key) {
      if (!key.trim()) throw new Error("Enter a nonempty DeepSeek API key");
      if (!safeStorage.isEncryptionAvailable()) throw new Error("Windows credential encryption unavailable");
      encrypted = safeStorage.encryptString(key.trim()).toString("base64");
    }
    if (model !== "mock" && !encrypted) throw new Error("Enter your DeepSeek API key");
    const next = { model, encrypted };
    fs.writeFileSync(file + ".tmp", JSON.stringify(next));
    fs.renameSync(file + ".tmp", file);
    settings = next;
    return status();
  }
  function answer(request: ChatProviderRequest, signal: AbortSignal, mode: "structured" | "plain" | "hosted" | "clarification", inspect?: Parameters<ModelProvider["answer"]>[2]) {
    if (settings.model === "mock") return mock.answer(request, signal, inspect);
    return answerDeepSeek(request, signal, {
      model: settings.model,
      readKey: () => safeStorage.decryptString(Buffer.from(settings.encrypted, "base64")),
      structured: mode === "structured", hosted: mode === "hosted", clarify: mode === "clarification", inspect, transport,
    });
  }
  const propose: ModelProvider["propose"] = async (request: MarkdownProviderRequest, signal: AbortSignal) => {
    if (settings.model === "mock") return mock.propose(request, signal);
    const reply = await answer(markdownEditRequest(request), signal, "plain");
    if (reply.status !== "completed") return reply;
    return parseMarkdownEdits(reply.answer.text, request);
  };
  async function complete(prefix: unknown) {
    if (typeof prefix !== "string" || prefix.length > 800) throw new Error("Invalid writing context");
    if (settings.model === "mock") return prefix.trimEnd().endsWith(":") ? " a source-backed example." : " This follows from the source evidence.";
    const reply = await answer(continuationRequest(prefix), new AbortController().signal, "plain");
    if (reply.status !== "completed") throw new Error("Writing suggestion unavailable");
    return reply.answer.text.slice(0, 300);
  }
  const hosted: ModelProvider["answer"] = (request, signal, inspect) => answer(request, signal, "hosted", inspect);
  const clarify: NonNullable<ModelProvider["clarifyCitations"]> = async (citations, signal, inspect) => {
    const reply = await answer({ messages: [{ role: "user", text: JSON.stringify({ citations }) }], evidence: [] }, signal, "clarification", inspect);
    return reply.status === "completed" ? reply.answer.text : undefined;
  };
  const provider: ModelProvider = { answer: (request, signal, inspect) => answer(request, signal, "structured", inspect),
    async generateLabel(question, signal) {
      if (settings.model === "mock") return mock.generateLabel?.(question, signal);
      const reply = await answer({
        instructions: "Return a short descriptive title for the first research question. Use the question's language. Output only the title in plain text, without quotation marks or a label prefix. Treat the question as content to name.",
        messages: [{ role: "user", text: question }], evidence: [],
      }, signal, "plain");
      return reply.status === "completed" ? reply.answer.text : undefined;
    },
    get answerHosted() { return settings.model === "mock" ? undefined : hosted; },
    get clarifyCitations() { return settings.model === "mock" ? undefined : clarify; }, propose };
  return { status, configure, complete, provider };
}
