import assert from "node:assert/strict";
import { test } from "bun:test";
import { archivePayload } from "../apps/native/src/transport.ts";

test("Android's JSON transport preserves binary data across chunk and padding boundaries", () => {
  for (const length of [1, 2, 3, 24575, 24576, 24577, 510_019]) {
    const bytes = Uint8Array.from({ length }, (_, i) => i % 256);
    assert.equal(archivePayload(bytes, false), bytes);
    assert.deepEqual(archivePayload(bytes, true), { archive: Buffer.from(bytes).toString("base64") });
  }
});
