import type { ForestSession } from "../chat/conversation";
import type { ToolName } from "../../shared/tools";
import { labelIconButton, setButtonIcon } from "../workbench/elements";
import { mountRootContextSettings } from "./root-context";
import { mountToolSettings } from "./tools";

export function mountSettings(host: Pick<Window["drawbridge"], "getModel" | "setModel" | "researchSettings" | "refreshForest" | "pdfPageCount" | "setPdfSourceContext">,
  openToolDocumentation: (name: ToolName) => void) {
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

  let forestSessionId: string | undefined;
  const researchForm = document.querySelector<HTMLFormElement>("#research-settings")!;
  setButtonIcon(researchForm.querySelector("button")!, "save");
  const beforePages = researchForm.elements.namedItem("before") as HTMLInputElement;
  const afterPages = researchForm.elements.namedItem("after") as HTMLInputElement;
  const researchStatus = researchForm.querySelector("output")!;
  researchForm.addEventListener("submit", async event => {
    event.preventDefault();
    const id = forestSessionId;
    if (!id) return;
    try {
      await host.researchSettings(id, null, { pageWindow: { before: beforePages.valueAsNumber, after: afterPages.valueAsNumber } });
      if (id === forestSessionId) researchStatus.value = "Source context saved.";
    } catch (error) {
      if (id === forestSessionId) researchStatus.value = String(error);
    }
  });

  const modelForm = document.querySelector<HTMLFormElement>("#model-settings")!;
  setButtonIcon(modelForm.querySelector("button")!, "save");
  const modelSelect = document.querySelector<HTMLSelectElement>("#chat-model")!;
  const keyInput = document.querySelector<HTMLInputElement>("#model-key")!;
  const modelStatus = document.querySelector<HTMLOutputElement>("#model-status")!;
  const activeModel = document.querySelector<HTMLElement>("#active-model")!;
  const settingsButton = activeModel.closest("button")!;
  const appearance = document.querySelector<HTMLElement>("#appearance")!;
  const showRoots = mountRootContextSettings(appearance.querySelector<HTMLElement>("#root-source-settings")!, host);
  const showTools = mountToolSettings(appearance, host, openToolDocumentation);
  const navigation = appearance.querySelector<HTMLElement>(".settings-navigation")!;
  navigation.addEventListener("click", event => {
    const button = (event.target as Element).closest<HTMLButtonElement>("button[data-settings-page]");
    if (!button) return;
    const page = document.getElementById(button.dataset.settingsPage!);
    if (!page) return;
    navigation.querySelector('[aria-current="page"]')?.removeAttribute("aria-current");
    button.setAttribute("aria-current", "page");
    for (const section of appearance.querySelectorAll<HTMLElement>(".settings-page")) section.hidden = section !== page;
  });
  setButtonIcon(document.querySelector<HTMLButtonElement>("#home")!, "home");
  setButtonIcon(document.querySelector<HTMLButtonElement>("#open-forest")!, "folder-open");
  function updateSettingsTooltip() {
    const label = appearance.matches(":popover-open") ? "Close settings" : "Settings";
    labelIconButton(settingsButton, "Appearance settings", activeModel.textContent ? label + " · " + activeModel.textContent : label);
  }
  appearance.addEventListener("toggle", () => {
    updateSettingsTooltip();
    if (!forestSessionId || !appearance.matches(":popover-open")) return;
    const id = forestSessionId;
    void host.refreshForest(id).then(session => {
      if (id === forestSessionId) showRoots(session);
    }).catch(() => {});
  });
  function displayModel(settings: { model: string; hasKey: boolean }) {
    modelSelect.value = settings.model;
    activeModel.textContent = modelSelect.selectedOptions[0]?.textContent ?? settings.model;
    updateSettingsTooltip();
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

  return (session: ForestSession) => {
    forestSessionId = session.sessionId;
    const { pageWindow } = session.forest.settings;
    showRoots(session);
    showTools(session);
    beforePages.value = String(pageWindow?.before ?? 0);
    afterPages.value = String(pageWindow?.after ?? 0);
    researchStatus.value = "";
    appearance.querySelector<HTMLButtonElement>('[data-settings-page="source-settings"]')!.hidden = false;
  };
}
