import assert from "node:assert/strict";
import { test } from "bun:test";
import { clientOrigins, nativeClient } from "../packages/cloud/src/origins";
import { cloudRequest } from "../packages/engine/src/platform/cloud";
import { providerTransport } from "../packages/engine/src/platform/transport";

test("native development and packaged builds select the same Cloud endpoint and HTTP permission", () => {
  for (const [configured, expected] of [
    [undefined, "https://cloud-drawbridge.ankvale.com"],
    ["http://localhost:3001", "http://localhost:3001"],
    ["HTTPS://CLOUD.EXAMPLE.ORG:8443/", "https://cloud.example.org:8443"],
  ] as const) {
    const { metadata, capability } = nativeClient({ PUBLIC_CLOUD_URL: configured });
    assert.equal(metadata["drawbridge-cloud"], expected);
    assert.deepEqual(capability.permissions, [
      { identifier: "http:default", allow: [{ url: expected + "/api/*" }] },
    ]);
  }
});

test("a browser on loopback uses local services unless origins are configured", () => {
  assert.deepEqual(clientOrigins({}, "127.0.0.1"), {
    appOrigin: "http://127.0.0.1:3000", cloudOrigin: "http://127.0.0.1:3001",
  });
  const origins = clientOrigins({
    PUBLIC_APP_URL: "HTTPS://APP.EXAMPLE.ORG:443/", PUBLIC_CLOUD_URL: "https://cloud.example.org:8443/",
  }, "localhost");
  assert.deepEqual(origins, { appOrigin: "https://app.example.org", cloudOrigin: "https://cloud.example.org:8443" });
  assert.equal(clientOrigins({ PUBLIC_CLOUD_URL: "http://[::1]:3001" }).cloudOrigin, "http://[::1]:3001");
});

test("origin validation rejects unsafe destinations without echoing credentials", () => {
  for (const value of ["https://*.example.org", "http://example.org", "https://example.org:65536",
    "https://example.org:0", "https://bad.org/a/..", "https:app.example.com", "https://bad..example.org",
    "https://user:private@example.org", "https://example.org/api", "https://example.org?private", "https://example.org/#private"]) {
    for (const setting of ["PUBLIC_APP_URL", "PUBLIC_CLOUD_URL"]) {
      assert.throws(() => clientOrigins({ [setting]: value }), (error: Error) =>
        error.message.includes(setting) && !error.message.includes("private"));
    }
  }
});

test("personal keys stay with their Provider while hosted chat and anonymous telemetry use Cloud", async () => {
  const original = globalThis.fetch;
  const sent: { url: string; headers: Headers; credentials?: RequestCredentials; redirect?: RequestRedirect }[] = [];
  const api = "https://cloud-drawbridge.ankvale.com/api/";
  let signedIn = false, complete = false, pending = "";
  globalThis.fetch = Object.assign(async (url: RequestInfo | URL, init?: RequestInit) => {
    const request = { url: String(url), headers: new Headers(init?.headers), credentials: init?.credentials, redirect: init?.redirect };
    sent.push(request);
    if (request.url === api + "me") return signedIn
      ? Response.json({ account: { id: "member", access: { groupId: "default" },
          emailStatus: complete ? (pending === "email" ? "pending" : "verified") : undefined,
          approval: pending === "approval" ? "pending" : "not_required" },
        confirmation: pending === "email" ? { codeSent: true, retryAfter: 10 } : null,
        pricing: [], ai: { available: true, choices: [] } })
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
    await assert.rejects(providerTransport(chat, init), /unsupported account profile/);
    assert.equal(sent.pop()?.url, api + "me");
    complete = true;
    for (pending of ["email", "approval"]) {
      assert.equal((await providerTransport(chat, init)).status, 403);
      assert.equal(sent.pop()?.url, api + "me");
    }
    pending = "";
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
