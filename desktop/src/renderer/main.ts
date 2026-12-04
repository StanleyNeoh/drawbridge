import "./configure-zod";
import { mountForestWorkbench } from "./workbench/real";
import { mountSettings } from "./settings";
import { closeDocumentation, openDocumentation } from "./settings/documentation";
import { mountWorkbenchDock } from "./workbench/workbench-panel";
import { element, setButtonIcon } from "./workbench/elements";
import { mountHeaderMenu } from "./views";
import { closeModelCalls, showModelCalls } from "./chat/model-calls";
import { closeProviderStore, showProviderStore } from "./model-files";
import type { ModelFilesApi } from "../shared/model-files";
import type { WebResearchApi } from "../shared/web-research";
import type { DeepSeekAccountDetails } from "../shared/model-account";
import type { ModelCall, ModelCallSummary } from "../shared/model-calls";
import type { ModelProviderId, ModelStatus } from "../shared/model-catalog";
import type { ToolName } from "../shared/tools";
import "./shell.css";

type Session = Parameters<typeof mountForestWorkbench>[1];
type ForestApi = Parameters<typeof mountForestWorkbench>[2];
type Scoped<Method> = Method extends (...args: infer A) => infer R ? (session: string, ...args: A) => R : never;

declare global {
  interface Window {
    drawbridge: {
      openDevTools(): Promise<void>;
      listModelCalls(sessionId?: string): Promise<ModelCallSummary[]>;
      readModelCall(id: string, sessionId: string | undefined, scope: ModelCallSummary["scope"]): Promise<ModelCall | undefined>;
      clearModelCalls(scope: NonNullable<ModelCallSummary["scope"]>, sessionId?: string): Promise<void>;
      onModelCallsChanged(listener: () => void): () => void;
      getModel(): Promise<ModelStatus>;
      getDeepSeekAccountDetails(sessionId?: string): Promise<DeepSeekAccountDetails>;
      complete: Scoped<ForestApi["complete"]>;
      setModel(model: string, key: string): Promise<ModelStatus>;
      clearModelKey(provider: ModelProviderId): Promise<ModelStatus>;
      openExample(): Promise<Session | null>;
      chooseForest(): Promise<Session | null>;
      restoreForest(): Promise<Session | null>;
      recentForest(): Promise<string | null>;
      refreshForest: Scoped<ForestApi["refresh"]>;
      readResource: Scoped<ForestApi["readResource"]>;
      resolveNodePath: Scoped<ForestApi["resolveNodePath"]>;
      resolveMarkdownRedirect: Scoped<ForestApi["resolveMarkdownRedirect"]>;
      previewMarkdownAnchor: Scoped<ForestApi["previewMarkdownAnchor"]>;
      readForestImage: Scoped<NonNullable<ForestApi["readImage"]>>;
      readChat: Scoped<ForestApi["readChat"]>;
      search: Scoped<ForestApi["search"]>;
      moveEntry: Scoped<ForestApi["moveEntry"]>;
      renameFile: Scoped<ForestApi["renameFile"]>;
      planEntryDeletion: Scoped<ForestApi["planEntryDeletion"]>;
      deleteEntry: Scoped<ForestApi["deleteEntry"]>;
      moveChat: Scoped<ForestApi["moveChat"]>;
      previewParentChange: Scoped<ForestApi["previewParentChange"]>;
      confirmParentChange: Scoped<ForestApi["confirmParentChange"]>;
      createEntry: Scoped<ForestApi["createEntry"]>;
      ask: Scoped<ForestApi["ask"]>;
      askTarget: Scoped<NonNullable<ForestApi["askTarget"]>>;
      researchSettings: Scoped<ForestApi["researchSettings"]>;
      pdfPageCount(session: string, resource: string): Promise<number>;
      setPdfSourceContext: Scoped<ForestApi["setPdfSourceContext"]>;
      setConversationSourceContext: Scoped<ForestApi["setConversationSourceContext"]>;
      openWebEvidence: Scoped<ForestApi["openWebEvidence"]>;
      retry: Scoped<NonNullable<ForestApi["retry"]>>;
      updateChat: Scoped<NonNullable<ForestApi["updateChat"]>>;
      updateNote: Scoped<NonNullable<ForestApi["updateNote"]>>;
      planDeletion: Scoped<NonNullable<ForestApi["planDeletion"]>>;
      confirmDeletion: Scoped<NonNullable<ForestApi["confirmDeletion"]>>;
      saveNote: Scoped<NonNullable<ForestApi["saveNote"]>>;
      saveNodeNote: Scoped<NonNullable<ForestApi["saveNodeNote"]>>;
      saveRegion: Scoped<NonNullable<ForestApi["saveRegion"]>>;
      runDeepSeekMedia: Scoped<NonNullable<ForestApi["runMedia"]>>;
      cancelDeepSeekMedia: Scoped<NonNullable<ForestApi["cancelMedia"]>>;
      saveMediaMarkdown: Scoped<NonNullable<ForestApi["saveMediaMarkdown"]>>;
      writeMarkdown: Scoped<ForestApi["writeMarkdown"]>;
      reviewMarkdownEdit: Scoped<ForestApi["reviewMarkdownEdit"]>;
      recoverMarkdown: Scoped<ForestApi["recoverMarkdown"]>;
      onFlush(handler: () => Promise<void>): void;
      proposeMarkdown: Scoped<ForestApi["proposeMarkdown"]>;
      cancelProposal: Scoped<ForestApi["cancelProposal"]>;
      prepareLibrary: Scoped<NonNullable<ForestApi["prepareLibrary"]>>;
      organizeTree: Scoped<NonNullable<ForestApi["organizeTree"]>>;
      cheatsheetLinks: Scoped<NonNullable<ForestApi["cheatsheetLinks"]>>;
      cancel: Scoped<ForestApi["cancel"]>;
      loadForestLayout: Scoped<ForestApi["loadLayout"]>;
      saveForestLayout: Scoped<ForestApi["saveLayout"]>;
    } & ModelFilesApi & WebResearchApi;
  }
}

