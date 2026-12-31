import type { CredentialStorage } from "./services/provider/settings";
import type { DeepSeekTransport } from "../providers/deepseek/protocol/requests";
import type { AnswerFinished } from "./services/provider";
import type { MockProviderModel } from "../providers/mock/provider";

export interface MessageBoxOptions {
  type?: "warning" | "question" | "error" | "info";
  title: string;
  message: string;
  detail?: string;
  buttons: string[];
  defaultId?: number;
  cancelId?: number;
  noLink?: boolean;
  signal?: AbortSignal;
}

export interface OpenDialogOptions {
  title: string;
  properties: string[];
  buttonLabel?: string;
  filters?: { name: string; extensions: string[] }[];
}

export interface WorkspaceOwner {
  isDestroyed(): boolean;
  notify(topic: string, ...values: unknown[]): void;
}

export interface Dialog {
  releaseFiles?(paths: string[]): Promise<void>;
  showOpenDialog(...args: [OpenDialogOptions] | [WorkspaceOwner, OpenDialogOptions]): Promise<{ canceled: boolean; filePaths: string[] }>;
  showMessageBox(...args: [MessageBoxOptions] | [{ isDestroyed?(): boolean }, MessageBoxOptions]): Promise<{ response: number }>;
}

export interface Clipboard {
  read(): Promise<{ types: readonly string[]; getType(type: string): Promise<Blob> }[]>;
}

export type RequestHandler = (caller: object, ...args: unknown[]) => Promise<unknown>;
export interface Registry { handle(name: string, handler: RequestHandler): void }

export interface WorkspacePorts {
  dialog: Dialog;
  owner: WorkspaceOwner;
  clipboard: Clipboard;
  credentials: CredentialStorage;
  transport: DeepSeekTransport;
  localModel?: MockProviderModel;
  workspaceLocation?(root: string): import("../../../cloud/src/index").WorkspaceLocation;
  initializeForest?<T>(root: string, action: () => Promise<T>): Promise<T>;
  answerFinished?: AnswerFinished;
  registry: Registry;
  trusted(caller: object): boolean;
  save(): Promise<boolean>;
  beforeSwitch(): Promise<boolean>;
}
