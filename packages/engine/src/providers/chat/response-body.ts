export const chatTimeoutMs = 60_000;

export class StreamIdleTimeout extends Error {}

export async function* responseChunks(body: ReadableStream<Uint8Array>, signal: AbortSignal, idleMs?: number) {
  signal.throwIfAborted();
  const reader = body.getReader();
  const cancel = (reason?: unknown) => { void reader.cancel(reason).catch(() => {}); };
  const abort = () => cancel(signal.reason);
  let idle: ReturnType<typeof setTimeout> | undefined;
  let timeout: StreamIdleTimeout | undefined;
  signal.addEventListener("abort", abort, { once: true });
  try {
    for (;;) {
      signal.throwIfAborted();
      // Only time the wait for bytes. Decoding and saving partial answers run between reads.
      if (idleMs) idle = setTimeout(() => {
        timeout = new StreamIdleTimeout();
        cancel(timeout);
      }, idleMs);
      const next = await reader.read();
      clearTimeout(idle);
      signal.throwIfAborted();
      if (timeout) throw timeout;
      if (next.done) break;
      yield next.value;
    }
  } finally {
    clearTimeout(idle);
    signal.removeEventListener("abort", abort);
    cancel();
    reader.releaseLock();
  }
}

export async function responseText(response: Response, signal: AbortSignal) {
  signal.throwIfAborted();
  if (!response.body) return "";
  const decoder = new TextDecoder();
  let text = "";
  for await (const chunk of responseChunks(response.body, signal)) text += decoder.decode(chunk, { stream: true });
  return text + decoder.decode();
}
