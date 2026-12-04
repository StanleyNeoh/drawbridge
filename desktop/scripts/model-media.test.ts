import { expect, test } from "bun:test";
import { runDeepSeekMedia, streamedSpeech } from "../src/providers/deepseek-media";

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
  class FixtureSocket extends EventTarget {
    binaryType = "blob";
    send(text: string) { frames.push(JSON.parse(text)); }
    close() {}
  }
  const socket = new FixtureSocket();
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
