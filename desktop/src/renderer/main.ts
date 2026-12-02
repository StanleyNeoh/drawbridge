import { mountMarkdown } from "../markdown";
import { mountWorkbench } from "../workbench";
import { mountForestWorkbench } from "../workbench/real";
import "./shell.css";

type WorkbenchLayoutRead =
  | { status: "loaded"; layout: object }
  | { status: "missing" | "invalid" };

type Session = Parameters<typeof mountForestWorkbench>[1];
type ForestApi = Parameters<typeof mountForestWorkbench>[2];
type Scoped<Method> = Method extends (...args: infer A) => infer R ? (session: string, ...args: A) => R : never;

declare global {
  interface Window {
    drawbridge: {
      getModel(): Promise<{ model: string; hasKey: boolean }>;
      complete: Scoped<ForestApi["complete"]>;
      setModel(model: string, key: string): Promise<{ model: string; hasKey: boolean }>;
      chooseForest(): Promise<Session | null>;
      restoreForest(): Promise<Session | null>;
      refreshForest: Scoped<ForestApi["refresh"]>;
      readResource: Scoped<ForestApi["readResource"]>;
      ask: Scoped<ForestApi["ask"]>;
      askTarget: Scoped<NonNullable<ForestApi["askTarget"]>>;
      decide: Scoped<ForestApi["decide"]>;
      researchSettings: Scoped<ForestApi["researchSettings"]>;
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
      rasterise: Scoped<NonNullable<ForestApi["rasterise"]>>;
      prepareLibrary: Scoped<NonNullable<ForestApi["prepareLibrary"]>>;
      organizeTree: Scoped<NonNullable<ForestApi["organizeTree"]>>;
      cheatsheetLinks: Scoped<NonNullable<ForestApi["cheatsheetLinks"]>>;
      cancel: Scoped<ForestApi["cancel"]>;
      loadForestLayout: Scoped<ForestApi["loadLayout"]>;
      saveForestLayout: Scoped<ForestApi["saveLayout"]>;
      loadWorkbenchLayout(): Promise<WorkbenchLayoutRead>;
      saveWorkbenchLayout(layout: object): Promise<void>;
    };
  }
}

const markdownTab = document.querySelector<HTMLButtonElement>("#markdown-tab")!;
const workbenchTab = document.querySelector<HTMLButtonElement>("#workbench-tab")!;
const markdownPanel = document.querySelector<HTMLElement>("#markdown-panel")!;
const workbenchPanel = document.querySelector<HTMLElement>("#workbench-panel")!;
const tabs = [markdownTab, workbenchTab];
const theme = document.querySelector<HTMLSelectElement>("#theme")!;
const themeStatus = document.querySelector<HTMLElement>("#theme-status")!;
const themeKey = "drawbridge.appearance.theme";
try {
  theme.value = localStorage.getItem(themeKey) === "dark" ? "dark" : "light";
} catch {
  theme.value = "light";
}
document.documentElement.dataset.theme = theme.value;
theme.addEventListener("change", () => {
  document.documentElement.dataset.theme = theme.value;
  try {
    localStorage.setItem(themeKey, theme.value);
    themeStatus.textContent = "";
  } catch {
    themeStatus.textContent = "Theme applied for this session. Saving the preference failed.";
  }
});
mountMarkdown(markdownPanel);
let workbench: { dispose(): void; flush?(): Promise<void> } | undefined;
const openForest = document.querySelector<HTMLButtonElement>("#open-forest")!;
const forestStatus = document.querySelector<HTMLElement>("#forest-status")!;
const host = window.drawbridge;
host.onFlush(async () => { await workbench?.flush?.(); });
const modelForm = document.querySelector<HTMLFormElement>("#model-settings")!;
const modelSelect = document.querySelector<HTMLSelectElement>("#chat-model")!;
const keyInput = document.querySelector<HTMLInputElement>("#model-key")!;
const modelStatus = document.querySelector<HTMLOutputElement>("#model-status")!;
function displayModel(settings: { model: string; hasKey: boolean }) {
  modelSelect.value = settings.model;
  keyInput.placeholder = settings.hasKey ? "Saved on this device" : "";
}
void host.getModel().then(displayModel).catch(() => { modelStatus.value = "Could not read model settings."; });
modelForm.addEventListener("submit", async event => {
  event.preventDefault();
  const key = keyInput.value;
  keyInput.value = "";
  try { displayModel(await host.setModel(modelSelect.value, key)); modelStatus.value = "Model saved."; }
  catch (error) { modelStatus.value = String(error); }
});
async function openWorkspace(restore: boolean) {
  openForest.disabled = true;
  try {
    await workbench?.flush?.();
    const session = await (restore ? host.restoreForest() : host.chooseForest());
    if (!session) return;
    const id = session.sessionId;
    workbench?.dispose();
    workbenchPanel.replaceChildren();
    selectTab(workbenchTab);
    workbench = mountForestWorkbench(workbenchPanel, session, {
      refresh: () => host.refreshForest(id),
      complete: prefix => host.complete(id, prefix),
      readResource: (...args) => host.readResource(id, ...args),
      ask: (...args) => host.ask(id, ...args),
      askTarget: (...args) => host.askTarget(id, ...args),
      decide: (...args) => host.decide(id, ...args),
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
      rasterise: (...args) => host.rasterise(id, ...args),
      prepareLibrary: () => host.prepareLibrary(id),
      organizeTree: (...args) => host.organizeTree(id, ...args),
      cheatsheetLinks: () => host.cheatsheetLinks(id),
      cancel: (...args) => host.cancel(id, ...args),
      loadLayout: () => host.loadForestLayout(id),
      saveLayout: (...args) => host.saveForestLayout(id, ...args),
    });
    document.title = session.name + " · Drawbridge";
    forestStatus.textContent = "";
  } catch (error) {
    forestStatus.textContent = "Could not open forest. " + (error instanceof Error ? error.message : String(error));
  } finally { openForest.disabled = false; }
}
openForest.addEventListener("click", () => void openWorkspace(false));
void openWorkspace(true);
let layout: Promise<WorkbenchLayoutRead> | undefined;

function selectTab(tab: HTMLButtonElement) {
  for (const candidate of tabs) {
    candidate.setAttribute("aria-selected", String(candidate === tab));
    candidate.tabIndex = candidate === tab ? 0 : -1;
  }
  markdownPanel.hidden = tab !== markdownTab;
  workbenchPanel.hidden = tab !== workbenchTab;
  if (tab === workbenchTab) void showWorkbench();
}

async function showWorkbench() {
  if (workbench) return;
  layout ??= window.drawbridge.loadWorkbenchLayout().catch(() => ({ status: "invalid" } as const));
  const saved = await layout;
  if (workbench || workbenchPanel.hidden) return;

  workbenchPanel.replaceChildren();
  workbench = mountWorkbench(workbenchPanel, {
    savedLayout: saved.status === "loaded" ? saved.layout : undefined,
    restoreFailed: saved.status === "invalid",
    saveLayout: (value) => window.drawbridge.saveWorkbenchLayout(value),
  });
}

for (const [index, tab] of tabs.entries()) {
  tab.addEventListener("click", () => selectTab(tab));
  tab.addEventListener("keydown", (event) => {
    const nextIndex = ({
      ArrowLeft: 1 - index,
      ArrowRight: 1 - index,
      Home: 0,
      End: 1,
    } as Record<string, number>)[event.key];
    if (nextIndex === undefined) return;
    event.preventDefault();
    tabs[nextIndex].focus();
    selectTab(tabs[nextIndex]);
  });
}
