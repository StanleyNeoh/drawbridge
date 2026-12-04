export const modelCatalog = {
  mock: { label: "Local mock", requiresKey: false, models: [{ id: "mock", label: "Local mock" }] },
  deepseek: { label: "DeepSeek", requiresKey: true, models: [
    { id: "deepseek-flash", label: "DeepSeek Flash" },
    { id: "deepseek-v4-pro", label: "DeepSeek V4 Pro" },
  ] },
} as const;

export type ModelProviderId = keyof typeof modelCatalog;
export type ModelId = typeof modelCatalog[ModelProviderId]["models"][number]["id"];
export type ModelStatus = { model: ModelId; hasKey: boolean };

export function isModelId(value: unknown): value is ModelId {
  return Object.values(modelCatalog).some(provider => provider.models.some(model => model.id === value));
}
