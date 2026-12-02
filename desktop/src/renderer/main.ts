import { mountForestWorkbench } from "../workbench/real";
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
    };
  }
}

const workbenchPanel = document.querySelector<HTMLElement>("#workbench-panel")!;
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
const welcome = document.querySelector<HTMLElement>("#welcome")!;
const example = document.querySelector<HTMLButtonElement>("#example")!;
let workbench: { dispose(): void; flush?(): Promise<void> } | undefined;
const openForest = document.querySelector<HTMLButtonElement>("#open-forest")!;
const chooseFolder = document.querySelector<HTMLButtonElement>("#choose-folder")!;
const recent = document.querySelector<HTMLElement>("#recent-forest")!;
const resume = document.querySelector<HTMLButtonElement>("#resume-forest")!;
const home = document.querySelector<HTMLButtonElement>("#home")!;
const forestStatus = document.querySelector<HTMLElement>("#forest-status")!;
const host = window.drawbridge;
host.onFlush(async () => { await workbench?.flush?.(); });
const modelForm = document.querySelector<HTMLFormElement>("#model-settings")!;
const modelSelect = document.querySelector<HTMLSelectElement>("#chat-model")!;
const keyInput = document.querySelector<HTMLInputElement>("#model-key")!;
const modelStatus = document.querySelector<HTMLOutputElement>("#model-status")!;
const activeModel = document.querySelector<HTMLElement>("#active-model")!;
function displayModel(settings: { model: string; hasKey: boolean }) {
  modelSelect.value = settings.model;
  activeModel.textContent = modelSelect.selectedOptions[0]?.textContent ?? settings.model;
  activeModel.parentElement!.title = "Appearance and chat model · " + activeModel.textContent;
  keyInput.placeholder = settings.hasKey ? "Saved on this device" : "";
}
void host.getModel().then(displayModel).catch(() => { modelStatus.value = "Could not read model settings."; });
keyInput.addEventListener("input", () => {
  if (keyInput.value.trim() && modelSelect.value === "mock") {
    modelSelect.value = "deepseek-flash";
    modelStatus.value = "Save to use DeepSeek Flash.";
  }
});
modelSelect.addEventListener("change", () => { modelStatus.value = ""; });
modelForm.addEventListener("submit", async event => {
  event.preventDefault();
  const key = keyInput.value;
  keyInput.value = "";
  try { displayModel(await host.setModel(modelSelect.value, key)); modelStatus.value = activeModel.textContent + " is active."; }
  catch (error) { modelStatus.value = String(error); }
});
async function openWorkspace(action: "restore" | "choose" | "example") {
  openForest.disabled = example.disabled = chooseFolder.disabled = resume.disabled = home.disabled = true;
  try {
    await workbench?.flush?.();
    const session = await (action === "restore" ? host.restoreForest() : action === "example" ? host.openExample() : host.chooseForest());
    if (!session) return;
    const id = session.sessionId;
    workbench?.dispose();
    workbenchPanel.replaceChildren();
    welcome.hidden = true;
    openForest.hidden = false;
    resume.textContent = session.name;
    recent.hidden = false;
    workbenchPanel.hidden = false;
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
  } finally { openForest.disabled = example.disabled = chooseFolder.disabled = resume.disabled = home.disabled = false; }
}
home.addEventListener("click", () => {
  workbenchPanel.hidden = openForest.hidden = true;
  welcome.hidden = false;
  document.title = "Drawbridge";
  chooseFolder.focus();
});
resume.addEventListener("click", () => {
  if (!workbench) { void openWorkspace("restore"); return; }
  welcome.hidden = true;
  workbenchPanel.hidden = openForest.hidden = false;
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
