import { Buffer } from "buffer";
import { platform } from "./runtime";
export { Buffer };
export const process = {
  cwd: () => "/",
  platform: platform === "windows" ? "win32" : platform === "macos" ? "darwin" : platform,
  env: { NODE_ENV: "production" },
};
