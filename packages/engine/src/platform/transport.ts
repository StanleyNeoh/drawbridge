import type { ProviderTransport } from "../providers/traffic";
import { native } from "./runtime";
import { cloudOrigin } from "../../../cloud/src/index";
import { cloudChat } from "./cloud";

const destinations = new Set(["https://api.anthropic.com", "https://api.deepseek.com", "https://api.openai.com", "https://openrouter.ai"]);

export const providerTransport: ProviderTransport = async (url, init) => {
  if (url === cloudOrigin + "/api/chat/completions") return cloudChat(init);
  const address = new URL(url);
  if (!destinations.has(address.origin) || address.username || address.password) throw new Error("Unsupported provider destination.");
  if (native) {
    const { fetch: request } = await import("@tauri-apps/plugin-http");
    return request(address, { ...init, maxRedirections: 0 });
  }
  const headers = new Headers(init.headers);
  if (address.hostname === "api.anthropic.com") headers.set("anthropic-dangerous-direct-browser-access", "true");
  return fetch(url, { ...init, headers, redirect: "error", credentials: "omit" });
};
