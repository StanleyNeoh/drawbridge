import type { ForestSession, ForestWorkbenchApi } from "./host-contracts";
import type { ModelFilesApi } from "./model-files";
import type { WebResearchApi } from "./web-research";
import type { ProviderAccountDetails } from "./model-account";
import type { ModelCall, ModelCallSummary } from "./model-calls";
import type { ModelProviderId, ModelStatus } from "./model-catalog";

type Scoped<Method> = Method extends (...args: infer A) => infer R ? (session: string, ...args: A) => R : never;

export type DesktopBridge = {
  openDevTools(): Promise<void>;
  binaryCapture(sessionId?: string, enabled?: boolean): Promise<boolean>;
  listModelCalls(sessionId?: string): Promise<ModelCallSummary[]>;
  readModelCall(id: string, sessionId: string | undefined, scope: ModelCallSummary["scope"]): Promise<ModelCall | undefined>;
  clearModelCalls(scope: NonNullable<ModelCallSummary["scope"]>, sessionId?: string, includeAttempts?: boolean): Promise<void>;
  onModelCallsChanged(listener: () => void): () => void;
  getModel(): Promise<ModelStatus>;
  getProviderAccountDetails(sessionId?: string): Promise<ProviderAccountDetails>;
  complete: Scoped<ForestWorkbenchApi["complete"]>;
  setModel(model: string, key: string): Promise<ModelStatus>;
  clearModelKey(provider: ModelProviderId): Promise<ModelStatus>;
  openExample(sample?: "reading-research"): Promise<ForestSession | null>;
  chooseForest(): Promise<ForestSession | null>;
  restoreForest(): Promise<ForestSession | null>;
  recentForest(): Promise<string | null>;
  refreshForest: Scoped<ForestWorkbenchApi["refresh"]>;
  readConversationProgress: Scoped<ForestWorkbenchApi["readConversationProgress"]>;
  readResource: Scoped<ForestWorkbenchApi["readResource"]>;
  openForestDirectory: Scoped<ForestWorkbenchApi["openForestDirectory"]>;
  resolveNodePath: Scoped<ForestWorkbenchApi["resolveNodePath"]>;
  resolveMarkdownRedirect: Scoped<ForestWorkbenchApi["resolveMarkdownRedirect"]>;
  previewMarkdownAnchor: Scoped<ForestWorkbenchApi["previewMarkdownAnchor"]>;
  readForestImage: Scoped<NonNullable<ForestWorkbenchApi["readImage"]>>;
  attemptActive(session: string, attempt: string): Promise<boolean>;
  readChat: Scoped<ForestWorkbenchApi["readChat"]>;
  search: Scoped<ForestWorkbenchApi["search"]>;
  moveEntry: Scoped<ForestWorkbenchApi["moveEntry"]>;
  renameFile: Scoped<ForestWorkbenchApi["renameFile"]>;
  planEntryDeletion: Scoped<ForestWorkbenchApi["planEntryDeletion"]>;
  deleteEntry: Scoped<ForestWorkbenchApi["deleteEntry"]>;
  planSelectedDeletion: Scoped<ForestWorkbenchApi["planSelectedDeletion"]>;
  deleteSelected: Scoped<ForestWorkbenchApi["deleteSelected"]>;
  moveChat: Scoped<ForestWorkbenchApi["moveChat"]>;
  previewParentChange: Scoped<ForestWorkbenchApi["previewParentChange"]>;
  confirmParentChange: Scoped<ForestWorkbenchApi["confirmParentChange"]>;
  createEntry: Scoped<ForestWorkbenchApi["createEntry"]>;
  pasteFiles: Scoped<ForestWorkbenchApi["pasteFiles"]>;
  dropFiles: Scoped<ForestWorkbenchApi["dropFiles"]>;
  sendQuestion: Scoped<ForestWorkbenchApi["sendQuestion"]>;
  researchSettings: Scoped<ForestWorkbenchApi["researchSettings"]>;
  pdfPageCount(session: string, resource: string): Promise<number>;
  setPdfSourceContext: Scoped<ForestWorkbenchApi["setPdfSourceContext"]>;
  setConversationSourceContext: Scoped<ForestWorkbenchApi["setConversationSourceContext"]>;
  openWebEvidence: Scoped<ForestWorkbenchApi["openWebEvidence"]>;
  retry: Scoped<NonNullable<ForestWorkbenchApi["retry"]>>;
  updateChat: Scoped<NonNullable<ForestWorkbenchApi["updateChat"]>>;
  updateNote: Scoped<NonNullable<ForestWorkbenchApi["updateNote"]>>;
  planDeletion: Scoped<NonNullable<ForestWorkbenchApi["planDeletion"]>>;
  confirmDeletion: Scoped<NonNullable<ForestWorkbenchApi["confirmDeletion"]>>;
  createMarkdownBranch: Scoped<NonNullable<ForestWorkbenchApi["createMarkdownBranch"]>>;
  saveRegion: Scoped<NonNullable<ForestWorkbenchApi["saveRegion"]>>;
  runProviderMedia: Scoped<NonNullable<ForestWorkbenchApi["runMedia"]>>;
  cancelProviderMedia: Scoped<NonNullable<ForestWorkbenchApi["cancelMedia"]>>;
  saveMediaMarkdown: Scoped<NonNullable<ForestWorkbenchApi["saveMediaMarkdown"]>>;
  writeMarkdown: Scoped<ForestWorkbenchApi["writeMarkdown"]>;
  reviewMarkdownEdit: Scoped<ForestWorkbenchApi["reviewMarkdownEdit"]>;
  recoverMarkdown: Scoped<ForestWorkbenchApi["recoverMarkdown"]>;
  onFlush(handler: (retry: boolean) => Promise<{ saved: boolean; dirtyForms: number; dirtyQuestions: number }>): void;
  proposeMarkdown: Scoped<ForestWorkbenchApi["proposeMarkdown"]>;
  cancelProposal: Scoped<ForestWorkbenchApi["cancelProposal"]>;
  prepareLibrary: Scoped<NonNullable<ForestWorkbenchApi["prepareLibrary"]>>;
  organizeTree: Scoped<NonNullable<ForestWorkbenchApi["organizeTree"]>>;
  cheatsheetLinks: Scoped<NonNullable<ForestWorkbenchApi["cheatsheetLinks"]>>;
  cancel: Scoped<ForestWorkbenchApi["cancel"]>;
  loadForestLayout: Scoped<ForestWorkbenchApi["loadLayout"]>;
  saveForestLayout: Scoped<ForestWorkbenchApi["saveLayout"]>;
} & ModelFilesApi & WebResearchApi;

type PanelBounds = { x: number; y: number; width: number; height: number };
export interface DesktopPanels {
  focusedWindow(): string | null;
  onWindowFocus(listener: () => void): void;
  bounds(name: string): PanelBounds | null;
  initialBounds(opener: string, size: { width: number; height: number }): PanelBounds;
  changeBounds(name: string, bounds: PanelBounds): void;
  focus(name: string): void;
  confirmDiscard(name: string, count: number, questions?: number): Promise<boolean>;
  dock(name: string): void;
  finishClose(name: string, accepted: boolean): void;
  onCloseRequest(listener: (name: string) => void): void;
}

declare global {
  interface Window {
    drawbridge: DesktopBridge;
    drawbridgePanels: DesktopPanels;
  }
}
