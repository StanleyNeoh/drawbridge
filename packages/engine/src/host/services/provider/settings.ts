import fs from "node:fs";
import path from "node:path";
import { isModelId, modelCatalog, providerForModel, type ModelId, type ModelProviderId, type ModelStatus } from "../../../shared/model-catalog";

interface StoredModelSettings {
  model: ModelId;
  credentials: Partial<Record<ModelProviderId, string>>;
}

export interface CredentialStorage {
  isEncryptionAvailable(): boolean;
  getSelectedStorageBackend?(): string;
  encryptString(value: string): Buffer;
  decryptString(value: Buffer): string;
}

export function createProviderSettings(profile: string, safeStorage: CredentialStorage, platform = process.platform) {
  const file = path.join(profile, "provider.json");
  let settings: StoredModelSettings = { model: "mock", credentials: {} };
  let revision = 0;
  let modelSelectionVersion = 0;
  let controller = new AbortController();
  const credentialChanged = "The Provider credential changed. Refresh Provider Store and try again.";
  function requireEncryption() {
    if (!safeStorage.isEncryptionAvailable() || (platform === "linux" && safeStorage.getSelectedStorageBackend?.() === "basic_text")) {
      throw new Error(platform === "linux" ? "Credential encryption unavailable. Unlock a desktop keyring to store or use Provider API keys." : "Credential encryption unavailable.");
    }
  }
  try {
    const saved: Partial<StoredModelSettings> = JSON.parse(fs.readFileSync(file, "utf8"));
    if (!saved || !isModelId(saved.model) || !saved.credentials || Array.isArray(saved.credentials) ||
      typeof saved.credentials !== "object" || Object.entries(saved.credentials).some(([id, value]) =>
        !Object.hasOwn(modelCatalog, id) || typeof value !== "string")) throw new Error("Invalid Provider settings");
    settings = { model: saved.model, credentials: saved.credentials };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") console.warn("Could not read model settings");
  }

  const status = (): ModelStatus => ({
    model: settings.model,
    configuredProviders: (Object.keys(modelCatalog) as ModelProviderId[]).filter(id => Boolean(settings.credentials[id])),
  });

  function credential(expected: unknown) {
    if (expected !== revision) throw new Error(credentialChanged);
    const provider = providerForModel(settings.model);
    const encrypted = settings.credentials[provider];
    const label = modelCatalog[provider].label;
    if (!encrypted) throw new Error(`Add a ${label} API key in Settings.`);
    const signal = controller.signal;
    signal.throwIfAborted();
    requireEncryption();
    try {
      const key = safeStorage.decryptString(Buffer.from(encrypted, "base64"));
      if (key.trim()) return { key, signal };
    } catch { /* A copied profile may refer to another user's key. */ }
    throw new Error(`Could not unlock the ${label} API key. Re-enter it in Settings.`);
  }

  function persist(next: StoredModelSettings) {
    fs.writeFileSync(file + ".tmp", JSON.stringify(next), { mode: 0o600 });
    fs.renameSync(file + ".tmp", file);
    const previous = providerForModel(settings.model);
    const changed = previous !== providerForModel(next.model) || next.credentials[previous] !== settings.credentials[previous];
    if (settings.model !== next.model) modelSelectionVersion++;
    settings = next;
    if (changed) {
      revision++;
      controller.abort(new Error(credentialChanged));
      controller = new AbortController();
    }
    return status();
  }

  function prepareConfiguration(model: unknown, key: unknown) {
    if (!isModelId(model) || typeof key !== "string" || key.length > 4096)
      throw new Error("Invalid model configuration");
    const provider = providerForModel(model);
    const { requiresKey, label } = modelCatalog[provider];
    const credentials = { ...settings.credentials };
    if (requiresKey && key) {
      if (!key.trim()) throw new Error(`Enter a nonempty ${label} API key`);
      requireEncryption();
      credentials[provider] = safeStorage.encryptString(key.trim()).toString("base64");
    }
    if (requiresKey && !credentials[provider]) throw new Error(`Enter your ${label} API key`);
    return { model, commit: () => persist({ model, credentials }) };
  }

  function clearKey(provider: unknown) {
    if (typeof provider !== "string" || !Object.hasOwn(modelCatalog, provider)) throw new Error("Unknown provider credential");
    const id = provider as ModelProviderId;
    if (!settings.credentials[id]) return status();
    const credentials = { ...settings.credentials };
    delete credentials[id];
    return persist({ ...settings, credentials });
  }

  return { status, credential, currentCredential: () => credential(revision),
    revision: () => revision, modelSelectionVersion: () => modelSelectionVersion, signal: () => controller.signal,
    stop: () => controller.abort(new Error("Provider changed.")),
    resume: () => { if (controller.signal.aborted) controller = new AbortController(); },
    prepareConfiguration, clearKey };
}
