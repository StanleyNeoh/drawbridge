import { database } from "./database";
import { readFileSync } from "./files";
import type { CredentialStorage } from "../host/services/provider/settings";

// An origin-bound, non-exportable key is separate from the provider settings.
// No key material enters a Forest, a ZIP, or a cloud snapshot.
export async function wrappingKey(name = "providers") {
  const db = await database();
  const existing = await db.get("secrets", name);
  if (existing) return existing;
  const fresh = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
  const tx = db.transaction("secrets", "readwrite");
  const current = await tx.store.get(name);
  if (!current) await tx.store.put(fresh, name);
  await tx.done;
  return current ?? fresh;
}

export async function credentials() {
  const key = await wrappingKey().catch(() => undefined);
  const cache = new Map<string, string>();
  if (key) {
    let values: unknown[] = [];
    try { values = Object.values(JSON.parse(readFileSync("/profile/provider.json")).credentials); }
    catch { /* New profiles have no saved credentials. */ }
    for (const value of values) {
      if (typeof value !== "string") continue;
      try {
        const encoded = new Uint8Array(Buffer.from(value, "base64"));
        const decrypted = await crypto.subtle.decrypt({ name: "AES-GCM", iv: encoded.slice(0, 12) }, key, encoded.slice(12));
        cache.set(value, new TextDecoder().decode(decrypted));
      } catch { /* A missing or reset browser key requires re-entry. */ }
    }
  }

  const vault: CredentialStorage = {
    isEncryptionAvailable: () => Boolean(key),
    encryptString(value) {
      for (const [encoded, secret] of cache) if (value === secret) return Buffer.from(encoded, "base64");
      throw new Error("Could not protect this credential.");
    },
    decryptString(value) {
      const secret = cache.get(value.toString("base64"));
      if (!secret) throw new Error("Re-enter this credential in Settings.");
      return secret;
    },
  };

  return {
    vault,
    async prepare(value: string) {
      if (!value || !key) return;
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const bytes = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, new TextEncoder().encode(value));
      cache.set(Buffer.concat([iv, new Uint8Array(bytes)]).toString("base64"), value);
    },
    prune() {
      let saved: string[] = [];
      try { saved = Object.values(JSON.parse(readFileSync("/profile/provider.json")).credentials); }
      catch { /* New profile */ }
      for (const encoded of cache.keys()) if (!saved.includes(encoded)) cache.delete(encoded);
    },
  };
}
