import { cloudOrigin, type Profile } from "../../../cloud/src/index";
import { native } from "./runtime";
import { database } from "./database";
import { wrappingKey } from "./vault";

export class CloudError extends Error {
  status: number;
  constructor(status: number, message: string, readonly retryAfter = 0) { super(message); this.status = status; }
}
const sessionKey = "drawbridge-cloud-session:" + cloudOrigin;
const binding = new TextEncoder().encode(sessionKey);
let token: string | null | undefined;
let account: string | undefined;
async function saveToken(value: string | null) {
  token = value;
  const db = await database();
  await db.delete("settings", sessionKey);
  if (!value) return;
  try {
    const key = await wrappingKey("session");
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const data = await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: binding }, key, new TextEncoder().encode(value));
    await db.put("settings", { data, iv }, sessionKey);
  } catch { /* With no durable vault, the login lasts for this process only. */ }
}
async function session() {
  if (token !== undefined) return token;
  try {
    const record = await (await database()).get("settings", sessionKey) as { iv: Uint8Array<ArrayBuffer>; data: ArrayBuffer } | undefined;
    if (!record) return null;
    const key = await wrappingKey("session");
    const data = await crypto.subtle.decrypt({ name: "AES-GCM", iv: record.iv, additionalData: binding }, key, record.data);
    return token = new TextDecoder().decode(data);
  } catch { return null; }
}

export async function cloudRequest(path: string, init: RequestInit = {}, anonymous = false) {
  const url = new URL("/api/" + path, cloudOrigin);
  if (url.origin !== cloudOrigin || !url.pathname.startsWith("/api/")) throw new Error("Invalid cloud destination.");
  const headers = new Headers(init.headers);
  headers.set("X-Drawbridge-Client", native ? "native" : "web");
  headers.delete("Authorization");
  if (native && !anonymous) {
    const value = await session();
    if (value) headers.set("Authorization", "Bearer " + value);
  }
  if (account && !anonymous && !headers.has("X-Drawbridge-Account") &&
      !["login", "register", "me", "logout"].includes(path)) headers.set("X-Drawbridge-Account", account);
  const request: RequestInit = {
    ...init, headers, redirect: "error", credentials: anonymous || native ? "omit" : "include",
    signal: init.signal ?? AbortSignal.timeout(150_000),
  };
  try {
    if (native) {
      const { fetch: send } = await import("@tauri-apps/plugin-http");
      return await send(url, { ...request, maxRedirections: 0 });
    }
    return await fetch(url, request);
  } catch (error) {
    if (request.signal?.aborted) throw error;
    throw new CloudError(0, `Drawbridge Cloud is unreachable at ${cloudOrigin}. Local work is still available.`);
  }
}

export async function checked(response: Response) {
  if (response.ok) return response;
  const data = await response.json().catch(() => ({}));
  const message = typeof data.error === "string" ? data.error : "Drawbridge Cloud is unavailable on this server.";
  throw new CloudError(response.status, message, Number(response.headers.get("Retry-After")) || 0);
}
export async function cloudJSON<T>(path: string, method = "GET", data?: unknown, anonymous = false): Promise<T> {
  const response = await checked(await cloudRequest(path, { method, ...(data !== undefined ? {
    headers: { "Content-Type": "application/json" }, body: JSON.stringify(data),
  } : {}) }, anonymous));
  if (!response.headers.get("Content-Type")?.includes("application/json")) {
    throw new CloudError(0, "Drawbridge Cloud returned an unexpected response.");
  }
  return response.json();
}
function requireProfile(value: Profile) {
  if (!value?.account?.id || !value.account.access?.groupId || !Array.isArray(value.pricing) || !Array.isArray(value.ai?.choices) ||
      !["pending", "verified", "exempt"].includes(value.account.emailStatus) ||
      !["not_required", "pending", "approved"].includes(value.account.approval) ||
      (value.account.emailStatus === "pending" ? typeof value.confirmation?.codeSent !== "boolean" ||
        !Number.isInteger(value.confirmation.retryAfter) : value.confirmation !== null)) {
    throw new CloudError(0, "This Cloud service returned an unsupported account profile. Use a matching Workbench and Cloud release.");
  }
  return value;
}

export function pendingAccess({ account }: Profile) {
  if (account.emailStatus === "pending") return "Confirm your email in Drawbridge Cloud to use Drawbridge AI.";
  if (account.approval === "pending") return "An administrator must approve your account before you can use Drawbridge AI.";
}

export async function profile() {
  const current = requireProfile(await cloudJSON<Profile>("me"));
  account = current.account.id;
  return current;
}
export async function signIn(action: "login" | "register", email: string, password: string) {
  const result = await cloudJSON<{ profile: Profile; token?: string }>(action, "POST", { email, password });
  const current = requireProfile(result.profile);
  if (native) {
    if (!result.token) throw new CloudError(0, "Cloud did not return a device session.");
    await saveToken(result.token);
  }
  account = current.account.id;
  return current;
}
export async function signOut() {
  try { await cloudJSON("logout", "POST"); }
  finally {
    if (native) await saveToken(null);
    account = undefined;
  }
}

export async function cloudChat(init: RequestInit) {
  // Authenticate outside Provider traffic recording. A request snapshot never sees a session token.
  try {
    const current = await profile();
    if (pendingAccess(current)) return new Response(null, { status: 403 });
    if (!current.ai.available) return new Response(null, { status: 503 });
  } catch (error) {
    if (error instanceof CloudError && error.status === 401) return new Response(null, { status: 401 });
    throw error;
  }
  return cloudRequest("chat/completions", {
    method: "POST", body: init.body, signal: init.signal, headers: { "Content-Type": "application/json" },
  });
}
