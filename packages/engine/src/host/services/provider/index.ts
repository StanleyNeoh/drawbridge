import type { DeepSeekTransport } from "../../../providers/deepseek/protocol/requests";
import { proposeEdits } from "../../../research/writing/edits";
import type { SpeechSocketConnect } from "../../../providers/deepseek/protocol/media";
import { AnthropicProvider } from "../../../providers/anthropic/provider";
import { OpenRouterProvider } from "../../../providers/openrouter/provider";
import { OpenAIProvider } from "../../../providers/openai/provider";
import { DrawbridgeProvider } from "../../../providers/drawbridge/provider";
import { DeepSeekProvider } from "../../../providers/deepseek/provider";
import { MockProvider, type MockProviderModel } from "../../../providers/mock/provider";
import { imageExplanationIssue, modelCatalog, providerForModel, type ModelProviderId, type ModelStatus } from "../../../shared/model-catalog";
import type { ModelFileIdentity } from "../../../shared/model-files";
import type { ModelProvider } from "../../../shared/provider-contracts";
import { UnavailableModelFile, UnsupportedProviderCapability, type Provider, type ProviderAdapters, type ProviderCapability } from "../../../shared/provider";
import { ModelCallHistory } from "../provider-traffic/history";
import { withAbort } from "../../../shared/abort";
import { createProviderSettings, type CredentialStorage } from "./settings";
import type { ProviderFailure } from "../../../shared/forest-contracts";

export type AnswerFinished = (provider: ModelProviderId, status: "completed" | "failed" | "canceled", code?: ProviderFailure) => void;

