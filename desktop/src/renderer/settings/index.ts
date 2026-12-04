import type { ForestSession } from "../chat/conversation";
import type { ToolName } from "../../shared/tools";
import { isModelProtocol, modelCatalog, modelProtocols, type ModelProviderId, type ModelStatus } from "../../shared/model-catalog";
import { button, element, setButtonIcon } from "../workbench/elements";
import { workbenchPanel } from "../workbench/workbench-panel";
import { mountNodeSettings } from "./tools";

const providers = Object.entries(modelCatalog) as Array<[ModelProviderId, typeof modelCatalog[ModelProviderId]]>;

export function mountSettings(host: Pick<Window["drawbridge"], "getModel" | "setModel" | "clearModelKey" | "researchSettings" | "getDeepSeekAccountDetails" | "onModelFilesAccountChanged">,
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
  const safety = element("input");
  safety.type = "checkbox";
  const safetyField = element("label");
  safetyField.append(safety, document.createTextNode(" DeepSeek content safety review"));
  keySettings.after(safetyField);
  const protocol = element("select");
  protocol.append(...Object.entries(modelProtocols).map(([id, title]) => new Option(title, id)));
  const protocolField = element("label");
  protocolField.append(document.createTextNode("DeepSeek protocol "), protocol);
  safetyField.after(protocolField);
  const clientContext = element("input");
  clientContext.type = "checkbox";
  const contextField = element("label");
  contextField.append(clientContext, document.createTextNode(" Share date and app language with DeepSeek"));
  protocolField.after(contextField);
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
  let accountRequest = 0;
  let accountBusy = false;
  const accountSummary = element("section");
  const accountRefresh = button("Refresh DeepSeek account", () => void loadAccount());
  const accountStatus = element("output");
  const accountModels = element("ul");
  accountSummary.append(accountRefresh, accountStatus, accountModels);
  modelForm.after(accountSummary);
  const format = new Intl.NumberFormat();
  async function loadAccount() {
    const request = ++accountRequest;
    accountBusy = true;
    updateModelControls();
    accountStatus.textContent = "Loading DeepSeek account…";
    accountModels.replaceChildren();
    try {
      const details = await host.getDeepSeekAccountDetails();
      if (request !== accountRequest) return;
      const balances = details.balances.map(balance => `${balance.currency} ${balance.total}`).join(", ");
      accountStatus.textContent = [details.available ? "Account available" : "Account balance unavailable", balances]
        .filter(Boolean).join(" · ");
      for (const model of details.models) {
        const description = [model.label, model.inputs?.join(", "),
          model.contextWindow && `${format.format(model.contextWindow)} context tokens`,
          model.maxOutputTokens && `${format.format(model.maxOutputTokens)} output tokens`].filter(Boolean).join(" · ");
        accountModels.append(element("li", undefined, description));
      }
    } catch (error) {
      if (request === accountRequest) accountStatus.textContent = error instanceof Error ? error.message : String(error);
    } finally {
      if (request === accountRequest) { accountBusy = false; updateModelControls(); }
    }
  }
  host.onModelFilesAccountChanged(() => {
    accountRequest++;
    accountBusy = false;
    accountStatus.textContent = "";
    accountModels.replaceChildren();
    updateModelControls();
  });

  function showProvider() {
    const provider = modelCatalog[providerSelect.value as ModelProviderId];
    modelSelect.replaceChildren(...provider.models.map(model => new Option(model.label, model.id)));
    if (provider.models.some(model => model.id === modelSettings.model)) modelSelect.value = modelSettings.model;
    keyInput.value = "";
    keySettings.hidden = !provider.requiresKey;
    safetyField.hidden = providerSelect.value !== "deepseek";
    protocolField.hidden = safetyField.hidden;
    contextField.hidden = safetyField.hidden || protocol.value === "responses";
    keyInput.required = provider.requiresKey && !modelSettings.hasKey;
    keyInput.placeholder = modelSettings.hasKey ? "Saved on this device" : "";
    clear.hidden = !provider.requiresKey || !modelSettings.hasKey;
  }
  function showSavedModel(settings: ModelStatus) {
    modelSettings = settings;
    safety.checked = settings.safetyCheck ?? false;
    protocol.value = settings.protocol ?? "openai";
    clientContext.checked = settings.clientContext ?? false;
    providerSelect.value = providers.find(([, provider]) => provider.models.some(model => model.id === settings.model))![0];
    showProvider();
  }
  function updateModelControls() {
    for (const control of [providerSelect, modelSelect, keyInput, safety, protocol, clientContext, clear, save]) control.disabled = modelBusy || !modelLoaded;
    accountSummary.hidden = providerSelect.value !== "deepseek" || !modelSettings.hasKey;
    accountRefresh.disabled = modelBusy || accountBusy || !modelLoaded;
    contextField.hidden = protocolField.hidden || protocol.value === "responses";
  }
  showSavedModel(modelSettings);
  updateModelControls();
  void host.getModel().then(settings => {
    showSavedModel(settings);
    modelLoaded = true;
  }).catch(() => { modelStatus.value = "Could not read model settings."; }).finally(updateModelControls);
  providerSelect.addEventListener("change", () => { showProvider(); updateModelControls(); modelStatus.value = ""; });
  modelSelect.addEventListener("change", () => { modelStatus.value = ""; });
  protocol.addEventListener("change", () => { updateModelControls(); modelStatus.value = ""; });
  modelForm.addEventListener("submit", async event => {
    event.preventDefault();
    if (modelBusy || !modelLoaded) return;
    modelBusy = true;
    updateModelControls();
    try {
      showSavedModel(await host.setModel(modelSelect.value, keySettings.hidden ? "" : keyInput.value,
        safetyField.hidden ? undefined : safety.checked, !protocolField.hidden && isModelProtocol(protocol.value) ? protocol.value : undefined,
        contextField.hidden ? undefined : clientContext.checked));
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
