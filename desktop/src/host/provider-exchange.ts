import type { DeepSeekTransport } from "../providers/deepseek";
import type { SpeechSocketEvents } from "../providers/deepseek-media";
import { deepSeekUsage } from "../shared/deepseek-usage";
import type { ModelCall, TrafficBody, WebSocketFrame } from "../shared/model-calls";

const privateField = /^(?:authorization|proxy-authorization|(?:set-)?cookie|(?:x[-_])?api[-_]?key|access[-_]?token|refresh[-_]?token|password|credential|secret)$/i;

export function trafficRedactor(values: string[], replacement = (_secret: string) => "[redacted]") {
  const secrets = [...new Set(values.filter(Boolean))].sort((a, b) => b.length - a.length);
  return (value: string) => secrets.reduce((safe, secret) => safe.replaceAll(secret, () => replacement(secret)), value);
}

function safeJson(data: unknown, redact: (value: string) => string): unknown {
  return JSON.parse(JSON.stringify(data, (name, value) => privateField.test(name) ? "[redacted]"
    : typeof value === "string" ? redact(value) : value));
}

function safeHeaders(headers: Headers, redact: (value: string) => string) {
  return Object.fromEntries(Array.from(headers).filter(([name]) => !privateField.test(name)).map(([name, value]) => [name, redact(value)]));
}

export interface BinaryResponse { filename: string; mediaType: string }

function binary(buffer: Buffer, mediaType: string, redact: (value: string) => string, filename?: string): Extract<TrafficBody, { kind: "binary" }> {
  // A reversible byte encoding lets us remove an echoed credential before saving binary data.
  const clean = Buffer.from(redact(buffer.toString("latin1")), "latin1");
  return { kind: "binary", bytes: buffer.length, base64: clean.toString("base64"), mediaType, ...(filename && { filename: redact(filename) }) };
}

function textBody(text: string, mediaType: string, redact: (value: string) => string): Extract<TrafficBody, { kind: "json" | "text" }> {
  if (mediaType.includes("json")) {
    try { return { kind: "json", data: safeJson(JSON.parse(text), redact) }; } catch { /* Preserve incomplete JSON. */ }
  }
  return { kind: "text", text: redact(text) };
}

async function requestBody(body: RequestInit["body"], mediaType: string, redact: (value: string) => string): Promise<TrafficBody | undefined> {
  if (typeof body === "string" || body instanceof URLSearchParams) return textBody(String(body), mediaType, redact);
  if (body instanceof FormData) {
    return { kind: "form", parts: await Promise.all(Array.from(body, async ([name, value]) => ({
      name: redact(name),
      value: privateField.test(name) ? "[redacted]" : typeof value === "string" ? redact(value)
        : binary(Buffer.from(await value.arrayBuffer()), value.type || "application/octet-stream", redact, leafFilename(value.name)),
    }))) };
  }
  if (body instanceof Blob) return binary(Buffer.from(await body.arrayBuffer()), body.type || mediaType, redact);
  if (body instanceof ArrayBuffer) return binary(Buffer.from(body), mediaType, redact);
  if (ArrayBuffer.isView(body)) return binary(Buffer.from(body.buffer, body.byteOffset, body.byteLength), mediaType, redact);
}

function requestId(body: unknown) {
  if (!body || typeof body !== "object") return;
  for (const name of ["request_id", "requestId", "id"]) {
    const id = (body as Record<string, unknown>)[name];
    if (typeof id === "string" && id) return id;
  }
}

function leafFilename(name: string) { return name.trim().split(/[\\/]/).at(-1); }

function responseFilename(headers: Headers) {
  const disposition = headers.get("content-disposition") ?? "";
  const encoded = /(?:^|;)\s*filename\*=UTF-8''([^;]+)/i.exec(disposition)?.[1];
  const fallback = /(?:^|;)\s*filename=(?:"([^"]*)"|([^;]+))/i.exec(disposition);
  let name = fallback?.[1] ?? fallback?.[2];
  if (encoded) {
    try { name = decodeURIComponent(encoded); } catch { /* Keep the plain filename. */ }
  }
  return name && leafFilename(name);
}

async function responseBody(response: Response, signal: AbortSignal | null | undefined,
  redact: (value: string) => string, fallback?: BinaryResponse): Promise<{ body?: TrafficBody; partial?: boolean }> {
  const reader = response.body?.getReader();
  if (!reader) return {};
  const chunks: Uint8Array[] = [];
  let partial = false;
  function abort() { partial = true; void reader!.cancel().catch(() => {}); }
  signal?.addEventListener("abort", abort, { once: true });
  if (signal?.aborted) abort();
  try {
    for (;;) {
      const next = await reader.read();
      if (next.done) break;
      chunks.push(next.value);
    }
  } catch { partial = true; }
  finally {
    signal?.removeEventListener("abort", abort);
    reader.releaseLock();
  }
  const bytes = Buffer.concat(chunks);
  const mediaType = response.headers.get("content-type") ?? fallback?.mediaType ?? "";
  const textual = /^(?:text\/)|json|xml|x-www-form-urlencoded/i.test(mediaType);
  const body = bytes.length || !partial
    ? textual ? textBody(bytes.toString("utf8"), mediaType, redact)
      : binary(bytes, mediaType || "application/octet-stream", redact, responseFilename(response.headers) ?? fallback?.filename)
    : undefined;
  return { body, ...(partial && { partial: true }) };
}

function withAbort<T>(pending: Promise<T>, signal: AbortSignal | null | undefined) {
  if (!signal) return pending;
  return new Promise<T>((resolve, reject) => {
    const abort = () => reject(signal.reason);
    const clean = () => signal.removeEventListener("abort", abort);
    pending.then(value => { clean(); resolve(value); }, error => { clean(); reject(error); });
    if (signal.aborted) abort();
    else signal.addEventListener("abort", abort, { once: true });
  });
}

