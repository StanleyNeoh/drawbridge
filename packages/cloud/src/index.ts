import { clientOrigins } from "./origins";

// Read the shell's public settings once, before any Provider or Cloud request.
const meta = (name: string) => typeof document === "undefined" ? undefined :
  document.querySelector<HTMLMetaElement>(`meta[name="${name}"]`)?.content;
const loopback = typeof location !== "undefined" && location.protocol === "http:" &&
  ["localhost", "127.0.0.1", "[::1]"].includes(location.hostname) ? location.hostname : undefined;
export const { appOrigin, cloudOrigin } = clientOrigins({
  PUBLIC_APP_URL: meta("drawbridge-app"), PUBLIC_CLOUD_URL: meta("drawbridge-cloud"),
}, loopback);

export const features = [
  "launch", "forest", "documents", "pdf", "markdown", "conversation", "research",
  "notes", "mindmap", "settings", "provider", "import", "export", "cloud-ai",
] as const;
export const outcomes = ["started", "completed", "failed", "canceled"] as const;
export const platforms = ["web", "linux", "macos", "windows", "android", "ios"] as const;
export type Feature = typeof features[number];
export type Outcome = typeof outcomes[number];
export type Platform = typeof platforms[number];
export interface Activity {
  feature: Feature;
  outcome: Outcome;
}
export interface DiagnosticEntry extends Activity {
  at: number;
  action: string;
  duration?: number;
  code?: string;
  frames?: string[];
}
export interface Report {
  version: string;
  platform: Platform;
  entries: DiagnosticEntry[];
  summary: string;
}
export interface ProviderChoice {
  id: string;
  name: string;
  model: string;
  destination: string;
  dailyCap?: number;
  requestsPerMinute?: number;
  requestsToday?: number;
}
export interface Account {
  id: string;
  email: string;
  emailStatus: "pending" | "verified" | "exempt";
  approval: "not_required" | "pending" | "approved";
  role: "member" | "admin";
  disabled: boolean;
  dailyLimit: number | null;
  subscription: string | null;
  access: {
    groupId: string;
    groupName: string;
    source: "default" | "manual" | "subscription" | "pass";
    endsAt: number | null;
    nextGroup: string | null;
    dailyLimit: number;
    requestsPerMinute: number;
    commercial: { name: string; endsAt: number; kind: string } | null;
  };
  requestsToday: number;
  createdAt: number;
}
export interface Profile {
  account: Account;
  confirmation: { codeSent: boolean; retryAfter: number } | null;
  ai: { available: boolean; limit: number; provider: string; model: string;
    choices: ProviderChoice[]; preferred: string | null; defaultModelId: string | null };
  pricing: Array<{ id: string; name: string; description: string; billing: "recurring" | "one_time"; price: string;
    durationDays: number | null; dailyLimit: number }>;
  portal: boolean;
}