const workbenchPanel = document.querySelector<HTMLElement>("#workbench-panel")!;
const homeWorkbench = document.querySelector<HTMLElement>("#home-workbench")!;
let homeDock: ReturnType<typeof mountWorkbenchDock> | undefined;
const welcome = document.querySelector<HTMLElement>("#welcome")!;
const homeDockBody = element("div", "wb-body");
const homeRail = element("nav", "wb-collapsed-windows");
homeRail.setAttribute("aria-label", "Collapsed windows");
const homeViewport = element("div", "wb-dock");
homeRail.hidden = true;
homeDockBody.hidden = true;
homeDockBody.append(homeRail, homeViewport);
homeWorkbench.append(homeDockBody);
const example = document.querySelector<HTMLButtonElement>("#example")!;
let workbench: ReturnType<typeof mountForestWorkbench> | undefined;
let forestSession: string | undefined;
let workspaceOpening: Promise<void> | undefined;
const openForest = document.querySelector<HTMLButtonElement>("#open-forest")!;
const chooseFolder = document.querySelector<HTMLButtonElement>("#choose-folder")!;
const recent = document.querySelector<HTMLElement>("#recent-forest")!;
const resume = document.querySelector<HTMLButtonElement>("#resume-forest")!;
const home = document.querySelector<HTMLButtonElement>("#home")!;
const views = mountHeaderMenu(document.querySelector<HTMLButtonElement>("#views")!, document.querySelector<HTMLElement>("#views-menu")!);
views.register({
  label: "File Explorer",
  available: () => !!workbench && !workbenchPanel.hidden,
  show: () => workbench?.showExplorer(),
});
const forestStatus = document.querySelector<HTMLElement>("#forest-status")!;
const host = window.drawbridge;
const debug = mountHeaderMenu(document.querySelector<HTMLButtonElement>("#debug")!, document.querySelector<HTMLElement>("#debug-menu")!);
debug.register({ label: "Inspect element", show: () => {
  void host.openDevTools().catch(() => { forestStatus.textContent = "Could not open Developer Tools."; });
} });
debug.register({ label: "Provider traffic", show: () => showWorkbenchTool((owner, inForest) =>
  showModelCalls(owner, undefined, "right", inForest ? forestSession : undefined)) });
