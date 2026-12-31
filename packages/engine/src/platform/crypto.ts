import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";

export const randomUUID = () => crypto.randomUUID();
export function createHash(algorithm: string) {
  if (algorithm !== "sha256") throw new Error("Unsupported digest.");
  const hash = sha256.create();
  return {
    update(value: Uint8Array | string) {
      hash.update(typeof value === "string" ? new TextEncoder().encode(value) : value);
      return this;
    },
    digest(format?: string) {
      const value = hash.digest();
      return format === "hex" ? bytesToHex(value) : Buffer.from(value);
    },
  };
}
