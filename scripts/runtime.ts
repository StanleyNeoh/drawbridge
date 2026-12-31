import { readFileSync } from "node:fs";

// Read the build output while rendering the HTML, before either shell ships.
// Booting the Workbench never needs a second HTTP request for a manifest.
export function runtimeMetadata() {
  const { script, css } = JSON.parse(readFileSync("public/runtime/entry.json", "utf8"));
  if (typeof script !== "string" || !script || typeof css !== "string" || !css) {
    throw new Error("Missing Workbench entry or stylesheet. Rebuild the runtime assets.");
  }
  return { "drawbridge-script": script, "drawbridge-style": css };
}
