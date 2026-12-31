import type { ResponseMetadata } from "./traffic";

export function responseHeaders(headers: Headers): ResponseMetadata {
  return { requestId: headers.get("x-request-id") ?? headers.get("request-id") ?? undefined };
}

export function wireObject(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown> : undefined;
}

export function tokenCount(value: unknown): number | undefined {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : undefined;
}
