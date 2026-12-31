import type { ChatRequestSnapshot, ProviderFailure } from "../../shared/forest-contracts";
import type { ChatProviderAnswer, ChatProviderRequest, ModelProvider, ProviderReply } from "../../shared/provider-contracts";
import { withAbort } from "../../shared/abort";
import type { ProviderTransport } from "../traffic";
import { chatTimeoutMs, responseText, StreamIdleTimeout } from "./response-body";
import { requestSizeIssue } from "./request-budget";

export interface ChatTransport {
  model: string;
  provider: ChatRequestSnapshot["provider"];
  baseUrl: string;
  readKey(): string;
  transport: ProviderTransport;
  inspect?: Parameters<ModelProvider["answer"]>[2];
  partial?: Parameters<ModelProvider["answer"]>[4];
}

export interface ChatProtocol<Payload> {
  endpoint: "chat/completions" | "responses" | "anthropic/v1/messages" | "v1/messages";
  purpose?: ChatRequestSnapshot["purpose"];
  headers: Record<string, string>;
  body: Record<string, unknown>;
  snapshotReplacer?(field: string, value: unknown): unknown;
  failureSnapshot?(body: string): string;
  httpFailure?(status: number, body: string): ProviderFailure | undefined;
  read(response: Response, signal: AbortSignal): Promise<{ snapshot: string; payload: Payload }>;
  answer(payload: Payload): ProviderReply<ChatProviderAnswer>;
}

/** Run a chat codec with the same cancellation, HTTP failure and snapshot rules. */
export async function exchangeChat<Payload>(request: ChatProviderRequest, signal: AbortSignal, options: ChatTransport,
  encode: (key: string) => ChatProtocol<Payload>,
): Promise<ProviderReply<ChatProviderAnswer>> {
  const timeout = new AbortController();
  const active = AbortSignal.any([signal, timeout.signal]);
  const deadline = setTimeout(() => timeout.abort(new DOMException("The operation timed out", "TimeoutError")), chatTimeoutMs);
  try {
    active.throwIfAborted();
    const key = options.readKey();
    const protocol = encode(key);
    const { endpoint, purpose } = protocol;
    const statusMessage = requestSizeIssue(protocol.body);
    if (statusMessage) return { status: "failed", code: "unavailable", statusMessage, contextRejected: true };
    const body = JSON.stringify(protocol.body);
    const redact = (text: string) => {
      const safe = text.replace(/data:image\/[a-z\d.+-]+;base64,[a-z\d+/_=-]+/gi, "[image omitted]");
      return key ? safe.replaceAll(key, "[redacted]") : safe;
    };
    let snapshot: ChatRequestSnapshot | undefined;
    if (options.inspect) {
      const snapshotBody = protocol.snapshotReplacer ? JSON.stringify(protocol.body, protocol.snapshotReplacer) : body;
      const safeBody = JSON.parse(snapshotBody, (_, value: unknown) => typeof value === "string" ? redact(value) : value);
      snapshot = { provider: options.provider, ...(endpoint !== "chat/completions" && { endpoint }),
        ...(purpose && { purpose }), prompt: redact(request.messages.at(-1)?.text ?? ""), body: safeBody };
    }
    active.throwIfAborted();
    const pending = options.transport(options.baseUrl + endpoint, {
      method: "POST", redirect: "error", signal: active,
      headers: { "Content-Type": "application/json", ...protocol.headers }, body,
    });
    // Register the exchange before storing its snapshot to bind it to the originating traffic record.
    const captured = snapshot && Promise.resolve(snapshot).then(value => options.inspect?.(value, false));
    const [response] = await withAbort(Promise.all([pending, captured]), active);
    active.throwIfAborted();
    // Once an event stream opens, its reader enforces an idle timeout instead of a total deadline.
    if (response.ok && response.headers.get("content-type")?.includes("text/event-stream")) clearTimeout(deadline);
    const decoded = response.ok ? await protocol.read(response, active) : undefined;
    const raw = decoded?.snapshot ?? await responseText(response, active);
    active.throwIfAborted();
    if (snapshot) {
      const saved = decoded ? raw : (protocol.failureSnapshot?.(raw) ?? raw);
      await options.inspect?.({ ...snapshot, response: redact(saved) }, true);
    }
    active.throwIfAborted();
    if (!decoded && options.provider === "drawbridge" && (response.status === 401 || response.status === 403)) {
      return { status: "failed", code: "unavailable", statusMessage: "Sign in to Drawbridge Cloud or choose a local Model in Settings." };
    }
    return decoded ? protocol.answer(decoded.payload) : { status: "failed", code: protocol.httpFailure?.(response.status, raw) ?? httpFailure(response.status, raw), ...failureGuidance(response.status, raw) };
  } catch (error) {
    if (signal.aborted) return { status: "canceled" };
    return { status: "failed", code: timeout.signal.aborted || error instanceof StreamIdleTimeout ? "timeout" : "unavailable" };
  } finally {
    clearTimeout(deadline);
  }
}

function httpFailure(status: number, body: string): ProviderFailure {
  if (status === 401 || status === 403) return "invalid-key";
  if (status === 429) return "rate-limit";
  if (status === 400) {
    try {
      const message: unknown = JSON.parse(body)?.error?.message;
      if (typeof message === "string" && /^content exists risk[.!]?$/i.test(message.trim())) return "content-filter";
    } catch { /* Non-JSON errors are reported as unavailable. */ }
  }
  return "unavailable";
}

// Never echo account details or raw messages into the Conversation.
function failureGuidance(status: number, body: string): { statusMessage?: string } {
  let code: unknown;
  try { const error = JSON.parse(body)?.error; code = error?.code ?? error?.type; } catch { /* Use the HTTP status. */ }
  if (status === 402 || code === "insufficient_quota" || code === "insufficient_balance" || code === "credit_balance_too_low") {
    return { statusMessage: "The Provider reported insufficient credits or quota. Check billing and usage limits in your Provider account, then retry." };
  }
  if (code === "model_not_found" || code === "model_not_available") {
    return { statusMessage: "The selected Model is unavailable for this account. Choose an available Model in Settings or check Model access in your Provider account, then retry." };
  }
  if (status === 404) {
    return { statusMessage: "The Provider could not find the requested Model or endpoint. Check your Model selection in Settings and access in your Provider account, then retry." };
  }
  if (code === "permission_denied" || code === "permission_error" || code === "account_deactivated") {
    return { statusMessage: "The Provider denied permission. Check your account status and API key permissions, or choose a Model your account can access, then retry." };
  }
  return {};
}
