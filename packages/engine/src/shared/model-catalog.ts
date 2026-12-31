export const modelCatalog = {
  mock: { label: "Local mock", requiresKey: false, models: [{ id: "mock", label: "Local mock", imageInput: true }] },
  drawbridge: { label: "Drawbridge Cloud", requiresKey: false, models: [{ id: "drawbridge-cloud", label: "Drawbridge AI" }] },
  openai: { label: "OpenAI", requiresKey: true, models: [
    { id: "gpt-4.1-mini", label: "GPT-4.1 mini" },
    { id: "gpt-4.1", label: "GPT-4.1" },
  ] },
  openrouter: { label: "OpenRouter", requiresKey: true, models: [
    { id: "openai/gpt-4.1-mini", label: "GPT-4.1 mini" },
    { id: "openai/gpt-4.1", label: "GPT-4.1" },
  ] },
  anthropic: { label: "Anthropic", requiresKey: true, models: [
    { id: "claude-sonnet-5-5", label: "Claude Sonnet 5.5" },
    { id: "claude-haiku-5-5", label: "Claude Haiku 5.5" },
  ] },
  deepseek: { label: "DeepSeek", requiresKey: true, models: [
    { id: "deepseek-flash", label: "DeepSeek Flash", imageInput: true },
    { id: "deepseek-v4-pro", label: "DeepSeek V4 Pro" },
  ] },
} as const;

export type ModelProviderId = keyof typeof modelCatalog;
export type ModelId = typeof modelCatalog[ModelProviderId]["models"][number]["id"];
export type ModelStatus = { model: ModelId; configuredProviders: ModelProviderId[] };

export function isGpt41(model: unknown) {
  return typeof model === "string" && /^(openai\/)?gpt-4\.1(-mini)?$/.test(model);
}

export function isModelProviderId(value: unknown): value is ModelProviderId {
  return typeof value === "string" && Object.hasOwn(modelCatalog, value);
}

type ModelDescriptor = { id: ModelId; label: string; imageInput?: true };
const installedModels: readonly ModelDescriptor[] = Object.values(modelCatalog).flatMap<ModelDescriptor>(provider => provider.models);

export function isModelId(value: unknown): value is ModelId {
  return installedModels.some(model => model.id === value);
}

export function providerForModel(model: ModelId): ModelProviderId {
  for (const [id, provider] of Object.entries(modelCatalog)) {
    if (provider.models.some(entry => entry.id === model)) return id as ModelProviderId;
  }
  throw new Error("Unknown Model");
}

// Capabilities of Drawbridge's installed adapters, not a claim about every Model offered by a Provider.
export function imageExplanationIssue(model: string | undefined): string | undefined {
  const descriptor = installedModels.find(entry => entry.id === model);
  if (descriptor?.imageInput) return;
  const reason = !descriptor ? "This Model's image capability is unknown." :
    "Image explanations are unavailable for this Model in Drawbridge.";
  return reason + " Choose an image-capable Model in Settings > Chat model (DeepSeek Flash supports images).";
}
