import "./configure-zod";
import { mountForestWorkbench } from "./workbench/forest-workbench";
import { mountSettings } from "./settings";
import { closeDocumentation, openDocumentation } from "./settings/documentation";
import { inlineTools, mountWorkbenchDock } from "./workbench/workbench-panel";
import { element, setButtonIcon } from "./workbench/elements";
import { mountHeaderMenu } from "./views";
import { providerToolPanels, providerTraffic } from "./workbench/provider-panels";
import { forestHost } from "./forest-host";
import type { ToolName } from "../shared/tool-contracts";
import { initializeAppearance } from "./components/fluent/theme";
import { initializeToasts, notify } from "./components/fluent/toasts";
import "./shell.css";
import { mountGuidedTutorial } from "./tutorial";
import markup from "./index.html?raw";

// Render Home in the same task that binds its controls. The renderer chunk
// can arrive well after storage is ready on a slow or uncached connection.
const content = new DOMParser().parseFromString(markup, "text/html");
window.drawbridgeStartup!.root.replaceChildren(...content.body.children);
initializeAppearance();
initializeToasts(window.drawbridgePanels);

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
const readingGuide = document.querySelector<HTMLButtonElement>("#reading-guide")!;
interface MountedForest {
  id: string;
  name: string;
  workbench: ReturnType<typeof mountForestWorkbench>;
}
let mountedForest: MountedForest | undefined;
let workspaceOpening: Promise<boolean> | undefined;
const openForest = document.querySelector<HTMLButtonElement>("#open-forest")!;
const chooseFolder = document.querySelector<HTMLButtonElement>("#choose-folder")!;
const recent = document.querySelector<HTMLElement>("#recent-forest")!;
const resume = document.querySelector<HTMLButtonElement>("#resume-forest")!;
const home = document.querySelector<HTMLButtonElement>("#home")!;
const views = mountHeaderMenu(document.querySelector<HTMLButtonElement>("#views")!, document.querySelector<HTMLElement>("#views-menu")!);
views.register({
  label: "File Explorer",
  available: () => !!mountedForest && !workbenchPanel.hidden,
  show: () => mountedForest?.workbench.showExplorer(),
});
const host = window.drawbridge;
const debug = mountHeaderMenu(document.querySelector<HTMLButtonElement>("#debug")!, document.querySelector<HTMLElement>("#debug-menu")!);
debug.register({ label: "Inspect element", show: () => {
  void host.openDevTools().catch(() => notify("Could not open Developer Tools.", "error"));
} });
const showTraffic = () => showWorkbenchTool((owner, forest) => providerTraffic.show(owner, undefined, forest?.id));
debug.register({ label: "Provider traffic", show: showTraffic });
debug.register({ label: "Diagnostics", show: () => { window.dispatchEvent(new Event("drawbridge:diagnostics")); } });
const documentationButton = document.querySelector<HTMLButtonElement>("#documentation")!;
function homeDockOwner() {
  if (!homeDock) {
    homeDock = mountWorkbenchDock(homeWorkbench, homeViewport, homeRail);
    homeDock.dock.onDidLayoutChange(() => {
      const hasDockedPanel = !!homeDock?.dock.groups.some(group => group.api.location.type === "grid" && group.panels.length);
      welcome.hidden = hasDockedPanel;
      homeDockBody.hidden = !hasDockedPanel;
    });
  }
  return homeWorkbench;
}
function activeDockOwner() {
  return (!workbenchPanel.hidden && workbenchPanel.querySelector<HTMLElement>(".db-workbench")) || homeDockOwner();
}
function showDocumentation(name?: ToolName) {
  openDocumentation(activeDockOwner(), name);
}
function closeHomeWindows() {
  closeDocumentation(homeWorkbench);
  providerTraffic.close(homeWorkbench);
  providerToolPanels.close(homeWorkbench);
}
setButtonIcon(documentationButton, "info");
documentationButton.addEventListener("click", () => showDocumentation());
views.register({ label: "Documentation", show: () => showDocumentation() });
views.register({ label: "Provider", show: () => showWorkbenchTool((owner, forest) =>
  forest ? forest.workbench.showProviderTools() : providerToolPanels.show(owner)) });
