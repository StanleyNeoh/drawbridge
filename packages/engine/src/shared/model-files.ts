import type { QuestionReceipt } from "./forest-contracts";
import type { ModelProviderId } from "./model-catalog";
import type { ProviderCapability } from "./provider";

export const modelFilePurposes = ["user_data", "text_recognition", "rich_layout_recognition"] as const;
export type ModelFilePurpose = typeof modelFilePurposes[number];

export interface ModelFile {
  id: string;
  filename: string;
  purpose?: ModelFilePurpose;
  bytes: number;
  createdAt: number;
  expiresAt?: number;
  expiryUnknown?: boolean;
  mediaType?: string;
}

export type ModelFileReference = Pick<ModelFile, "id" | "filename"> & { provider: ModelProviderId; content?: "image" | "document" };

export type ModelFileIdentity = Pick<ModelFileReference, "id" | "provider"> & { filename?: string };

export interface ModelFileReferences {
  modelFiles?: readonly ModelFileReference[];
  modelFile?: ModelFileReference;
}

export function messageModelFiles({ modelFiles, modelFile }: ModelFileReferences): readonly ModelFileReference[] {
  return modelFiles ?? (modelFile ? [modelFile] : []);
}

export type ModelFileSelection = Pick<ModelFileReference, "id" | "provider"> & { revision: number };

export type ConversationRetryResult =
  | ({ kind: "started" } & QuestionReceipt)
  | { kind: "attachment-unavailable"; message: string };

export interface ModelFilesAccount {
  available: boolean;
  provider: ModelProviderId;
  capabilities: ProviderCapability[];
  revision: number;
}

export interface ModelFilesQuery {
  after?: string;
  limit?: number;
  order?: "asc" | "desc";
  purpose?: ModelFilePurpose;
}

export interface ModelFilesPage {
  files: ModelFile[];
  nextCursor?: string;
}

export interface ModelFileUpload {
  purpose: ModelFilePurpose;
  expiresAfterSeconds?: number;
}

export type UploadedModelFile = ModelFile & ModelFileSelection;

export type ModelFileUploadOutcome =
  | { kind: "uploaded"; file: UploadedModelFile }
  | { kind: "failed"; retryId: string; filename: string; message: string };

export type ModelFileUploadResult =
  | { kind: "canceled" }
  | { kind: "complete"; outcomes: ModelFileUploadOutcome[] };

export interface ModelFilesApi {
  getModelFilesAccount(): Promise<ModelFilesAccount>;
  onModelFilesAccountChanged(listener: () => void): () => void;
  onConversationFilesAccountChanged(listener: () => void): () => void;
  onModelFilesChanged(listener: (revision: number) => void): () => void;
  listModelFiles(revision: number, query?: ModelFilesQuery, sessionId?: string): Promise<ModelFilesPage>;
  listConversationModelFiles(sessionId: string, revision: number, query?: ModelFilesQuery): Promise<ModelFilesPage>;
  readModelFile(revision: number, id: string, sessionId?: string): Promise<ModelFile>;
  uploadModelFiles(revision: number, options: ModelFileUpload, batchId: string, owner: string, sessionId?: string): Promise<ModelFileUploadResult>;
  retryModelFileUpload(revision: number, batchId: string, retryId: string, sessionId?: string): Promise<ModelFileUploadOutcome>;
  releaseModelFileUpload(batchId: string): Promise<void>;
  deleteModelFile(revision: number, id: string, sessionId?: string): Promise<void>;
}
