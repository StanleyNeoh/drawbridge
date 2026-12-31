import { expect, test } from "bun:test";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createProviderSettings } from "../../src/host/services/provider/settings";

test("a profile requires the vault for saving and using Provider credentials", async () => {
  const profile = await mkdtemp(join(tmpdir(), "drawbridge-vault-"));
  let unlocked = false;
  const storage = { isEncryptionAvailable: () => unlocked,
    encryptString: () => Buffer.from("encrypted fixture"), decryptString: () => "fixture key" };
  try {
    const settings = createProviderSettings(profile, storage);
    expect(() => settings.prepareConfiguration("deepseek-flash", "fixture key")).toThrow("Credential encryption unavailable");
    expect(await readdir(profile)).toEqual([]);
    unlocked = true;
    settings.prepareConfiguration("deepseek-flash", "fixture key").commit();
    expect(settings.currentCredential().key).toBe("fixture key");
    unlocked = false;
    expect(() => settings.currentCredential()).toThrow("Credential encryption unavailable");
    expect(settings.prepareConfiguration("mock", "").commit().model).toBe("mock");
  } finally { await rm(profile, { recursive: true, force: true }); }
});
