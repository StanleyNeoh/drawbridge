import "./configure-zod";
import { mountForestWorkbench } from "./workbench/real";
import { mountSettings } from "./settings";
import { closeDocumentation, openDocumentation } from "./settings/documentation";
import { mountWorkbenchPanels } from "./workbench/workbench-panel";
import { setButtonIcon } from "./workbench/elements";
import { mountViews } from "./views";
import type { RootSourceContext } from "../shared/nodes";
import type { ToolName } from "../shared/tools";
import "./shell.css";

type Session = Parameters<typeof mountForestWorkbench>[1];
type ForestApi = Parameters<typeof mountForestWorkbench>[2];
type Scoped<Method> = Method extends (...args: infer A) => infer R ? (session: string, ...args: A) => R : never;

declare global {
  interface Window {
    drawbridge: {
      getModel(): Promise<{ model: string; hasKey: boolean }>;
      complete: Scoped<ForestApi["complete"]>;
      setModel(model: string, key: string): Promise<{ model: string; hasKey: boolean }>;
      openExample(): Promise<Session | null>;
      chooseForest(): Promise<Session | null>;
      restoreForest(): Promise<Session | null>;
      recentForest(): Promise<string | null>;
      refreshForest: Scoped<ForestApi["refresh"]>;
      readResource: Scoped<ForestApi["readResource"]>;
      readChat: Scoped<ForestApi["readChat"]>;
      search: Scoped<ForestApi["search"]>;
      moveEntry: Scoped<ForestApi["moveEntry"]>;
      renameFile: Scoped<ForestApi["renameFile"]>;
      planEntryDeletion: Scoped<ForestApi["planEntryDeletion"]>;
      deleteEntry: Scoped<ForestApi["deleteEntry"]>;
      moveChat: Scoped<ForestApi["moveChat"]>;
      createEntry: Scoped<ForestApi["createEntry"]>;
      ask: Scoped<ForestApi["ask"]>;
      askTarget: Scoped<NonNullable<ForestApi["askTarget"]>>;
      researchSettings: Scoped<ForestApi["researchSettings"]>;
      pdfPageCount(session: string, resource: string): Promise<number>;
      setPdfSourceContext(session: string, resource: string, range: Extract<RootSourceContext, { kind: "pdf" }> | null): Promise<void>;
      openWebEvidence: Scoped<ForestApi["openWebEvidence"]>;
      retry: Scoped<NonNullable<ForestApi["retry"]>>;
      updateChat: Scoped<NonNullable<ForestApi["updateChat"]>>;
      updateNote: Scoped<NonNullable<ForestApi["updateNote"]>>;
      saveHighlight: Scoped<NonNullable<ForestApi["saveHighlight"]>>;
      planDeletion: Scoped<NonNullable<ForestApi["planDeletion"]>>;
      confirmDeletion: Scoped<NonNullable<ForestApi["confirmDeletion"]>>;
      saveNote: Scoped<NonNullable<ForestApi["saveNote"]>>;
      saveRegion: Scoped<NonNullable<ForestApi["saveRegion"]>>;
      writeMarkdown: Scoped<ForestApi["writeMarkdown"]>;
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
    };
  }
}

