import assert from "node:assert/strict";
import { test } from "bun:test";
import { cloudRequest } from "../packages/engine/src/platform/cloud";
import { providerTransport } from "../packages/engine/src/platform/transport";

test("personal keys stay with their Provider while hosted chat and anonymous telemetry use Cloud", async () => {
  const original = globalThis.fetch;
  const sent: { url: string; headers: Headers; credentials?: RequestCredentials; redirect?: RequestRedirect }[] = [];
  const api = "https://cloud-drawbridge.ankvale.com/api/";
  let signedIn = false;
  globalThis.fetch = Object.assign(async (url: RequestInfo | URL, init?: RequestInit) => {
    const request = { url: String(url), headers: new Headers(init?.headers), credentials: init?.credentials, redirect: init?.redirect };
    sent.push(request);
    if (request.url === api + "me") return signedIn
      ? Response.json({ account: { id: "member" }, ai: { available: true } })
      : Response.json({ error: "Sign in" }, { status: 401 });
    return Response.json({});
  }, { preconnect: original.preconnect });
  try {
    const init = { method: "POST", headers: { Authorization: "Bearer personal" }, body: "{}" };
    for (const url of ["https://api.openai.com/v1/chat/completions", "https://api.deepseek.com/chat/completions",
      "https://api.anthropic.com/v1/messages", "https://openrouter.ai/api/v1/chat/completions"]) {
      await providerTransport(url, init);
      assert.equal(sent.length, 1);
      const direct = sent.pop()!;
      assert.equal(direct.url, url);
      assert.equal(direct.headers.get("Authorization"), "Bearer personal");
      assert.equal(direct.credentials, "omit");
      assert.equal(direct.redirect, "error");
    }
    const chat = api + "chat/completions";
    assert.equal((await providerTransport(chat, init)).status, 401);
    assert.deepEqual(sent.map(r => r.url), [api + "me"]);
    signedIn = true;
    await providerTransport(chat, init);
    assert.deepEqual(sent.map(r => r.url), [api + "me", api + "me", chat]);
    assert.equal(sent.at(-1)!.credentials, "include");
    for (const path of ["activity", "reports"]) {
      await cloudRequest(path, init, true);
      const request = sent.at(-1)!;
      assert.equal(request.url, api + path);
      assert.equal(request.credentials, "omit");
      assert.equal(request.headers.has("X-Drawbridge-Account"), false);
    }
    assert(sent.every(request => !request.headers.has("Authorization")));
  } finally { globalThis.fetch = original; }
});