export function captureExchange(call: ModelCall, url: string, init: RequestInit, transport: DeepSeekTransport,
  start: (record: ModelCall) => Promise<void>, binaryResponse?: BinaryResponse) {
  const headers = new Headers(init.headers);
  const address = new URL(url);
  const secrets = [...Array.from(headers).filter(([name]) => privateField.test(name)).flatMap(([, value]) => {
    const match = /^(?:bearer|basic)\s+(.+)$/i.exec(value);
    return match ? [value, match[1]] : [value];
  }), address.username, address.password];
  for (const [name, value] of address.searchParams) {
    if (privateField.test(name)) { secrets.push(value); address.searchParams.set(name, "[redacted]"); }
  }
  address.username = address.password = "";
  const redact = trafficRedactor(secrets.flatMap(secret => [secret, encodeURIComponent(secret), Buffer.from(secret, "utf8").toString("latin1")]));
  const mediaType = headers.get("content-type") ?? "application/octet-stream";
  call.endpoint = redact(address.pathname.slice(1));
  const persisted = requestBody(init.body, mediaType, redact).catch(() => {
    console.warn("Could not copy Provider request payload");
    return undefined;
  }).then(body => {
    call.request = { method: init.method ?? "GET", url: redact(address.toString()), headers: safeHeaders(headers, redact), body };
    if (body?.kind === "json" && body.data && typeof body.data === "object" && "model" in body.data &&
      typeof body.data.model === "string") call.model = body.data.model;
    return start({ ...call, status: "running" });
  }).catch(() => console.warn("Could not start Provider traffic record"));
  let receive: Promise<unknown> | undefined;

  const response = (async () => {
    try {
      const reply = await withAbort(transport(url, init), init.signal);
      call.hasResponse = true;
      call.providerRequestId = reply.headers.get("x-request-id") ?? reply.headers.get("request-id") ?? undefined;
      if (call.providerRequestId) call.providerRequestId = redact(call.providerRequestId);
      call.response = { status: reply.status, headers: safeHeaders(reply.headers, redact) };
      call.status = reply.ok ? "completed" : "failed";
      receive = (async () => responseBody(reply.clone(), init.signal, redact, reply.ok ? binaryResponse : undefined))().then(data => {
        Object.assign(call.response!, data);
        if (data.partial && call.status === "completed") call.status = "failed";
        if (data.body?.kind !== "json") return;
        call.providerRequestId ??= requestId(data.body.data);
        call.usage = deepSeekUsage(data.body.data);
      }).catch(() => console.warn("Could not copy Provider response payload"));
      return reply;
    } catch (error) {
      call.status = init.signal?.aborted ? "canceled" : "failed";
      call.error = error instanceof Error ? redact(error.message) : "Provider request failed.";
      throw error;
    }
  })();
  const done = Promise.all([persisted, response.then(() => receive, () => undefined)]).finally(() => {
    if (init.signal?.aborted) call.status = init.signal.reason?.name === "TimeoutError" ? "failed" : "canceled";
    call.finishedAt = Date.now();
  });
  return { response, done };
}

export function captureSpeechSocket(call: ModelCall, key: string, start: (record: ModelCall) => Promise<void>) {
  const secrets = [key, encodeURIComponent(key), Buffer.from(key, "utf8").toString("latin1")];
  const redact = trafficRedactor(secrets);
  const redactAudio = trafficRedactor(secrets, secret => "*".repeat(secret.length));
  const sent: WebSocketFrame[] = [];
  const frames: WebSocketFrame[] = [];
  const audio: Buffer[] = [];
  let offset = 0;
  let persisted: Promise<void> | undefined;
  let protocols: string[] = [];
  let close: { code: number; reason: string } | undefined;
  const events: SpeechSocketEvents = {
    start(url, offered) {
      protocols = offered;
      call.transport = "websocket";
      call.endpoint = url.pathname.slice(1);
      call.request = { method: "GET", url: redact(url.href), headers: {}, body: { kind: "json", data: { protocols } } };
      persisted = start({ ...call }).catch(() => console.warn("Could not start Provider traffic record"));
    },
    open() { call.hasResponse = true; },
    send(frame) { sent.push(textBody(frame, "application/json", redact)); },
    receive(frame) {
      if (typeof frame === "string") {
        const payload = textBody(frame, "application/json", redact);
        frames.push(payload);
        if (payload.kind === "json") {
          call.providerRequestId ??= requestId(payload.data);
          call.usage = deepSeekUsage(payload.data) ?? call.usage;
        }
      } else {
        frames.push({ kind: "binary", offset, bytes: frame.byteLength });
        audio.push(Buffer.from(frame));
        offset += frame.byteLength;
      }
    },
    close(code, reason) { close = { code, reason: redact(reason) }; },
  };
  return {
    events,
    async finish(success: boolean, signal: AbortSignal, error?: unknown) {
      if (!persisted || !call.request) return;
      call.request = { ...call.request, body: { kind: "json", data: { protocols, frames: sent } } };
      if (call.hasResponse) {
        const body = audio.length ? binary(Buffer.concat(audio), "application/octet-stream", redactAudio, "speech.pcm") : undefined;
        call.response = { headers: {}, frames, body, close, ...(!success && { partial: true }) };
      }
      call.status = success ? "completed" : signal.aborted && signal.reason?.name !== "TimeoutError" ? "canceled" : "failed";
      if (!success) call.error = error instanceof Error ? redact(error.message) : "Speech request failed.";
      call.finishedAt = Date.now();
      await persisted;
    },
  };
}
