const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const os = require("node:os");
const { spawn, execFileSync } = require("node:child_process");
const { setTimeout: delay } = require("node:timers/promises");

async function waitForFile(file) {
  for (let i = 0; i < 400; i++) {
    try { await fs.access(file); return; }
    catch (error) { if (error.code !== "ENOENT") throw error; }
    await delay(100);
  }
  throw new Error("Native host did not reach " + path.basename(file));
}

async function main() {
  const workspace = path.resolve(__dirname, "..");
  const executable = process.env.VSCODE_EXECUTABLE_PATH ??
    path.join(process.env.LOCALAPPDATA, "Programs", "Microsoft VS Code", "Code.exe");
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), "drawbridge-native-"));
  try {
    let extension = workspace;
    if (process.argv[2]) {
      execFileSync("tar", ["-xf", path.resolve(process.argv[2]), "-C", temp, "extension"], { windowsHide: true });
      extension = path.join(temp, "extension");
    }
    const project = path.join(temp, "Reading project");
    await fs.cp(path.join(__dirname, "fixtures", "project"), project, { recursive: true,
      filter: file => path.basename(file) !== ".drawbridge" });
    if (process.argv[3]) await fs.copyFile(path.resolve(process.argv[3]), path.join(project, "papers", "Public paper.pdf"));
    const profile = path.join(temp, "profile");
    const env = { ...process.env, DRAWBRIDGE_TEST_CONTROL: temp,
      DRAWBRIDGE_TEST_PUBLIC_PAPER: process.argv[3] ? "1" : "" };
    delete env.ELECTRON_RUN_AS_NODE;
    async function run(stage, testProfile) {
      const result = path.join(temp, stage + ".json");
      const args = ["--new-window", "--disable-workspace-trust", "--disable-updates", "--disable-telemetry",
        "--skip-welcome", "--skip-release-notes", "--disable-gpu",
        "--remote-debugging-port=0", "--remote-debugging-address=127.0.0.1",
        "--user-data-dir=" + testProfile, "--extensions-dir=" + path.join(temp, "extensions"),
        "--extensionDevelopmentPath=" + extension, "--extensionTestsPath=" + path.join(__dirname, "native.cjs"), project];
      const child = spawn(executable, args, { windowsHide: true, cwd: temp, stdio: "inherit",
        env: { ...env, DRAWBRIDGE_TEST_STAGE: stage, DRAWBRIDGE_TEST_PROFILE: testProfile, DRAWBRIDGE_NATIVE_RESULT: result } });
      const timer = setTimeout(() => child.kill(), 120000);
      try {
        const exitCode = await new Promise((resolve, reject) => { child.on("error", reject); child.on("exit", resolve); });
        assert.equal(exitCode, 0, "The Windows Extension Development Host failed.");
        console.log("Native verification passed", stage, await fs.readFile(result, "utf8"));
      } finally { clearTimeout(timer); }
    }
    await run("initial", profile);
    await run("reopen", profile);
    const writer = path.join(temp, "writer-profile"), observer = path.join(temp, "observer-profile");
    await fs.mkdir(path.join(writer, "User"), { recursive: true });
    await fs.writeFile(path.join(writer, "User", "settings.json"), JSON.stringify({ "drawbridge.simulatedAnswerDelayMs": 60000 }));
    const owner = run("writer", writer).then(() => fs.writeFile(path.join(temp, "writer-closed"), "closed"));
    const secondary = waitForFile(path.join(temp, "writer-ready")).then(() => run("observer", observer));
    const concurrent = await Promise.allSettled([owner, secondary]);
    for (const task of concurrent) if (task.status === "rejected") throw task.reason;
    await run("recovery", observer);
  } finally {
    await fs.rm(temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
