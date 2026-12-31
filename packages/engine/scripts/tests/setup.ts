import { setDefaultTimeout } from "bun:test";
import { DOMMatrix, ImageData, Path2D } from "@napi-rs/canvas";
import { realpathSync } from "node:fs";
import { tmpdir } from "node:os";

// Bun runs PDF.js against the same native canvas used for page rendering.
Object.assign(globalThis, { DOMMatrix, ImageData, Path2D });

// Allow the same time for PDF and filesystem cases from either test entry point.
setDefaultTimeout(30_000);

// Match the Forest Store's canonical root. Windows runners can use an 8.3
// name in TEMP, which only native realpath expands. macOS can alias /var.
if (process.platform === "win32") {
  const root = realpathSync.native(tmpdir());
  process.env.TEMP = root;
  process.env.TMP = root;
}
if (process.platform === "darwin") process.env.TMPDIR = realpathSync(tmpdir());