const workbenchPanel = document.querySelector<HTMLElement>("#workbench-panel")!;
const homeWorkbench = document.querySelector<HTMLElement>("#home-workbench")!;
homeWorkbench.append(mountWorkbenchPanels(homeWorkbench, document.querySelector<HTMLElement>("#welcome")!).area);
const example = document.querySelector<HTMLButtonElement>("#example")!;
let workbench: ReturnType<typeof mountForestWorkbench> | undefined;
const openForest = document.querySelector<HTMLButtonElement>("#open-forest")!;
const chooseFolder = document.querySelector<HTMLButtonElement>("#choose-folder")!;
const recent = document.querySelector<HTMLElement>("#recent-forest")!;
const resume = document.querySelector<HTMLButtonElement>("#resume-forest")!;
const home = document.querySelector<HTMLButtonElement>("#home")!;
const views = mountViews(document.querySelector<HTMLButtonElement>("#views")!, document.querySelector<HTMLElement>("#views-menu")!);
views.register({
  label: "File Explorer",
  available: () => !!workbench && !workbenchPanel.hidden,
  show: () => workbench?.showExplorer(),
});
const forestStatus = document.querySelector<HTMLElement>("#forest-status")!;
const host = window.drawbridge;
const documentationButton = document.querySelector<HTMLButtonElement>("#documentation")!;
function showDocumentation(name?: ToolName) {
  const owner = workbenchPanel.hidden ? homeWorkbench : workbenchPanel.querySelector<HTMLElement>(".db-workbench") ?? homeWorkbench;
  openDocumentation(owner, name);
}
setButtonIcon(documentationButton, "info");
documentationButton.addEventListener("click", () => showDocumentation());
views.register({ label: "Documentation", show: () => showDocumentation() });
const showForestSettings = mountSettings(host, showDocumentation);
host.onFlush(async () => { await workbench?.flush?.(); });
async function openWorkspace(action: "restore" | "choose" | "example") {
  openForest.disabled = example.disabled = chooseFolder.disabled = resume.disabled = home.disabled = true;
  try {
    await workbench?.flush?.();
    const session = await (action === "restore" ? host.restoreForest() : action === "example" ? host.openExample() : host.chooseForest());
    if (!session) return;
    const id = session.sessionId;
    showForestSettings(session);
    workbench?.dispose();
    workbenchPanel.replaceChildren();
    closeDocumentation(homeWorkbench);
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
      createEntry: (...args) => host.createEntry(id, ...args),
      complete: prefix => host.complete(id, prefix),
      readResource: (...args) => host.readResource(id, ...args),
      readChat: (...args) => host.readChat(id, ...args),
      search: (...args) => host.search(id, ...args),
      ask: (...args) => host.ask(id, ...args),
      askTarget: (...args) => host.askTarget(id, ...args),
      researchSettings: (...args) => host.researchSettings(id, ...args),
      openWebEvidence: (...args) => host.openWebEvidence(id, ...args),
      retry: (...args) => host.retry(id, ...args),
      updateChat: (...args) => host.updateChat(id, ...args),
      updateNote: (...args) => host.updateNote(id, ...args),
      saveHighlight: (...args) => host.saveHighlight(id, ...args),
      planDeletion: (...args) => host.planDeletion(id, ...args),
      confirmDeletion: (...args) => host.confirmDeletion(id, ...args),
      saveNote: (...args) => host.saveNote(id, ...args),
      saveRegion: (...args) => host.saveRegion(id, ...args),
      writeMarkdown: (...args) => host.writeMarkdown(id, ...args),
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
home.addEventListener("click", () => {
  const workspace = workbenchPanel.querySelector<HTMLElement>(".db-workbench");
  if (workspace) closeDocumentation(workspace);
  workbenchPanel.hidden = openForest.hidden = true;
  homeWorkbench.hidden = false;
  views.refresh();
  document.title = "Drawbridge";
  chooseFolder.focus();
});
resume.addEventListener("click", () => {
  if (!workbench) { void openWorkspace("restore"); return; }
  closeDocumentation(homeWorkbench);
  homeWorkbench.hidden = true;
  workbenchPanel.hidden = openForest.hidden = false;
  views.refresh();
  document.title = resume.textContent + " · Drawbridge";
  workbenchPanel.querySelector<HTMLElement>('[aria-current="page"]')?.focus();
  window.dispatchEvent(new Event("resize"));
});
chooseFolder.addEventListener("click", () => void openWorkspace("choose"));
openForest.addEventListener("click", () => void openWorkspace("choose"));
example.addEventListener("click", () => void openWorkspace("example"));
void host.recentForest().then(name => {
  if (name && !workbench) { resume.textContent = name; recent.hidden = false; }
}).catch(() => { forestStatus.textContent = "Could not load the recent forest. Choose a folder to open."; });
