import { expect, test } from "bun:test";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { modelSettings } from "../src/host/model";
import { runDeepSeekMedia, streamedSpeech } from "../src/providers/deepseek-media";
import { MockProvider } from "../src/providers/mock-provider";

const key = "media-test-credential";
const storage = { isEncryptionAvailable: () => true, encryptString: () => Buffer.from("encrypted"), decryptString: () => key };

class FixtureSocket extends EventTarget {
  binaryType = "blob";
  constructor(private readonly sendFrame: (text: string) => void = () => {}) { super(); }
  send(text: string) { this.sendFrame(text); }
  close() {}
}

test("Provider traffic captures OCR and transcription inputs and HTTP speech outputs in their originating Forest", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "drawbridge-media-traffic-"));
  try {
    const audio = Buffer.alloc(44);
    audio.write("RIFF");
    audio.write("WAVE", 8);
    const source = path.join(root, "recording.wav");
    await writeFile(source, audio);
    const host = modelSettings(root, new MockProvider(), storage, async url => {
      if (url.endsWith("/ocr")) return Response.json({ error: key }, { status: 429 });
      if (url.endsWith("/asr")) return Response.json({ text: "Transcript", request_id: "asr-1" });
      return new Response(audio, { headers: { "Content-Type": "audio/wav" } });
    });
    host.configure("deepseek-flash", key);
    const { revision } = host.filesAccount();
    const signal = new AbortController().signal;
    await expect(host.media(revision, { kind: "ocr" }, signal, { name: "crop.png", bytes: Uint8Array.of(1, 2, 3) }, root))
      .rejects.toThrow("could not process");
    const transcript = await host.media(revision, { kind: "transcribe" }, signal, { path: source }, root);
    expect(transcript).toEqual({ kind: "transcribe", text: "Transcript", source: "recording.wav" });
    const speech = await host.media(revision, { kind: "speak", mode: "http", voice: "stella", text: "Read this" }, signal, undefined, root);

    expect(await host.history.list()).toEqual([]);
    const calls = await Promise.all((await host.history.list(root)).map(({ id }) => host.history.read(id, root)));
    expect(calls).toHaveLength(3);
    expect(calls.find(call => call?.feature === "OCR")).toMatchObject({
      status: "failed", scope: "forest",
      request: { body: { kind: "form", parts: [{ name: "purpose", value: "text_recognition" },
        { name: "file", value: { kind: "binary", filename: "crop.png", bytes: 3, base64: "AQID" } }] } },
      response: { status: 429, body: { kind: "json", data: { error: "[redacted]" } } },
    });
    expect(calls.find(call => call?.feature === "Transcription")).toMatchObject({
      status: "completed", providerRequestId: "asr-1",
      request: { body: { kind: "form", parts: [{ name: "file", value: { filename: "recording.wav", bytes: 44 } }] } },
    });
    expect(calls.find(call => call?.feature === "Text to speech")).toMatchObject({
      status: "completed",
      response: { body: { kind: "binary", filename: "speech.wav", mediaType: "audio/wav", bytes: 44, base64: audio.toString("base64") } },
    });
    expect(JSON.stringify(calls)).not.toMatch(/media-test-credential|authorization/i);
    await host.history.clear(root);
    expect(await host.history.list(root)).toEqual([]);
    for (const call of calls) expect(await host.history.read(call!.id, root)).toBeUndefined();
    expect(await readFile(source)).toEqual(audio);
    expect(speech).toEqual({ kind: "speak", bytes: Uint8Array.from(audio) });
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("recognizes crops and transcribes a selected audio file with the expected multipart fields", async () => {
  const signal = new AbortController().signal;
  const source = { name: "crop.png", bytes: new Uint8Array([1, 2, 3]) };
  const ocr = await runDeepSeekMedia(async (url, init) => {
    expect(url).toBe("https://api.deepseek.com/v1/tools/ocr");
    expect(new Headers(init.headers).get("Authorization")).toBe("Bearer test-key");
    expect([...(init.body as FormData).keys()]).toEqual(["purpose", "file"]);
    return Response.json({ object: "ocr.result", pages: [{ index: 0, text: "Recognized", finish_reason: "length" }] });
  }, "test-key", signal, { kind: "ocr" }, source);
  expect(ocr).toEqual({ kind: "ocr", text: "## Page 1\n\nRecognized\n\n[Recognition incomplete]", source: "crop.png" });
  const asr = await runDeepSeekMedia(async (url, init) => {
    expect(url).toBe("https://api.deepseek.com/v1/tools/asr");
    expect([...(init.body as FormData).keys()]).toEqual(["file"]);
    return Response.json({ request_id: "asr-1", text: "Transcript" });
  }, "test-key", signal, { kind: "transcribe" }, { ...source, name: "audio.wav" });
  expect(asr).toEqual({ kind: "transcribe", text: "Transcript", source: "audio.wav" });
});

test("streams text messages and packages received audio after the completion event", async () => {
  const frames: unknown[] = [];
  const socket = new FixtureSocket(text => frames.push(JSON.parse(text)));
  const result = streamedSpeech("test-key", "Read this", "tide", new AbortController().signal, (url, protocols) => {
    expect(url.href).toBe("wss://api.deepseek.com/v1/tools/tts?voice_id=tide&format=pcm");
    expect(protocols).toEqual(["tts", "bearer.test-key"]);
    return socket as unknown as WebSocket;
  });
  socket.dispatchEvent(new Event("open"));
  socket.dispatchEvent(new MessageEvent("message", { data: new Uint8Array([0, 0]).buffer }));
  socket.dispatchEvent(new MessageEvent("message", { data: JSON.stringify({ event: "finish", code: "success" }) }));
  const audio = await result;
  expect(frames).toEqual([{ event: "text", text: "Read this" }, { event: "finish_text" }]);
  expect(Buffer.from(audio).toString("ascii", 0, 4)).toBe("RIFF");
  const http = await runDeepSeekMedia(async (url, request) => {
    expect(url).toBe("https://api.deepseek.com/v1/tools/tts");
    expect(JSON.parse(String(request.body))).toEqual({ text: "Read this", voice_id: "stella", format: "wav", filter_markdown: true });
    return new Response(Buffer.from(audio));
  }, "test-key", new AbortController().signal, { kind: "speak", text: "Read this", voice: "stella", mode: "http" });
  expect(http).toEqual({ kind: "speak", bytes: audio });
});

test("streamed speech captures provider frames and downloadable PCM even when canceled", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "drawbridge-speech-traffic-"));
  try {
    const sockets: FixtureSocket[] = [];
    const host = modelSettings(root, new MockProvider(), storage, async () => {
      throw new Error("Streamed speech should not use HTTP fetch");
    }, undefined, (url: URL, protocols: string[]) => {
      expect(url.href).toBe("wss://api.deepseek.com/v1/tools/tts?voice_id=tide&format=pcm");
      expect(protocols).toEqual(["tts", "bearer." + key]);
      const socket = new FixtureSocket();
      sockets.push(socket);
      return socket as unknown as WebSocket;
    });
    host.configure("deepseek-flash", key);
    const { revision } = host.filesAccount();
    const request = { kind: "speak", text: "Read this", voice: "tide", mode: "stream" } as const;
    const cancel = new AbortController();
    const canceled = host.media(revision, request, cancel.signal, undefined, root);
    sockets[0].dispatchEvent(new Event("open"));
    sockets[0].dispatchEvent(new MessageEvent("message", { data: JSON.stringify({ event: "start", request_id: "tts-1", token: key }) }));
    sockets[0].dispatchEvent(new MessageEvent("message", { data: Uint8Array.of(4, 5).buffer }));
    cancel.abort();
    await expect(canceled).rejects.toThrow("canceled");

    const speech = host.media(revision, request, new AbortController().signal);
    sockets[1].dispatchEvent(new Event("open"));
    sockets[1].dispatchEvent(new MessageEvent("message", { data: Uint8Array.of(6, 7).buffer }));
    sockets[1].dispatchEvent(new MessageEvent("message", { data: JSON.stringify({ event: "finish", code: "success" }) }));
    expect(await speech).toMatchObject({ kind: "speak", bytes: expect.any(Uint8Array) });

    const [forestCall] = await host.history.list(root);
    const [appCall] = await host.history.list();
    expect(forestCall).toMatchObject({ status: "canceled", feature: "Text to speech", scope: "forest", transport: "websocket" });
    expect(appCall).toMatchObject({ status: "completed", feature: "Text to speech", scope: "app", transport: "websocket" });
    const entry = await host.history.read(forestCall.id, root);
    expect(entry).toMatchObject({
      providerRequestId: "tts-1",
      request: { body: { kind: "json", data: { protocols: ["tts"], frames: [
        { kind: "json", data: { event: "text", text: "Read this" } },
        { kind: "json", data: { event: "finish_text" } },
      ] } } },
      response: {
        partial: true,
        frames: [
          { kind: "json", data: { event: "start", request_id: "tts-1", token: "[redacted]" } },
          { kind: "binary", offset: 0, bytes: 2 },
        ],
        body: { kind: "binary", filename: "speech.pcm", bytes: 2, base64: "BAU=" },
      },
    });
    expect(JSON.stringify(entry)).not.toMatch(/media-test-credential|bearer\./i);
  } finally { await rm(root, { recursive: true, force: true }); }
});
