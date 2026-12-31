import type { ChatRequestSnapshot } from "../../../shared/forest-contracts";
import type { ModelCall, TrafficBody, WebSocketFrame } from "../../../shared/model-calls";
import { withAbort } from "../../../shared/abort";
import type { BinaryResponse, ProviderTransport, ResponseMetadata, ResponseMetadataReader, WebSocketCaptureEvents } from "../../../providers/traffic";

const diagnosticBodyLimit = 256 * 1024;
const maxFrames = 1024;
const omitted = "[payload omitted: diagnostic size limit]";
const privateField = /^(?:authorization|proxy-authorization|(?:set-)?cookie|(?:x[-_])?api[-_]?key|access[-_]?token|refresh[-_]?token|password|credential|secret)$/i;

export function trafficRedactor(values: string[], replacement = (_secret: string) => "[redacted]") {
  const secrets = [...new Set(values.filter(Boolean))].sort((a, b) => b.length - a.length);
  return (value: string) => secrets.reduce((safe, secret) => safe.replaceAll(secret, () => replacement(secret)), value);
}

function redactJson(data: unknown, redact: (value: string) => string, captureBinary = false, wire = false): string {
  return JSON.stringify(data, function(name, value) {
    if (privateField.test(name)) return "[redacted]";
    if (typeof value !== "string") return value;
    if (!captureBinary && ((name === "data" && this?.type === "base64") ||
      /data:[^,\s]*;base64,/i.test(value) || wire && /base64.{0,160}\bdata\b/i.test(value) && value.includes("image/"))) return "[image omitted]";
    return redact(value);
  });
}

function safeHeaders(headers: Headers, redact: (value: string) => string) {
  return Object.fromEntries(Array.from(headers).filter(([name]) => !privateField.test(name)).map(([name, value]) => [name, redact(value)]));
}

function binary(bytes: number, mediaType: string, redact: (value: string) => string,
  filename?: string, buffer?: Buffer): Extract<TrafficBody, { kind: "binary" }> {
  // Never save a partial file as a download.
  const base64 = buffer && buffer.length === bytes ? Buffer.from(redact(buffer.toString("latin1")), "latin1").toString("base64") : undefined;
  return { kind: "binary", bytes, ...(base64 !== undefined && { base64 }), mediaType: redact(mediaType),
    ...(filename && { filename: redact(filename) }) };
}

function parseJson(text: string): unknown {
  try { return JSON.parse(text); } catch { return undefined; }
}

function textBody(text: string, mediaType: string, redact: (value: string) => string,
  inspectJson?: (json: unknown) => void, captureBinary = false): Extract<TrafficBody, { kind: "json" | "text" }> {
  if (mediaType.includes("json")) {
    const json = parseJson(text);
    if (json !== undefined) {
      inspectJson?.(json);
      try { return { kind: "json", data: JSON.parse(redactJson(json, redact, captureBinary, true)) }; }
      catch { /* Valid JSON can exceed the serializer's nesting limit. */ }
    }
    text = safeFragment(text);
  }
  return { kind: "text", text: redact(text) };
}

function safeFragment(text: string) {
  // A broken JSON value can leave a credential exposed before its closing quote.
  for (const [field] of text.matchAll(/"(?:[^"\\]|\\.)*"(?=\s*:)/g)) {
    try { if (privateField.test(JSON.parse(field))) return "[redacted incomplete JSON]"; } catch { /* Ignore invalid field names. */ }
  }
  return text;
}

export function safeTrafficSnapshot({ response, ...snapshot }: ChatRequestSnapshot,
  redact = (value: string) => value): ChatRequestSnapshot {
  // Attempt snapshots travel with the Conversation independently of the traffic history.
  const request = redactJson(snapshot, redact);
  const saved: ChatRequestSnapshot = Buffer.byteLength(request) <= diagnosticBodyLimit ? JSON.parse(request)
    : { ...snapshot, prompt: omitted, body: { omitted }, partial: true };
  if (response === undefined) return saved;
  if (Buffer.byteLength(response) > diagnosticBodyLimit) {
    saved.response = omitted;
    saved.partial = true;
    return saved;
  }
  try { saved.response = redactJson(JSON.parse(response), redact); }
  catch { saved.response = redact(safeFragment(response)); }
  return saved;
}

