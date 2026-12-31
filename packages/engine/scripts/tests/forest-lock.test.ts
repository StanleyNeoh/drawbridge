import { expect, test } from "bun:test";
import { mkdtemp, mkdir, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { acquireForestLock } from "../../src/host/services/forest-lock";

test("two processes exclude each other from the same Forest and an abrupt exit releases its lock", async () => {
  const profile = await realpath(await mkdtemp(join(tmpdir(), "drawbridge-lock-")));
  const root = join(profile, "A long Forest path ".repeat(7).trim());
  await mkdir(root);
  const module = new URL("../../src/host/services/forest-lock.ts", import.meta.url);
  const child = Bun.spawn([process.execPath, "-e",
    `import { acquireForestLock } from ${JSON.stringify(module.href)};
     const lock = await acquireForestLock(process.argv[1]);
     console.log("locked");
     setInterval(() => {}, 60000);`, root], { cwd: profile, stdout: "pipe", stderr: "inherit" });
  try {
    const ready = await child.stdout.getReader().read();
    expect(new TextDecoder().decode(ready.value).trim()).toBe("locked");
    await expect(acquireForestLock(root)).rejects.toThrow(/already open|Failed to listen/);
    child.kill("SIGKILL");
    await child.exited;
    const lock = await acquireForestLock(root);
    lock.close();
  } finally {
    if (child.exitCode === null) child.kill();
    await child.exited;
    await rm(profile, { recursive: true, force: true });
  }
});
