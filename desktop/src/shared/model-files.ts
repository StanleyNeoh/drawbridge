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

export type ModelFileReference = Pick<ModelFile, "id" | "filename"> & { content?: "image" | "document" };

export interface ModelFilesAccount {
  hasKey: boolean;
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

export interface ModelFilesApi {
  getModelFilesAccount(): Promise<ModelFilesAccount>;
  onModelFilesAccountChanged(listener: () => void): () => void;
  listModelFiles(revision: number, query?: ModelFilesQuery, sessionId?: string): Promise<ModelFilesPage>;
  listConversationModelFiles(sessionId: string, revision: number, query?: ModelFilesQuery): Promise<ModelFilesPage>;
  readModelFile(revision: number, id: string, sessionId?: string): Promise<ModelFile>;
  uploadModelFile(revision: number, options: ModelFileUpload, sessionId?: string): Promise<ModelFile | null>;
  deleteModelFile(revision: number, id: string, sessionId?: string): Promise<void>;
}