const documentationButton = document.querySelector<HTMLButtonElement>("#documentation")!;
function activeDockOwner() {
  const owner = workbenchPanel.hidden ? homeWorkbench : workbenchPanel.querySelector<HTMLElement>(".db-workbench") ?? homeWorkbench;
  if (owner === homeWorkbench && !homeDock) {
    homeDock = mountWorkbenchDock(homeWorkbench, homeViewport, homeRail);
    homeDock.dock.onDidLayoutChange(() => {
      const hasDockedPanel = !!homeDock?.dock.groups.some(group => group.api.location.type === "grid" && group.panels.length);
      welcome.hidden = hasDockedPanel;
      homeDockBody.hidden = !hasDockedPanel;
    });
  }
  return owner;
}
function showDocumentation(name?: ToolName) {
  openDocumentation(activeDockOwner(), name);
}
function closeHomeWindows() {
  homeDock?.dispose();
  homeDock = undefined;
  homeDockBody.hidden = true;
  welcome.hidden = false;
}
setButtonIcon(documentationButton, "info");
documentationButton.addEventListener("click", () => showDocumentation());
views.register({ label: "Documentation", show: () => showDocumentation() });
views.register({ label: "Provider Store", show: () => showWorkbenchTool((owner, inForest) =>
  showProviderStore(owner, inForest ? forestSession : undefined)) });
const forestIsVisible = () => !!workbench && !workbenchPanel.hidden;
for (const [label, page] of [["Provider tools", undefined], ["Document and speech tools", "ocr"],
  ["Web research", "web"]] as const) {
  views.register({ label, available: forestIsVisible,
    show: () => showWorkbenchTool((_owner, inForest) => { if (inForest) workbench?.showProviderTools(page); }),
  });
}
const settings = mountSettings(host, showDocumentation);
async function showWorkbenchTool(show: (owner: HTMLElement, inForest: boolean) => void) {
  if (workspaceOpening) await workspaceOpening;
  const forest = workbenchPanel.hidden ? undefined : workbench;
  if (forest) {
    await forest.initialized;
    if (forest !== workbench || workbenchPanel.hidden) return;
  }
  show(activeDockOwner(), !!forest);
}
const showSettings = () => showWorkbenchTool(settings.show);
const settingsButton = document.querySelector<HTMLButtonElement>("#settings")!;
setButtonIcon(settingsButton, "settings");
settingsButton.addEventListener("click", showSettings);
views.register({ label: "Settings", show: showSettings });
views.register({ label: "Provider traffic", show: () => showWorkbenchTool((owner, inForest) =>
  showModelCalls(owner, undefined, "right", inForest ? forestSession : undefined)) });
