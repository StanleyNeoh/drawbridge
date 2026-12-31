import { expect, test } from "bun:test";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createProviderSettings } from "../../src/host/services/provider/settings";

test("a Linux profile requires its keyring for saving and using Provider credentials", async () => {
  const profile = await mkdtemp(join(tmpdir(), "drawbridge-keyring-"));
  let backend = "basic_text";
  const storage = { isEncryptionAvailable: () => true, getSelectedStorageBackend: () => backend,
    encryptString: () => Buffer.from("encrypted fixture"), decryptString: () => "fixture key" };
  try {
    const settings = createProviderSettings(profile, storage, "linux");
    expect(() => settings.prepareConfiguration("deepseek-flash", "fixture key")).toThrow("keyring");
    expect(await readdir(profile)).toEqual([]);
    backend = "gnome_libsecret";
    settings.prepareConfiguration("deepseek-flash", "fixture key").commit();
    expect(settings.currentCredential().key).toBe("fixture key");
    backend = "basic_text";
    expect(() => settings.currentCredential()).toThrow("keyring");
    expect(settings.prepareConfiguration("mock", "").commit().model).toBe("mock");
  } finally { await rm(profile, { recursive: true, force: true }); }
});
