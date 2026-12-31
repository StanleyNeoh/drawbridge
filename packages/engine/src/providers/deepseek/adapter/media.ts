import { deepSeekTraffic } from "../protocol/traffic";
import { runDeepSeekMedia, type SpeechSocketConnect } from "../protocol/media";
import type { DeepSeekTransport } from "../protocol/requests";
import type { ProviderAdapters } from "../../../shared/provider";
import type { ProviderTrafficRecorder } from "../../traffic";
import type { ProviderCredentials } from "../../credentials";

export function createProviderMedia(settings: ProviderCredentials, transport: DeepSeekTransport,
  history: ProviderTrafficRecorder, connectSpeech?: SpeechSocketConnect) {
  const { credential } = settings;
  const media: ProviderAdapters["media"]["run"] = (revision, request, signal, source, root, attempt) => {
    const key = credential(revision);
    const active = AbortSignal.any([signal, key.signal, AbortSignal.timeout(180_000)]);
    const feature = request.kind === "ocr" ? "OCR" : request.kind === "transcribe" ? "Transcription" : "Text to speech";
    if (request.kind === "speak" && request.mode === "stream") {
      return history.speechSocket({ root, feature }, key.key, active, (events, signal) =>
        runDeepSeekMedia(transport, key.key, signal, request, source, { connect: connectSpeech, events }));
    }
    const binaryResponse = request.kind === "speak" ? { filename: "speech.wav", mediaType: "audio/wav" } : undefined;
    return history.request(transport, { root, feature, binaryResponse, ...attempt, responseMetadata: deepSeekTraffic }, undefined, ({ transport }) =>
      runDeepSeekMedia(transport, key.key, active, request, source));
  };
  return media;
}
