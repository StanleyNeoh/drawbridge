import { createRequire } from "node:module";
import path from "node:path";

const desktop = path.resolve(import.meta.dir, "..");
const require = createRequire(import.meta.url);
const executable: string = require("electron");
const args = process.argv.slice(2);
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;

let target = desktop;
const checks: Record<string, string> = {
  "--live-deepseek": "live-deepseek.mjs",
  "--smoke": "smoke.mjs",
  "--release-smoke": "release-smoke.mjs",
  "--reader-smoke": "research-loop-smoke.mjs",
  "--discovery-smoke": "../src/discovery/smoke.mjs",
};
if (Object.hasOwn(checks, args[0])) {
  const script = checks[args.shift()!];
  env.ELECTRON_RUN_AS_NODE = "1";
  target = path.join(import.meta.dir, script);
}

const app = Bun.spawn([executable, target, ...args], {
  cwd: desktop,
  env,
  stdin: "inherit",
  stdout: "inherit",
  stderr: "inherit",
});
process.exit(await app.exited);
