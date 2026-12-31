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
  "notes", "mindmap", "settings", "provider", "import", "export", "storage", "cloud-ai",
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
  requestsToday?: number;
}
export interface Account {
  id: string;
  email: string;
  role: "member" | "admin";
  disabled: boolean;
  hostedGrant: boolean;
  quotaMiB: number | null;
  dailyLimit: number | null;
  subscription: string | null;
  assignedTier: string | null;
  tier: string;
  access?: {
    groupId: string;
    groupName: string;
    revision: number;
    source: "default" | "manual" | "subscription" | "pass" | "legacy";
    endsAt: number | null;
    nextGroup: string | null;
    dailyLimit: number;
    requestsPerMinute: number;
    quotaMiB: number;
    commercial: { name: string; endsAt: number; kind: string } | null;
  };
  usedBytes: number;
  requestsToday: number;
  createdAt: number;
}
export interface Profile {
  account: Account;
  ai: { available: boolean; limit: number; provider: string; model: string;
    choices: ProviderChoice[]; preferred: string | null; defaultProviderId: string | null };
  hosted: { available: boolean; entitled: boolean; quotaBytes: number };
  drive: boolean;
  s3Endpoints: string[];
  checkout: boolean;
  offers: Array<{ id: string; name: string; dailyLimit: number | null; hostedMiB: number }>;
  pricing?: Array<{ id: string; name: string; kind: "subscription" | "pass"; price: string;
    durationDays: number | null; dailyLimit: number; hostedMiB: number }>;
  portal: boolean;
  uploadLimit: number;
}
export interface S3Settings {
  bucket: string;
  region: string;
  endpoint?: string;
  prefix?: string;
  accessKeyId: string;
  secretAccessKey: string;
  pathStyle?: boolean;
}
export interface Connection {
  id: string;
  label: string;
  kind: "hosted" | "s3" | "drive";
  writable?: boolean;
  usedBytes?: number;
  limitBytes?: number | null;
}
export type RemoteLocation = { kind: "remote"; provider: Connection["kind"]; connectionId: string };
export type WorkspaceLocation = { kind: "local" } | RemoteLocation;
export interface Project {
  id: string;
  location: RemoteLocation;
  // Retained for clients released before workspace locations.
  connection: string;
  title: string;
  revision: number;
  bytes: number;
  updatedAt: number;
}
export interface Library {
  connections: Connection[];
  projects: Project[];
}
