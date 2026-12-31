export type FileImportDecision = { action: "keep-both" | "replace" | "cancel"; version: string };
export type FileImportResult = { name: string; path?: string } & (
  | { status: "copied" | "replaced" | "cancelled" }
  | { status: "collision"; version: string }
  | { status: "failed"; message: string }
);