setButtonIcon(home, "home");
setButtonIcon(openForest, "folder-open");
host.onFlush(async () => { await workbench?.flush?.(); });
async function openWorkspace(action: "restore" | "choose" | "example") {
  openForest.disabled = example.disabled = chooseFolder.disabled = resume.disabled = home.disabled = true;
  try {
    await workbench?.flush?.();
    const session = await (action === "restore" ? host.restoreForest() : action === "example" ? host.openExample() : host.chooseForest());
    if (!session) return;
    const id = session.sessionId;
    forestSession = id;
    workbench?.dispose();
    workbenchPanel.replaceChildren();
    closeHomeWindows();
    settings.setSession(session);
    homeWorkbench.hidden = true;
    openForest.hidden = false;
    resume.textContent = session.name;
    recent.hidden = false;
    workbenchPanel.hidden = false;
    workbench = mountForestWorkbench(workbenchPanel, session, {
      refresh: () => host.refreshForest(id),
      moveEntry: (...args) => host.moveEntry(id, ...args),
      renameFile: (...args) => host.renameFile(id, ...args),
      planEntryDeletion: (...args) => host.planEntryDeletion(id, ...args),
      deleteEntry: (...args) => host.deleteEntry(id, ...args),
      moveChat: (...args) => host.moveChat(id, ...args),
      previewParentChange: (...args) => host.previewParentChange(id, ...args),
      confirmParentChange: (...args) => host.confirmParentChange(id, ...args),
      createEntry: (...args) => host.createEntry(id, ...args),
      complete: (...args) => host.complete(id, ...args),
      readResource: (...args) => host.readResource(id, ...args),
      resolveNodePath: path => host.resolveNodePath(id, path),
      resolveMarkdownRedirect: path => host.resolveMarkdownRedirect(id, path),
      previewMarkdownAnchor: anchor => host.previewMarkdownAnchor(id, anchor),
      setPdfSourceContext: (...args) => host.setPdfSourceContext(id, ...args),
      setConversationSourceContext: (...args) => host.setConversationSourceContext(id, ...args),
      readImage: imageId => host.readForestImage(id, imageId),
      readChat: (...args) => host.readChat(id, ...args),
      search: (...args) => host.search(id, ...args),
      ask: (...args) => host.ask(id, ...args),
      askTarget: (...args) => host.askTarget(id, ...args),
      researchSettings: (...args) => host.researchSettings(id, ...args),
      openWebEvidence: (...args) => host.openWebEvidence(id, ...args),
      retry: (...args) => host.retry(id, ...args),
      updateChat: (...args) => host.updateChat(id, ...args),
      updateNote: (...args) => host.updateNote(id, ...args),
      planDeletion: (...args) => host.planDeletion(id, ...args),
      confirmDeletion: (...args) => host.confirmDeletion(id, ...args),
      saveNote: (...args) => host.saveNote(id, ...args),
      saveNodeNote: (...args) => host.saveNodeNote(id, ...args),
      saveRegion: (...args) => host.saveRegion(id, ...args),
      runMedia: (...args) => host.runDeepSeekMedia(id, ...args),
      cancelMedia: (...args) => host.cancelDeepSeekMedia(id, ...args),
      saveMediaMarkdown: (...args) => host.saveMediaMarkdown(id, ...args),
      writeMarkdown: (...args) => host.writeMarkdown(id, ...args),
      reviewMarkdownEdit: (...args) => host.reviewMarkdownEdit(id, ...args),
      recoverMarkdown: (...args) => host.recoverMarkdown(id, ...args),
      proposeMarkdown: (...args) => host.proposeMarkdown(id, ...args),
      cancelProposal: requestId => host.cancelProposal(id, requestId),
      prepareLibrary: () => host.prepareLibrary(id),
      organizeTree: (...args) => host.organizeTree(id, ...args),
      cheatsheetLinks: () => host.cheatsheetLinks(id),
      cancel: (...args) => host.cancel(id, ...args),
      loadLayout: () => host.loadForestLayout(id),
      saveLayout: (...args) => host.saveForestLayout(id, ...args),
    });
    views.refresh();
    document.title = session.name + " · Drawbridge";
    forestStatus.textContent = "";
  } catch (error) {
    forestStatus.textContent = "Could not open forest. " + (error instanceof Error ? error.message : String(error));
  } finally { openForest.disabled = example.disabled = chooseFolder.disabled = resume.disabled = home.disabled = false; }
}
function startWorkspace(action: Parameters<typeof openWorkspace>[0]) {
  const opening = openWorkspace(action);
  workspaceOpening = opening;
  void opening.finally(() => { if (workspaceOpening === opening) workspaceOpening = undefined; });
}
home.addEventListener("click", () => {
  const workspace = workbenchPanel.querySelector<HTMLElement>(".db-workbench");
  if (workspace) {
    closeDocumentation(workspace);
    closeModelCalls(workspace);
    closeProviderStore(workspace);
    workbench?.closeProviderTools();
  }
  settings.close();
  workbenchPanel.hidden = openForest.hidden = true;
  homeWorkbench.hidden = false;
  views.refresh();
  document.title = "Drawbridge";
  chooseFolder.focus();
});
resume.addEventListener("click", () => {
  if (!workbench) { startWorkspace("restore"); return; }
  closeHomeWindows();
  homeWorkbench.hidden = true;
  workbenchPanel.hidden = openForest.hidden = false;
  views.refresh();
  document.title = resume.textContent + " · Drawbridge";
  workbenchPanel.querySelector<HTMLElement>('[aria-current="page"]')?.focus();
  window.dispatchEvent(new Event("resize"));
});
chooseFolder.addEventListener("click", () => startWorkspace("choose"));
openForest.addEventListener("click", () => startWorkspace("choose"));
example.addEventListener("click", () => startWorkspace("example"));
void host.recentForest().then(name => {
  if (name && !workbench) { resume.textContent = name; recent.hidden = false; }
}).catch(() => { forestStatus.textContent = "Could not load the recent forest. Choose a folder to open."; });
