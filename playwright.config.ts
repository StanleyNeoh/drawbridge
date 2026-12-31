import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "tests",
  fullyParallel: true, workers: 3,
  testMatch: "**/*.spec.{ts,mjs}",
  timeout: 60_000,
  expect: { timeout: 15_000 },
  use: {
    baseURL: "https://drawbridge.test",
    viewport: { width: 1340, height: 860 },
    screenshot: "only-on-failure",
  },
});
