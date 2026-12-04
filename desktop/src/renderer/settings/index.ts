import type { ForestSession } from "../chat/conversation";
import type { ToolName } from "../../shared/tools";
import { modelCatalog, type ModelProviderId, type ModelStatus } from "../../shared/model-catalog";
import { setButtonIcon } from "../workbench/elements";
import { workbenchPanel } from "../workbench/workbench-panel";
import { mountNodeSettings } from "./tools";

const providers = Object.entries(modelCatalog) as Array<[ModelProviderId, typeof modelCatalog[ModelProviderId]]>;

export function mountSettings(host: Pick<Window["drawbridge"], "getModel" | "setModel" | "clearModelKey" | "researchSettings">,
  openToolDocumentation: (name: ToolName) => void) {
  const template = document.querySelector<HTMLTemplateElement>("#settings-template")!;
  const frame = template.content.firstElementChild!.cloneNode(true) as HTMLElement;
  const theme = frame.querySelector<HTMLSelectElement>("#theme")!;
  const themeStatus = frame.querySelector<HTMLElement>("#theme-status")!;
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

  const modelForm = frame.querySelector<HTMLFormElement>("#model-settings")!;
  const providerSelect = modelForm.querySelector<HTMLSelectElement>("#model-provider")!;
  const modelSelect = modelForm.querySelector<HTMLSelectElement>("#chat-model")!;
  const keySettings = modelForm.querySelector<HTMLElement>(".model-key-settings")!;
  const keyInput = modelForm.querySelector<HTMLInputElement>("#model-key")!;
  const clear = modelForm.querySelector<HTMLButtonElement>("#clear-model-key")!;
  const save = modelForm.querySelector<HTMLButtonElement>('button[type="submit"]')!;
  const modelStatus = modelForm.querySelector<HTMLOutputElement>("#model-status")!;
  setButtonIcon(save, "save");
  setButtonIcon(clear, "trash");
  providerSelect.replaceChildren(...providers.map(([id, provider]) => new Option(provider.label, id)));
  let modelSettings: ModelStatus = { model: "mock", hasKey: false };
  let modelLoaded = false;
  let modelBusy = false;
  function showProvider() {
    const provider = modelCatalog[providerSelect.value as ModelProviderId];
    modelSelect.replaceChildren(...provider.models.map(model => new Option(model.label, model.id)));
    if (provider.models.some(model => model.id === modelSettings.model)) modelSelect.value = modelSettings.model;
    keyInput.value = "";
    keySettings.hidden = !provider.requiresKey;
    keyInput.required = provider.requiresKey && !modelSettings.hasKey;
    keyInput.placeholder = modelSettings.hasKey ? "Saved on this device" : "";
    clear.hidden = !provider.requiresKey || !modelSettings.hasKey;
  }
  function showSavedModel(settings: ModelStatus) {
    modelSettings = settings;
    providerSelect.value = providers.find(([, provider]) => provider.models.some(model => model.id === settings.model))![0];
    showProvider();
  }
  function updateModelControls() {
    for (const control of [providerSelect, modelSelect, keyInput, clear, save]) control.disabled = modelBusy || !modelLoaded;
  }
  showSavedModel(modelSettings);
  updateModelControls();
  void host.getModel().then(settings => {
    showSavedModel(settings);
    modelLoaded = true;
  }).catch(() => { modelStatus.value = "Could not read model settings."; }).finally(updateModelControls);
  providerSelect.addEventListener("change", () => { showProvider(); updateModelControls(); modelStatus.value = ""; });
  modelSelect.addEventListener("change", () => { modelStatus.value = ""; });
  modelForm.addEventListener("submit", async event => {
    event.preventDefault();
    if (modelBusy || !modelLoaded) return;
    modelBusy = true;
    updateModelControls();
    try {
      showSavedModel(await host.setModel(modelSelect.value, keySettings.hidden ? "" : keyInput.value));
      modelStatus.value = modelSelect.selectedOptions[0].label + " is active.";
    } catch (error) { modelStatus.value = String(error); }
    finally {
      modelBusy = false;
      updateModelControls();
      if (save.isConnected && save.ownerDocument.activeElement === save.ownerDocument.body) save.focus();
    }
  });
  clear.addEventListener("click", async () => {
    if (modelBusy || clear.hidden) return;
    const provider = providerSelect.value as ModelProviderId;
    modelBusy = true;
    updateModelControls();
    try {
      modelSettings = await host.clearModelKey(provider);
      keyInput.value = "";
      keyInput.placeholder = "";
      keyInput.required = true;
      clear.hidden = true;
      modelStatus.value = "API key cleared.";
    } catch (error) { modelStatus.value = String(error); }
    finally { modelBusy = false; updateModelControls(); }
    if (clear.hidden) keyInput.focus();
  });

  const updateNodes = mountNodeSettings(frame, host, openToolDocumentation);
  const navigation = frame.querySelector<HTMLElement>(".settings-navigation")!;
  const nodes = navigation.querySelector<HTMLElement>("#settings-node-navigation")!;
  function selectPage(button: HTMLButtonElement) {
    navigation.querySelector('[aria-current="page"]')?.removeAttribute("aria-current");
    button.setAttribute("aria-current", "page");
    for (const section of frame.querySelectorAll<HTMLElement>(".settings-page")) section.hidden = section.id !== button.dataset.settingsPage;
  }
  navigation.addEventListener("click", event => {
    const button = (event.target as Element).closest<HTMLButtonElement>("button[data-settings-page]");
    if (button) selectPage(button);
  });
  let panel: ReturnType<typeof workbenchPanel> | undefined;
  return {
    setSession(session: ForestSession) { updateNodes(session); },
    show(workspace: HTMLElement, inForest: boolean) {
      nodes.hidden = !inForest;
      if (nodes.hidden && nodes.querySelector('[aria-current="page"]')) {
        selectPage(navigation.querySelector<HTMLButtonElement>('[data-settings-page="theme-settings"]')!);
      }
      if (!panel) {
        panel = workbenchPanel(workspace, { title: "Settings", placement: "tab", className: "wb-settings", onClose() {
          panel = undefined;
          keyInput.value = "";
          if (modelLoaded && !modelBusy) { showSavedModel(modelSettings); modelStatus.value = ""; }
        } });
        panel.content.append(frame);
      }
      panel.show();
    },
    close() { panel?.close(); },
  };
}
