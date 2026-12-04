import { expect, test } from "bun:test";
import { readDeepSeekAccount } from "../src/providers/deepseek-account";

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
