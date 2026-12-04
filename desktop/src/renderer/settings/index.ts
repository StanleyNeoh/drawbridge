import type { ForestSession } from "../chat/conversation";
import type { ToolName } from "../../shared/tools";
import { labelIconButton, setButtonIcon } from "../workbench/elements";
import { mountNodeSettings } from "./tools";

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
  const modelForm = document.querySelector<HTMLFormElement>("#model-settings")!;
  setButtonIcon(modelForm.querySelector("button")!, "save");
  const modelSelect = document.querySelector<HTMLSelectElement>("#chat-model")!;
  const keyInput = document.querySelector<HTMLInputElement>("#model-key")!;
  const modelStatus = document.querySelector<HTMLOutputElement>("#model-status")!;
  const activeModel = document.querySelector<HTMLElement>("#active-model")!;
  const settingsButton = activeModel.closest("button")!;
  const appearance = document.querySelector<HTMLElement>("#appearance")!;
  const showNodes = mountNodeSettings(appearance, host, openToolDocumentation);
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
      if (id === forestSessionId) showNodes(session);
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
    showNodes(session);
  };
}