async function requestBody(body: RequestInit["body"], mediaType: string, redact: (value: string) => string,
  captureBinary: boolean, truncate: () => void): Promise<TrafficBody | undefined> {
  let remaining = diagnosticBodyLimit;
  function reserve(bytes: number) {
    if (bytes > remaining) { truncate(); return false; }
    remaining -= bytes;
    return true;
  }
  async function file(value: Blob, filename?: string) {
    const buffer = captureBinary && reserve(value.size) ? Buffer.from(await value.arrayBuffer()) : undefined;
    return binary(value.size, value.type || "application/octet-stream", redact, filename, buffer);
  }
  if (typeof body === "string" || body instanceof URLSearchParams) {
    const text = String(body);
    return reserve(Buffer.byteLength(text)) ? textBody(text, mediaType, redact, undefined, captureBinary) : { kind: "text", text: omitted };
  }
  if (body instanceof FormData) {
    const parts: Extract<TrafficBody, { kind: "form" }>["parts"] = [];
    for (const [name, value] of body) {
      if (parts.length >= maxFrames || !reserve(Buffer.byteLength(name))) { truncate(); break; }
      parts.push({ name: redact(name), value: privateField.test(name) ? "[redacted]" : typeof value === "string"
        ? reserve(Buffer.byteLength(value)) ? redact(value) : omitted
        : await file(value, leafFilename(value.name)) });
    }
    return { kind: "form", parts };
  }
  if (body instanceof Blob) return file(body);
  if (body instanceof ArrayBuffer || ArrayBuffer.isView(body)) {
    const buffer = captureBinary && reserve(body.byteLength)
      ? body instanceof ArrayBuffer ? Buffer.from(body) : Buffer.from(body.buffer, body.byteOffset, body.byteLength)
      : undefined;
    return binary(body.byteLength, mediaType, redact, undefined, buffer);
  }
}

function applyMetadata(call: ModelCall, metadata: ResponseMetadata | undefined, redact: (value: string) => string) {
  if (metadata?.requestId) call.providerRequestId ??= redact(metadata.requestId);
  if (metadata?.usage) {
    const counts = Object.fromEntries(Object.entries(metadata.usage).filter(([, count]) => count !== undefined));
    call.usage = { ...call.usage, ...counts };
  }
}

