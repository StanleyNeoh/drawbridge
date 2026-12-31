import { openAsBlob } from "node:fs";
import { basename } from "node:path";
import { z } from "zod";
import type { DeepSeekTransport } from "./requests";
import type { MediaRequest, MediaResult } from "../../../shared/model-media";
import type { WebSocketCaptureEvents } from "../../traffic";
import { deepSeekTraffic } from "./traffic";

const origin = "https://api.deepseek.com/v1/tools/";
const imageLimit = 100 * 1024 * 1024;
const audioLimit = 8 * 1024 * 1024;
const playbackLimit = 90 * 1024 * 1024;
const ocrResult = z.object({ object: z.literal("ocr.result"), pages: z.array(z.object({
  index: z.number().int().nonnegative(), text: z.string(), finish_reason: z.enum(["stop", "length"]),
})).max(1000) });
const transcript = z.object({ text: z.string(), request_id: z.string() });

type Source = { path: string } | { bytes: Uint8Array; name: string };
export type SpeechSocketConnect = (url: URL, protocols: string[]) => WebSocket;
async function mediaSource(source: Source, limit: number) {
  const blob = "path" in source ? await openAsBlob(source.path)
    : new Blob([Uint8Array.from(source.bytes).buffer], { type: "image/png" });
  if (!blob.size || blob.size > limit) throw new Error("The selected file has an unsupported size.");
  return { blob, name: "path" in source ? basename(source.path) : source.name };
}

function wav(chunks: Buffer[], length: number) {
  if (!length || length % 2) throw new Error("DeepSeek returned incomplete audio.");
  const header = Buffer.alloc(44);
  header.write("RIFF", 0);
  header.writeUInt32LE(length + 36, 4);
  header.write("WAVEfmt ", 8);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(24000, 24);
  header.writeUInt32LE(48000, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36);
  header.writeUInt32LE(length, 40);
  return Uint8Array.from(Buffer.concat([header, ...chunks]));
}

export function streamedSpeech(key: string, text: string, voice: "stella" | "tide", signal: AbortSignal,
  connect: SpeechSocketConnect = (url, protocols) => new WebSocket(url, protocols), events?: WebSocketCaptureEvents) {
  return new Promise<Uint8Array>((resolve, reject) => {
    signal.throwIfAborted();
    const endpoint = new URL("wss://api.deepseek.com/v1/tools/tts");
    endpoint.searchParams.set("voice_id", voice);
    endpoint.searchParams.set("format", "pcm");
    const protocols = ["tts"];
    events?.start(endpoint, protocols);
    const socket = connect(endpoint, [...protocols, "bearer." + key]);
    socket.binaryType = "arraybuffer";
    let done = false;
    let length = 0;
    const chunks: Buffer[] = [];
    function finish(error?: Error) {
      if (done) return;
      done = true;
      signal.removeEventListener("abort", abort);
      socket.close();
      if (error) { reject(error); return; }
      try { resolve(wav(chunks, length)); } catch (reason) { reject(reason); }
    }
    function abort() { finish(new Error("Speech synthesis canceled or timed out.")); }
    function send(frame: object) {
      const data = JSON.stringify(frame);
      socket.send(data);
      events?.send(data);
    }
    signal.addEventListener("abort", abort, { once: true });
    if (signal.aborted) abort();
    socket.addEventListener("open", () => {
      if (done) return;
      events?.open();
      try {
        const characters = Array.from(text);
        for (let start = 0; start < characters.length; start += 512) {
          send({ event: "text", text: characters.slice(start, start + 512).join("") });
        }
        send({ event: "finish_text" });
      } catch { finish(new Error("Could not send text to DeepSeek.")); }
    });
    socket.addEventListener("message", event => {
      if (done) return;
      if (event.data instanceof ArrayBuffer) {
        events?.receive(event.data);
        length += event.data.byteLength;
        if (length > playbackLimit) { finish(new Error("The speech response is too large.")); return; }
        chunks.push(Buffer.from(event.data));
      } else if (typeof event.data === "string") {
        try {
          let payload: unknown;
          try { payload = JSON.parse(event.data); }
          finally { events?.receive(event.data, deepSeekTraffic.json(payload)); }
          const result = z.object({ event: z.string(), code: z.string().optional() }).parse(payload);
          if (result.event === "finish") finish(result.code === "success" ? undefined : new Error("DeepSeek could not synthesize this text."));
        } catch { finish(new Error("DeepSeek returned an invalid speech result.")); }
      }
    });
    socket.addEventListener("close", event => {
      if (done) return;
      events?.close(event.code, event.reason);
      finish(new Error("DeepSeek closed the connection before speech finished."));
    });
    socket.addEventListener("error", () => finish(new Error("Could not connect to the DeepSeek speech service.")));
  });
}

