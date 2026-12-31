import react from "@vitejs/plugin-react";
import { writeFileSync } from "node:fs";
import { defineConfig } from "vite";
import { runtimeMetadata } from "../../scripts/runtime.ts";
import { nativeClient } from "../../packages/cloud/src/origins.ts";

const host = process.env.TAURI_DEV_HOST;

export default defineConfig(() => {
  const { metadata, capability } = nativeClient(process.env);
  // Tauri compiles this scope alongside the fixed personal Provider permissions.
  writeFileSync(new URL("./src-tauri/capabilities/cloud.json", import.meta.url), JSON.stringify(capability));
  return {
    plugins: [react(), {
      name: "drawbridge-origins",
      transformIndexHtml: () => Object.entries({ ...metadata, ...runtimeMetadata() })
        .map(([name, content]) => ({ tag: "meta", attrs: { name, content } })),
    }],
    clearScreen: false,
    server: {
      port: 1420,
      strictPort: true,
      host: host || "localhost",
      hmr: host ? { protocol: "ws", host, port: 1421 } : undefined,
      watch: { ignored: ["**/src-tauri/**"] },
    },
    build: { target: "es2022" },
  };
});