const settings = mountSettings(host, showDocumentation, activeDockOwner);
function visibleForest() { return workbenchPanel.hidden ? undefined : mountedForest; }
async function showWorkbenchTool(show: (owner: HTMLElement, forest?: MountedForest) => void | Promise<void>) {
  const opening = workspaceOpening;
  let forest = visibleForest();
  try {
    if (opening) {
      await opening;
      if (workspaceOpening && workspaceOpening !== opening) return;
      forest = visibleForest();
    }
    if (forest) await forest.workbench.initialized;
    if (forest !== visibleForest()) return;
    await show(activeDockOwner(), forest);
  } catch { if (forest === visibleForest()) notify("Could not open the workbench panel.", "error"); }
}
const showSettings = () => showWorkbenchTool(owner => settings.show(inlineTools() ? owner : homeDockOwner()));
const settingsButton = document.querySelector<HTMLButtonElement>("#settings")!;
setButtonIcon(settingsButton, "settings");
settingsButton.addEventListener("click", showSettings);
views.register({ label: "Settings", show: showSettings });
views.register({ label: "Provider traffic", show: showTraffic });
setButtonIcon(openForest, "folder-open");
setButtonIcon(document.querySelector<HTMLButtonElement>("#terminal")!, "terminal");
setButtonIcon(document.querySelector<HTMLButtonElement>("#export-forest")!, "download");
setButtonIcon(document.querySelector<HTMLButtonElement>("#cloud")!, "cloud");
window.addEventListener("beforeunload", event => {
  const workbench = mountedForest?.workbench;
  if (workbench?.unsaved() || workbench?.dirtyForms() || workbench?.dirtyQuestions() || homeDock?.dirtyForms()) {
    event.preventDefault();
    event.returnValue = true;
  }
});
document.addEventListener("visibilitychange", () => {
  if (document.hidden) void mountedForest?.workbench.flush().catch(() => notify("Save pending. Check your document.", "error"));
});
host.onFlush(async retry => {
  let saved = true;
  try { await mountedForest?.workbench.flush(retry); }
  catch { saved = false; }
  return { saved, dirtyQuestions: mountedForest?.workbench.dirtyQuestions() ?? 0, dirtyForms: (mountedForest?.workbench.dirtyForms() ?? 0) + (homeDock?.dirtyForms() ?? 0) };
});
type RestoredForest = NonNullable<Awaited<ReturnType<typeof host.restoreForest>>>;

function setWorkbenchTitle(forestName = "") {
  const name = forestName.trim();
  document.title = name && name.toLowerCase() !== "drawbridge" ? name + " · Drawbridge" : "Drawbridge";
}

async function openWorkspace(action: "restore" | "choose" | "example" | "guide", restored?: RestoredForest) {
  readingGuide.disabled = openForest.disabled = example.disabled = chooseFolder.disabled = resume.disabled = home.disabled = true;
  try {
    const session = restored ?? await (action === "restore" ? host.restoreForest() : action === "choose" ? host.chooseForest()
      : host.openExample(action === "guide" ? "reading-research" : "forest-ecology"));
    if (!session) return false;
    if (mountedForest) settings.moveTo(homeDockOwner());
    mountedForest?.workbench.dispose();
    mountedForest = undefined;
    workbenchPanel.replaceChildren();
    closeHomeWindows();
    settings.setSession(session.sessionId);
    homeWorkbench.hidden = true;
    openForest.hidden = false;
    resume.textContent = session.name;
    recent.hidden = false;
    workbenchPanel.hidden = false;
    mountedForest = { id: session.sessionId, name: session.name,
      workbench: mountForestWorkbench(workbenchPanel, session, forestHost(host, session.sessionId), { overview: action === "example" }) };
    views.refresh();
    setWorkbenchTitle(session.name);
    await mountedForest.workbench.initialized;
    return true;
  } catch (error) {
    if (!mountedForest) {
      workbenchPanel.hidden = openForest.hidden = true;
      homeWorkbench.hidden = false;
      views.refresh();
    }
    notify("Could not open forest. " + (error instanceof Error ? error.message : String(error)), "error");
    return false;
  } finally { readingGuide.disabled = openForest.disabled = example.disabled = chooseFolder.disabled = resume.disabled = home.disabled = false; }
}
export function showCheckout(restored: RestoredForest) {
  return startWorkspace("restore", restored);
}

function startWorkspace(action: Parameters<typeof openWorkspace>[0], restored?: RestoredForest) {
  const opening = openWorkspace(action, restored);
  workspaceOpening = opening;
  void opening.finally(() => { if (workspaceOpening === opening) workspaceOpening = undefined; });
  return opening;
}
function showHome() {
  const workspace = workbenchPanel.querySelector<HTMLElement>(".db-workbench");
  if (workspace) {
    closeDocumentation(workspace);
    providerTraffic.close(workspace);
    providerToolPanels.close(workspace);
    mountedForest?.workbench.closeProviderTools();
  }
  if (mountedForest) settings.moveTo(homeDockOwner());
  settings.setSession(undefined);
  workbenchPanel.hidden = openForest.hidden = true;
  homeWorkbench.hidden = false;
  views.refresh();
  setWorkbenchTitle();
  chooseFolder.focus();
}
home.addEventListener("click", showHome);
resume.addEventListener("click", () => {
  if (!mountedForest) { startWorkspace("restore"); return; }
  closeHomeWindows();
  homeWorkbench.hidden = true;
  workbenchPanel.hidden = openForest.hidden = false;
  views.refresh();
  settings.setSession(mountedForest.id);
  setWorkbenchTitle(mountedForest.name);
  workbenchPanel.querySelector<HTMLElement>('[aria-current="page"]')?.focus();
  window.dispatchEvent(new Event("resize"));
});
chooseFolder.addEventListener("click", () => startWorkspace("choose"));
openForest.addEventListener("click", () => startWorkspace("choose"));
example.addEventListener("click", () => startWorkspace("example"));
readingGuide.addEventListener("click", () => startWorkspace("guide"));
function refreshRecent() {
  void host.recentForest().then(name => {
    if (name && !mountedForest) { resume.textContent = name; recent.hidden = false; }
  }).catch(() => notify("Could not load the recent forest. Choose a folder to open.", "error"));
}
refreshRecent();

mountGuidedTutorial({
  async openForest(choice) {
    if (workspaceOpening) await workspaceOpening;
    if (choice === "existing" && visibleForest()) return true;
    return startWorkspace(choice === "sample" ? "example" : "choose");
  },
});