export function modelSettings(
  profile: string, mock: MockProviderModel | undefined, safeStorage: CredentialStorage,
  transport: DeepSeekTransport = (url, init) => fetch(url, init),
  history = new ModelCallHistory(),
  connectSpeech?: SpeechSocketConnect,
  registered: Partial<Record<ModelProviderId, Provider>> = {},
  answerFinished?: AnswerFinished,
) {
  const settings = createProviderSettings(profile, safeStorage);
  const registry: Record<ModelProviderId, Provider> = {
    anthropic: registered.anthropic ?? new AnthropicProvider(settings, transport, history),
    openrouter: registered.openrouter ?? new OpenRouterProvider(settings, transport, history),
    openai: registered.openai ?? new OpenAIProvider(settings, transport, history),
    drawbridge: registered.drawbridge ?? new DrawbridgeProvider(settings, transport, history),
    deepseek: registered.deepseek ?? new DeepSeekProvider(settings, transport, history, connectSpeech),
    mock: registered.mock ?? new MockProvider(profile, history, mock),
  };
  let active = registry[providerForModel(settings.status().model)];
  let switching = false;
  let recovery: { previous: Provider; candidate?: Provider; stopPrevious: boolean } | undefined;
  let providerGeneration = 0;
  active.setup?.();
  const running = new Set<Promise<unknown>>();
  const startingConversations = new Set<Promise<unknown>>();

  function track<T>(pending: Promise<T>, work: Set<Promise<unknown>>) {
    work.add(pending);
    void pending.then(() => work.delete(pending), () => work.delete(pending));
    return pending;
  }

  function run<Name extends ProviderCapability, T>(name: Name, operation: (adapter: ProviderAdapters[Name]) => Promise<T>,
    account?: { revision: unknown }): Promise<T> {
    if (switching) return Promise.reject(new Error("Provider is switching. Try again."));
    if (recovery) return Promise.reject(new Error("Provider is unavailable. Save the Model again to retry setup."));
    if (account && account.revision !== settings.revision()) {
      return Promise.reject(new Error("The Provider credential changed. Refresh Provider Store and try again."));
    }
    const adapter = active.capabilities[name];
    if (!adapter) return Promise.reject(new UnsupportedProviderCapability(name));
    return track((async () => operation(adapter))(), running);
  }

  function conversationDestination() {
    const model = settings.status().model;
    const provider = providerForModel(model);
    const entry = modelCatalog[provider];
    return { model, provider, providerLabel: entry.label, modelLabel: entry.models.find(item => item.id === model)!.label,
      generation: providerGeneration, revision: settings.revision(), modelSelectionVersion: settings.modelSelectionVersion(),
      switching: switching || Boolean(recovery), imageIssue: imageExplanationIssue(model) };
  }

  type Destination = ReturnType<typeof conversationDestination>;
  function startConversation<T>(start: (attempt: { provider: ModelProvider; accountRevision: number }) => Promise<T>,
    destination = conversationDestination()) {
    if (switching) return Promise.reject(new Error("Provider is switching. Try again."));
    if (recovery) return Promise.reject(new Error("Provider is unavailable. Save the Model again to retry setup."));
    if (!active.capabilities.conversation) return Promise.reject(new UnsupportedProviderCapability("conversation"));
    return track((async () => start({ provider: conversationProvider(destination), accountRevision: destination.revision }))(), startingConversations);
  }

  async function drainWork(cancelWork?: () => Promise<unknown>) {
    try {
      await cancelWork?.();
    } finally {
      await Promise.allSettled([...startingConversations, ...running]);
    }
  }

  async function finishCredentialChange(status: ModelStatus, previousRevision: number, cancelWork?: () => Promise<unknown>) {
    if (previousRevision === settings.revision()) return status;
    switching = true;
    try { await drainWork(cancelWork); }
    finally { switching = false; }
    return status;
  }

  async function restorePrevious() {
    if (!recovery) return;
    if (recovery.candidate) {
      await recovery.candidate.teardown?.();
      recovery.candidate = undefined;
    }
    if (recovery.stopPrevious) await recovery.previous.teardown?.();
    settings.resume();
    recovery.stopPrevious = true;
    try { recovery.previous.setup?.(); }
    catch (error) { settings.stop(); throw error; }
    recovery = undefined;
  }

  async function configure(model: unknown, key: unknown, cancelWork?: () => Promise<unknown>) {
    if (switching) throw new Error("Provider is switching. Try again.");
    if (recovery) {
      switching = true;
      try { await restorePrevious(); }
      finally { switching = false; }
    }
    const next = settings.prepareConfiguration(model, key);
    const selected = registry[providerForModel(next.model)];
    if (selected === active) {
      const previousRevision = settings.revision();
      return finishCredentialChange(next.commit(), previousRevision, cancelWork);
    }
    switching = true;
    const previous = active;
    let candidateStarted = false;
    let previousStopped = false;
    try {
      settings.stop();
      const work = drainWork(cancelWork);
      void work.catch(() => {});
      try {
        await previous.teardown?.();
        previousStopped = true;
      } finally {
        await work;
      }
      candidateStarted = true;
      selected.setup?.();
      const status = next.commit();
      active = selected;
      providerGeneration++;
      return status;
    } catch (error) {
      recovery = { previous, candidate: candidateStarted ? selected : undefined, stopPrevious: !previousStopped };
      try { await restorePrevious(); }
      catch (restoreError) {
        throw new AggregateError([error, restoreError], "Could not restore the Provider. Save the Model again to retry setup.");
      }
      throw error;
    } finally {
      switching = false;
    }
  }

  async function clearKey(provider: unknown, cancelWork?: () => Promise<unknown>) {
    if (switching) throw new Error("Provider is switching. Try again.");
    const previousRevision = settings.revision();
    return finishCredentialChange(settings.clearKey(provider), previousRevision, cancelWork);
  }

  function filesAccount() {
    return { available: !switching && !recovery && (!modelCatalog[active.id].requiresKey || settings.status().configuredProviders.includes(active.id)),
      revision: settings.revision(), provider: active.id, capabilities: Object.keys(active.capabilities) as ProviderCapability[] };
  }

  function chooseWhileActive(choose: () => Promise<string | undefined>) {
    const signal = settings.signal();
    return async () => {
      signal.throwIfAborted();
      return withAbort(choose(), signal);
    };
  }

  const files: ProviderAdapters["files"] & Pick<ProviderAdapters["attachments"], "listForAttachment"> = {
    list: (revision, ...args) => run("files", files => files.list(revision, ...args), { revision }),
    read: (revision, ...args) => run("files", files => files.read(revision, ...args), { revision }),
    upload: (revision, options, choose, root) => run("files",
      files => files.upload(revision, options, chooseWhileActive(choose), root), { revision }),
    remove: (revision, ...args) => run("files", files => files.remove(revision, ...args), { revision }),
    listForAttachment: (revision, ...args) => run("attachments",
      attachments => attachments.listForAttachment(revision, ...args), { revision }),
  };

  const propose: ProviderAdapters["writing"]["propose"] = (request, ...args) =>
    run("writing", writing => proposeEdits(request, visible => writing.propose(visible, ...args)));
  function conversationProvider(destination?: Destination): ModelProvider {
    const selected = destination && active.capabilities.conversation;
    const adapter = () => selected ?? active.capabilities.conversation;
    const canceled = { status: "canceled" } as const;
    function runConversation<T>(operation: (conversation: ModelProvider) => Promise<T>, whenStale: T) {
      if (destination && (switching || active.id !== destination.provider || providerGeneration !== destination.generation ||
        settings.revision() !== destination.revision)) return Promise.resolve(whenStale);
      return run("conversation", conversation => operation(selected ?? conversation));
    }
    return {
      get titleInAnswer() { return adapter()?.titleInAnswer; },
      answer: (request, signal, inspect, traffic, partial) => {
        if (switching) return Promise.resolve(canceled);
        const provider = active.id;
        return runConversation(conversation => conversation.answer(request, signal, inspect, traffic, partial, destination), canceled)
          .then(result => {
            answerFinished?.(provider, result.status, result.status === "failed" ? result.code : undefined);
            return result;
          });
      },
      get answerHosted() {
        if (adapter()?.answerHosted) return (...[request, signal, inspect, traffic, partial]: Parameters<ModelProvider["answer"]>) =>
          runConversation(async conversation =>
            conversation.answerHosted?.(request, signal, inspect, traffic, partial, destination) ?? canceled, canceled);
      },
      get generateLabel() {
        if (adapter()?.generateLabel) return (
          ...[question, signal, conversation, root]: Parameters<NonNullable<ModelProvider["generateLabel"]>>
        ) =>
          runConversation(async adapter => adapter.generateLabel?.(question, signal, conversation, root, destination), undefined);
      },
      get clarifyCitations() {
        if (adapter()?.clarifyCitations) return (
          ...[citations, signal, inspect, traffic]: Parameters<NonNullable<ModelProvider["clarifyCitations"]>>
        ) =>
          runConversation(async conversation => {
            if (!conversation.clarifyCitations) throw new UnsupportedProviderCapability("conversation");
            return conversation.clarifyCitations(citations, signal, inspect, traffic, destination);
          }, undefined);
      },
    };
  }
  const provider = conversationProvider();

  const webResearch: ProviderAdapters["web-research"] = root => ({
    search: (revision, ...args) => run("web-research", research => research(root).search(revision, ...args), { revision }),
    fetch: (revision, ...args) => run("web-research", research => research(root).fetch(revision, ...args), { revision }),
  });

  async function resolveAttachments(references: readonly ModelFileIdentity[], root?: string, revision = settings.revision()) {
    if (!references.length) return [];
    const account = filesAccount();
    if (!account.available) throw new UnavailableModelFile("The active Provider account is unavailable.", references[0]);
    if (!account.capabilities.includes("attachments")) {
      throw new UnavailableModelFile("The selected Model does not support attachments.", references[0]);
    }
    if (revision !== account.revision) throw new UnavailableModelFile("The Provider account changed. Select the files again.", references[0]);
    return run("attachments", adapter => adapter.resolve(references, { root }), { revision });
  }

  return {
    conversationDestination,
    status: settings.status, configure, clearKey, filesAccount, files, history, provider, propose, webResearch, startConversation,
    accountDetails: (root?: string) => run("account", account => account.details(root)),
    media: (...args: Parameters<ProviderAdapters["media"]["run"]>) => run("media", media => media.run(...args), { revision: args[0] }),
    resolveAttachments,
    complete: (...args: Parameters<ProviderAdapters["writing"]["complete"]>) => run("writing", writing => writing.complete(...args)),
  };
}
