import type { MarkdownProviderAnswer, MarkdownProviderRequest, ModelProvider, ProviderReply } from "./provider-contracts";
import type { ModelFile, ModelFileIdentity, ModelFileReference, ModelFilesPage } from "./model-files";
import type { MediaRequest, MediaResult } from "./model-media";
import type { WebResearchHit } from "./web-research";
import type { AttemptTrafficContext, TrafficContext } from "./model-calls";
import type { ModelProviderId } from "./model-catalog";
import type { ProviderAccountDetails } from "./model-account";
import type { WritingContext } from "./markdown-suggestions";

export type ProviderMediaSource = { path: string } | { bytes: Uint8Array; name: string };

export interface AttachmentRequest extends TrafficContext {
  signal?: AbortSignal;
  inlineImages?: readonly { bytes: Uint8Array }[];
}

export interface ProviderAdapters {
  readonly conversation: ModelProvider;
  readonly writing: {
    propose(request: MarkdownProviderRequest, signal: AbortSignal, traffic?: TrafficContext): Promise<ProviderReply<MarkdownProviderAnswer>>;
    complete(context: WritingContext, traffic?: TrafficContext, signal?: AbortSignal): Promise<string>;
  };
  readonly files: {
    list(revision: unknown, query?: unknown, root?: string): Promise<ModelFilesPage>;
    read(revision: unknown, id: unknown, root?: string): Promise<ModelFile>;
    upload(revision: unknown, options: unknown, chooseFile: () => Promise<string | undefined>, root?: string): Promise<ModelFile | null>;
    remove(revision: unknown, id: unknown, root?: string): Promise<void>;
  };
  readonly attachments: {
    listForAttachment(revision: unknown, query: unknown, root: string): Promise<ModelFilesPage>;
    resolve(files: readonly ModelFileIdentity[], request?: AttachmentRequest): Promise<ModelFileReference[]>;
  };
  readonly account: { details(root?: string): Promise<ProviderAccountDetails> };
  readonly media: { run(revision: unknown, request: MediaRequest, signal: AbortSignal, source?: ProviderMediaSource, root?: string,
    attempt?: AttemptTrafficContext): Promise<MediaResult> };
  readonly "web-research": (root?: string) => {
    search(revision: unknown, value: unknown, signal: AbortSignal): Promise<WebResearchHit[]>;
    fetch(revision: unknown, value: unknown, signal: AbortSignal): Promise<{ title: string; markdown: string }>;
  };
}

export type ProviderCapability = keyof ProviderAdapters;

export interface Provider {
  readonly id: ModelProviderId;
  readonly capabilities: Partial<ProviderAdapters>;
  /** Teardown also releases resources acquired by a setup that throws. Failed teardown may be retried. */
  setup?(): void;
  teardown?(): void | Promise<void>;
}

export class UnsupportedProviderCapability extends Error {
  constructor(readonly capability: ProviderCapability) {
    super(`Provider does not support ${capability}.`);
    this.name = "UnsupportedProviderCapability";
  }
}

export class UnavailableModelFile extends Error {
  constructor(message: string, file?: Pick<ModelFileIdentity, "id" | "filename">) {
    super(file ? (file.filename || file.id) + " · " + message : message);
    this.name = "UnavailableModelFile";
  }
}
