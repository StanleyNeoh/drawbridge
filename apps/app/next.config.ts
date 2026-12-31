import type { NextConfig } from "next";
import { resolve } from "node:path";

const config: NextConfig = {
  output: "export",
  devIndicators: false,
  turbopack: { root: resolve(import.meta.dirname, "../..") },
  transpilePackages: ["@drawbridge/workbench", "@drawbridge/core"],
};

export default config;
