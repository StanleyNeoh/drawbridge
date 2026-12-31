import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { modelSettings } from "../../src/host/services/provider";
import { readDeepSeekAccount } from "../../src/providers/deepseek/protocol/account";
import { MockModel } from "../../src/providers/mock/protocol/model";

test("loads model capabilities and balances from the expected DeepSeek endpoints", async () => {
  const requests: string[] = [];
  const details = await readDeepSeekAccount(async (url, request) => {
    requests.push(url);
    expect(new Headers(request.headers).get("Authorization")).toBe("Bearer test-key");
    expect(request.method).toBe("GET");
    expect(request.redirect).toBe("error");
    return Response.json(url.endsWith("/models") ? {
      object: "list", data: [{ object: "model", id: "deepseek-flash", name: "Flash",
        context_window: 1000, max_output_tokens: 800, input_modalities: ["text", "image"] }],
    } : {
      is_available: true, balance_infos: [{
        currency: "USD", total_balance: "0.25", granted_balance: "0.10", topped_up_balance: "0.15",
      }],
    });
  }, "test-key", new AbortController().signal);
  expect(requests.sort()).toEqual(["https://api.deepseek.com/models", "https://api.deepseek.com/user/balance"]);
  expect(details.balances[0]).toEqual({ currency: "USD", total: "0.25", granted: "0.10", toppedUp: "0.15" });
  expect(details.models[0]).toEqual({ id: "deepseek-flash", label: "Flash", contextWindow: 1000, maxOutputTokens: 800,
    inputs: ["text", "image"] });
});

test("aborted credentials and malformed provider payloads cannot supply account details", async () => {
  const credential = new AbortController();
  await expect(readDeepSeekAccount(async () => {
    credential.abort();
    return Response.json({});
  }, "test-key", credential.signal)).rejects.toThrow("credential changed");
  await expect(readDeepSeekAccount(async () => Response.json({}), "test-key", new AbortController().signal))
    .rejects.toThrow("invalid account details");
});

test("records balance and catalog independently when one account response is invalid", async () => {
  const forest = await mkdtemp(path.join(tmpdir(), "drawbridge-account-traffic-"));
  try {
    const settings = modelSettings(forest, new MockModel(), {
      isEncryptionAvailable: () => true,
      encryptString: key => Buffer.from(key),
      decryptString: encrypted => encrypted.toString(),
    }, async url => url.endsWith("/models") ? Response.json({ unexpected: true }) :
      Response.json({ is_available: true, balance_infos: [] }, { headers: { "x-request-id": "balance-request" } }));
    await settings.configure("deepseek-flash", "fixture-key");
    await expect(settings.accountDetails(forest)).rejects.toThrow("invalid account details");
    let calls = await settings.history.list(forest);
    for (let retry = 0; retry < 50 && calls.some(call => call.status === "running"); retry++) {
      await Bun.sleep(20);
      calls = await settings.history.list(forest);
    }
    expect(calls.map(call => [call.endpoint, call.feature, call.scope, call.status]).sort()).toEqual([
      ["models", "Provider account", "forest", "failed"],
      ["user/balance", "Provider account", "forest", "completed"],
    ]);
    const balance = calls.find(call => call.endpoint === "user/balance")!;
    expect(await settings.history.read(balance.id, forest)).toMatchObject({
      providerRequestId: "balance-request", response: { body: { kind: "json", data: { is_available: true, balance_infos: [] } } },
    });
    expect(await settings.history.list()).toEqual([]);
  } finally {
    await rm(forest, { recursive: true, force: true });
  }
});
