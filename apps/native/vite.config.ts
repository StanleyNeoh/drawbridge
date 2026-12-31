import react from "@vitejs/plugin-react";
import { writeFileSync } from "node:fs";
import { defineConfig } from "vite";
import { clientOrigins, cloudCapability } from "../../packages/cloud/src/origins.ts";

const host = process.env.TAURI_DEV_HOST;

export default defineConfig(({ command }) => {
  const { appOrigin, cloudOrigin } = clientOrigins(process.env, command === "serve" ? "localhost" : undefined);
  // Tauri compiles this scope alongside the fixed personal Provider permissions.
  writeFileSync(new URL("./src-tauri/capabilities/cloud.json", import.meta.url), JSON.stringify(cloudCapability(cloudOrigin)));
  return {
    plugins: [react(), {
      name: "drawbridge-origins",
      transformIndexHtml: () => [
        { tag: "meta", attrs: { name: "drawbridge-app", content: appOrigin } },
        { tag: "meta", attrs: { name: "drawbridge-cloud", content: cloudOrigin } },
      ],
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