export async function runDeepSeekMedia(transport: DeepSeekTransport, key: string, signal: AbortSignal, request: MediaRequest,
  source?: Source, stream?: { connect?: SpeechSocketConnect; events: WebSocketCaptureEvents }): Promise<MediaResult> {
  const headers = { Authorization: "Bearer " + key };
  if (request.kind === "speak") {
    const text = request.text.trim();
    const length = Array.from(text).reduce((count, char) => count + (/\p{Script=Han}/u.test(char) ? 2 : 1), 0);
    if (!text || length > 10000 || Buffer.byteLength(text) > 64000) throw new Error("Enter at most 10,000 characters for speech synthesis.");
    if (request.mode === "stream") {
      return { kind: "speak", bytes: await streamedSpeech(key, text, request.voice, signal, stream?.connect, stream?.events) };
    }
    const response = await transport(origin + "tts", { method: "POST", redirect: "error", signal,
      headers: { ...headers, "Content-Type": "application/json" },
      body: JSON.stringify({ text, voice_id: request.voice, format: "wav", filter_markdown: true }) });
    if (!response.ok || !response.body) throw new Error("DeepSeek could not synthesize this text.");
    const reader = response.body.getReader();
    const chunks: Buffer[] = [];
    let bytes = 0;
    try {
      for (;;) {
        const next = await reader.read();
        if (next.done) break;
        bytes += next.value.byteLength;
        if (bytes > playbackLimit) { await reader.cancel(); throw new Error("The speech response is too large."); }
        chunks.push(Buffer.from(next.value));
      }
    } finally { reader.releaseLock(); }
    const result = Buffer.concat(chunks);
    if (result.byteLength < 44 || result.toString("ascii", 0, 4) !== "RIFF" || result.toString("ascii", 8, 12) !== "WAVE") {
      throw new Error("DeepSeek returned invalid speech audio.");
    }
    return { kind: "speak", bytes: Uint8Array.from(result) };
  }
  if (!source) throw new Error("Select a file first.");
  const { blob, name } = await mediaSource(source, request.kind === "ocr" ? imageLimit : audioLimit);
  const form = new FormData();
  if (request.kind === "ocr") form.append("purpose", "text_recognition");
  form.append("file", blob, name);
  const response = await transport(origin + (request.kind === "ocr" ? "ocr" : "asr"), {
    method: "POST", redirect: "error", signal, headers, body: form,
  });
  if (!response.ok) throw new Error("DeepSeek could not process the selected file.");
  const value: unknown = await response.json();
  if (request.kind === "ocr") {
    const result = ocrResult.safeParse(value);
    if (!result.success) throw new Error("DeepSeek could not finish text recognition.");
    const text = result.data.pages.map(page =>
      `## Page ${page.index + 1}\n\n${page.text}${page.finish_reason === "length" ? "\n\n[Recognition incomplete]" : ""}`).join("\n\n");
    return { kind: "ocr", text, source: name };
  }
  const result = transcript.safeParse(value);
  if (!result.success) throw new Error("DeepSeek returned an invalid transcript.");
  return { kind: "transcribe", text: result.data.text, source: name };
}
