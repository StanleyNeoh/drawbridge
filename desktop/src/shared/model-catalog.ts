export const modelCatalog = {
  mock: { label: "Local mock", requiresKey: false, models: [{ id: "mock", label: "Local mock" }] },
  deepseek: { label: "DeepSeek", requiresKey: true, models: [
    { id: "deepseek-flash", label: "DeepSeek Flash" },
    { id: "deepseek-v4-pro", label: "DeepSeek V4 Pro" },
  ] },
} as const;

export type ModelProviderId = keyof typeof modelCatalog;
export type ModelId = typeof modelCatalog[ModelProviderId]["models"][number]["id"];
export const modelProtocols = {
  openai: "OpenAI-compatible",
  responses: "OpenAI Responses",
  messages: "Anthropic Messages",
} as const;
export type ModelProtocol = keyof typeof modelProtocols;
export type ModelStatus = { model: ModelId; hasKey: boolean; safetyCheck?: boolean; protocol?: ModelProtocol; clientContext?: boolean };

export function isModelId(value: unknown): value is ModelId {
  return Object.values(modelCatalog).some(provider => provider.models.some(model => model.id === value));
}

export function isModelProtocol(value: unknown): value is ModelProtocol {
  return typeof value === "string" && Object.hasOwn(modelProtocols, value);
}
