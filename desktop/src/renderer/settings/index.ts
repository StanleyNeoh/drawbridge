import type { PageWindow } from "../../shared/forest-contracts";

export function mountSettings(host: Pick<Window["drawbridge"], "getModel" | "setModel" | "researchSettings">) {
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

  return (id: string, pageWindow?: PageWindow) => {
    forestSessionId = id;
    beforePages.value = String(pageWindow?.before ?? 0);
    afterPages.value = String(pageWindow?.after ?? 0);
    researchStatus.value = "";
    researchForm.hidden = false;
  };
}
