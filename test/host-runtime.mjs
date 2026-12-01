import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const [suite, ...args] = process.argv.slice(2);
const tests = import.meta.dir;
const commands = {
  suite: ["--test", ...args, path.join(tests, "**/*.test.cjs")],
  browser: [path.join(tests, "browser.cjs"), ...args.map(arg => path.resolve(arg))],
  native: [path.join(tests, "run-native.cjs"), ...args.map(arg => path.resolve(arg))]
};
if (!Object.hasOwn(commands, suite)) throw new Error("Choose suite, browser or native.");

// Bun can supply its own node shim on PATH. VS Code uses the Node runtime.
const probe = spawnSync("node", ["-p", "process.versions.bun ? '' : process.versions.node"], { encoding: "utf8" });
const [major, minor] = (probe.stdout ?? "").trim().split(".").map(Number);
if (major > 22 || (major === 22 && minor >= 13)) {
  process.exitCode = spawnSync("node", commands[suite], { stdio: "inherit" }).status ?? 1;
} else {
  const candidates = [process.env.VSCODE_EXECUTABLE_PATH];
  if (process.platform === "win32") {
    if (process.env.LOCALAPPDATA) candidates.push(path.join(process.env.LOCALAPPDATA, "Programs", "Microsoft VS Code", "Code.exe"));
    if (process.env.ProgramFiles) candidates.push(path.join(process.env.ProgramFiles, "Microsoft VS Code", "Code.exe"));
  }
  const executable = candidates.find(file => file && existsSync(file));
  if (!executable) throw new Error("Install desktop VS Code or put Node.js 22.13 or later on PATH to run the host tests.");
  // Electron can write a diagnostic log in its working directory on Windows.
  const cwd = mkdtempSync(path.join(tmpdir(), "drawbridge-test-runtime-"));
  try {
    const result = spawnSync(executable, commands[suite], { cwd, stdio: "inherit",
      env: { ...process.env, ELECTRON_RUN_AS_NODE: "1", VSCODE_EXECUTABLE_PATH: executable } });
    if (result.error) throw result.error;
    process.exitCode = result.status ?? 1;
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}