function captureSse(text: string, redact: (value: string) => string, call: ModelCall, url: URL, reader?: ResponseMetadataReader) {
  const captured: string[] = [];
  let frame: string[] = [];
  let terminal = false;
  function saveFrame(complete: boolean) {
    if (!frame.length) return;
    const data = frame.filter(line => line.startsWith("data:")).map(line => line.slice(5).replace(/^ /, "").replace(/[\r\n]+$/, ""));
    const raw = data.join("\n");
    const json = parseJson(raw);
    const metadata = reader?.event({ data: raw, json }, url);
    applyMetadata(call, metadata, redact);
    terminal ||= complete && metadata?.terminal === true;
    let replacement: string | undefined;
    if (json !== undefined) {
      try {
        const cleaned = redactJson(json, redact);
        replacement = cleaned === JSON.stringify(json) ? raw : cleaned;
      } catch { /* Retain the safe text when serializing either JSON value fails. */ }
    }
    replacement ??= redact(safeFragment(raw));
    if (raw === replacement) captured.push(redact(frame.join("")));
    else {
      const first = frame.findIndex(line => line.startsWith("data:"));
      captured.push(...frame.flatMap((line, index) => {
        if (!line.startsWith("data:")) return [redact(line)];
        if (index !== first) return [];
        const ending = /[\r\n]+$/.exec(line)?.[0] ?? "";
        return [replacement.split("\n").map(value => `data: ${value}`).join(ending || "\n") + ending];
      }));
    }
    frame = [];
  }
  for (const [line] of text.matchAll(/[^\r\n]*(?:\r\n|\r|\n|$)/g)) {
    if (!line) continue;
    if (/^[\r\n]+$/.test(line)) { saveFrame(true); captured.push(line); }
    else frame.push(line);
  }
  if (frame.length) saveFrame(false);
  return { body: { kind: "text", text: captured.join("") } as const, terminal };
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

const diagnosticReadTimeout = 1000;

function responseCapture(call: ModelCall, response: Response, signal: AbortSignal | null | undefined,
  redact: (value: string) => string, url: URL, captureBinary: boolean, fallback?: BinaryResponse, metadata?: ResponseMetadataReader) {
  const reader = response.body?.getReader();
  if (!reader) return { response, drain: async () => {} };
  const chunks: Uint8Array[] = [];
  let size = 0;
  let received = 0;
  let draining = false;
  let truncated = false;
  let deadline: ReturnType<typeof setTimeout> | undefined;
  let finished = false;
  const mediaType = response.headers.get("content-type") ?? fallback?.mediaType ?? "";
  const textual = /^(?:text\/)|json|xml|x-www-form-urlencoded/i.test(mediaType);
  const limit = textual || captureBinary ? diagnosticBodyLimit : 0;
  const streaming = /^text\/event-stream(?:;|$)/i.test(mediaType);
  function finish(partial: boolean) {
    if (finished) return;
    finished = true;
    clearTimeout(deadline);
    signal?.removeEventListener("abort", abort);
    const bytes = Buffer.concat(chunks);
    const sse = streaming && bytes.length ? captureSse(bytes.toString("utf8"), redact, call, url, metadata) : undefined;
    let body: TrafficBody | undefined = sse?.body;
    if (!body && (received || !partial)) {
      body = textual ? truncated && mediaType.includes("json") ? { kind: "text", text: omitted }
        : textBody(bytes.toString("utf8"), mediaType, redact, json => applyMetadata(call, metadata?.json(json), redact), captureBinary)
        : binary(received, mediaType || "application/octet-stream", redact, responseFilename(response.headers) ?? fallback?.filename,
          captureBinary && !truncated && !partial ? bytes : undefined);
    }
    partial = truncated || (streaming ? !sse?.terminal : partial);
    Object.assign(call.response!, { body, ...(partial && { partial: true }) });
  }
  function stop(reason?: unknown) {
    void reader!.cancel(reason).catch(() => {});
  }
  function abort() {
    finish(true);
    stop();
  }
  function timeLimit() {
    deadline ??= setTimeout(() => { truncated = true; finish(true); stop(); }, diagnosticReadTimeout);
  }
  signal?.addEventListener("abort", abort, { once: true });
  if (signal?.aborted) abort();
  const stream = new ReadableStream<Uint8Array>({
    async pull(target) {
      try {
        const next = await reader.read();
        if (finished || next.done) { finish(false); target.close(); return; }
        received += next.value.byteLength;
        const chunk = next.value.subarray(0, limit - size);
        size += chunk.byteLength;
        // Buffer.slice() can keep the entire transport allocation alive.
        if (chunk.byteLength) chunks.push(Buffer.from(chunk));
        truncated ||= received > diagnosticBodyLimit;
        if (draining && truncated) { finish(true); stop(); target.close(); return; }
        target.enqueue(next.value);
      } catch (error) {
        finish(true);
        target.error(error);
      }
    },
    cancel(reason) {
      finish(true);
      stop(reason);
    },
  }, { highWaterMark: 0 });
  const observed = new Response(stream, { status: response.status, statusText: response.statusText, headers: response.headers });
  Object.defineProperties(observed, { url: { value: response.url }, type: { value: response.type },
    redirected: { value: response.redirected } });
  return { response: observed, async drain() {
    // HTTP errors are sometimes returned without consuming their body.
    if (finished) return;
    if (!stream.locked) {
      draining = true;
      timeLimit();
      const remaining = stream.getReader();
      try { while (!(await remaining.read()).done) { /* The stream copies received chunks. */ } }
      finally { remaining.releaseLock(); }
    } else abort();
  } };
}

export function captureExchange(call: ModelCall, url: string, init: RequestInit, transport: ProviderTransport,
  start: (record: ModelCall) => Promise<void>, binaryResponse?: BinaryResponse, metadata?: ResponseMetadataReader, captureBinary = false) {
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
  const request = { method: init.method ?? "GET", url: redact(address.toString()), headers: safeHeaders(headers, redact) };
  call.request = request;
  const persisted = start({ ...call }).catch(() => console.warn("Could not start Provider traffic record"));
  let partial = false;
  const copy = requestBody(init.body, mediaType, redact, captureBinary, () => { partial = true; }).catch(() => {
    console.warn("Could not copy Provider request payload");
    return undefined;
  }).then(body => {
    call.request = { ...request, body, ...(partial && { partial: true }) };
    if (body?.kind === "json" && body.data && typeof body.data === "object" && "model" in body.data &&
      typeof body.data.model === "string") call.model = body.data.model;
  });
  let drain: (() => Promise<void>) | undefined;

  const response = (async () => {
    try {
      const reply = await withAbort(transport(url, init), init.signal);
      call.hasResponse = true;
      applyMetadata(call, metadata?.headers(reply.headers), redact);
      call.response = { status: reply.status, headers: safeHeaders(reply.headers, redact) };
      call.status = reply.ok ? "completed" : "failed";
      try {
        const captured = responseCapture(call, reply, init.signal, redact, address, captureBinary, reply.ok ? binaryResponse : undefined, metadata);
        drain = captured.drain;
        return captured.response;
      } catch {
        console.warn("Could not copy Provider response payload");
        return reply;
      }
    } catch (error) {
      call.status = init.signal?.aborted ? "canceled" : "failed";
      call.error = error instanceof Error ? redact(error.message) : "Provider request failed.";
      throw error;
    }
  })();
  const finish = async () => {
    await Promise.all([persisted, copy]);
    await drain?.().catch(() => console.warn("Could not finish copying Provider response payload"));
    if (metadata && call.snapshot?.response !== undefined) {
      const json = parseJson(call.snapshot.response);
      if (json !== undefined) {
        const fallback = metadata.json(json);
        applyMetadata(call, { requestId: fallback?.requestId, usage: call.usage ? undefined : fallback?.usage }, redact);
      }
    }
    if (init.signal?.aborted) call.status = init.signal.reason?.name === "TimeoutError" ? "failed" : "canceled";
    call.finishedAt = Date.now();
  };
  return { response, finish, safeSnapshot: (snapshot: ChatRequestSnapshot) =>
    safeTrafficSnapshot(snapshot, redact) };
}

export function captureSpeechSocket(call: ModelCall, key: string, start: (record: ModelCall) => Promise<void>, captureBinary = false) {
  const secrets = [key, encodeURIComponent(key), Buffer.from(key, "utf8").toString("latin1")];
  const redact = trafficRedactor(secrets);
  const redactAudio = trafficRedactor(secrets, secret => "*".repeat(secret.length));
  const sent: WebSocketFrame[] = [];
  const frames: WebSocketFrame[] = [];
  const audio: Buffer[] = [];
  let offset = 0;
  let truncated = false;
  let remaining = diagnosticBodyLimit;
  function reserve(bytes: number) {
    if (truncated || sent.length + frames.length >= maxFrames || bytes > remaining) {
      truncated = true;
      return false;
    }
    remaining -= bytes;
    return true;
  }
  let persisted: Promise<void> | undefined;
  let protocols: string[] = [];
  let close: { code: number; reason: string } | undefined;
  const events: WebSocketCaptureEvents = {
    start(url, offered) {
      protocols = offered.map(redact);
      call.transport = "websocket";
      call.endpoint = redact(url.pathname.slice(1));
      call.request = { method: "GET", url: redact(url.href), headers: {}, body: { kind: "json", data: { protocols } } };
      persisted = start({ ...call }).catch(() => console.warn("Could not start Provider traffic record"));
    },
    open() { call.hasResponse = true; },
    send(frame) { if (reserve(Buffer.byteLength(frame))) sent.push(textBody(frame, "application/json", redact)); },
    receive(frame, metadata) {
      applyMetadata(call, metadata, redact);
      if (typeof frame === "string") {
        if (reserve(Buffer.byteLength(frame))) frames.push(textBody(frame, "application/json", redact));
      } else {
        if (reserve(captureBinary ? frame.byteLength : 0)) {
          frames.push({ kind: "binary", offset, bytes: frame.byteLength });
          if (captureBinary) audio.push(Buffer.from(frame));
        }
        offset += frame.byteLength;
      }
    },
    close(code, reason) { close = { code, reason: redact(reason) }; },
  };
  return {
    events,
    async finish(success: boolean, signal: AbortSignal, error?: unknown) {
      if (!persisted || !call.request) return;
      call.request = { ...call.request, body: { kind: "json", data: { protocols, frames: sent } }, ...(truncated && { partial: true }) };
      if (call.hasResponse) {
        const body = offset ? binary(offset, "application/octet-stream", redactAudio, "speech.pcm",
          captureBinary && !truncated ? Buffer.concat(audio) : undefined) : undefined;
        call.response = { headers: {}, frames, body, close, ...((!success || truncated) && { partial: true }) };
      }
      call.status = success ? "completed" : signal.aborted && signal.reason?.name !== "TimeoutError" ? "canceled" : "failed";
      if (!success) call.error = error instanceof Error ? redact(error.message) : "Speech request failed.";
      call.finishedAt = Date.now();
      await persisted;
    },
  };
}
