export const storageVersion = 2;
export const manifestPath = ".meta/forest.json";
export const backupPath = ".meta/forest.bak";
export const manifestJournal = ".meta/write-forest.pending.json";
export const missingManifestMessage = "Forest manifest is missing. Restore .meta/forest.json from a backup to reopen it.";

export function requireSupportedManifest(input: unknown): asserts input is Record<string, unknown> & { version: typeof storageVersion } {
  if (!input || typeof input !== "object" || !("version" in input) || input.version !== storageVersion) {
    throw new Error("Unsupported forest manifest version. Open this Forest with its matching application version.");
  }
}

// Only a syntactically damaged copy can fall through to backup recovery.
// A readable manifest with an unsupported version must remain untouched.
export function parseManifestCopy(text: string) {
  let input: unknown;
  try { input = JSON.parse(text); }
  catch (error) { if (error instanceof SyntaxError) return; throw error; }
  requireSupportedManifest(input);
  return input;
}

export function pendingManifest(value: unknown) {
  if (!value || typeof value !== "object" || !("version" in value) || value.version !== storageVersion || !("forest" in value)) {
    throw new Error("Invalid pending Forest manifest");
  }
  requireSupportedManifest(value.forest);
  return value.forest;
}
