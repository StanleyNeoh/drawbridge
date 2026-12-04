import type { MediaRequest, MediaResult } from "../../shared/model-media";
import { button, element } from "../workbench/elements";
import { workbenchPanel } from "../workbench/workbench-panel";

type MediaApi = {
  run(id: string, request: MediaRequest): Promise<MediaResult | null>;
  cancel(id: string): Promise<void>;
  save(path: string, text: string): Promise<void>;
};

export function mediaTools(workspace: HTMLElement, api: MediaApi) {
  const panel = workbenchPanel(workspace, { title: "Document and speech tools", placement: "right", onClose() { reset(); } });
  const form = element("div", "wb-tool-panel");
  const text = element("textarea");
  text.rows = 5;
  text.setAttribute("aria-label", "Text to read");
  const transport = element("select");
  transport.setAttribute("aria-label", "Speech transport");
  for (const [value, title] of [["http", "HTTP"], ["stream", "WebSocket"]]) {
    const option = element("option", undefined, title);
    option.value = value;
    transport.append(option);
  }
  const voice = element("select");
  voice.setAttribute("aria-label", "Voice");
  for (const name of ["stella", "tide"]) {
    const option = element("option", undefined, name);
    option.value = name;
    voice.append(option);
  }
  const status = element("p");
  status.setAttribute("role", "status");
  const recognize = button("Choose document or image for OCR", () => void run({ kind: "ocr" }));
  const transcribe = button("Choose audio to transcribe", () => void run({ kind: "transcribe" }));
  const speak = button("Generate speech", () => void run({ kind: "speak", text: text.value,
    voice: voice.value === "tide" ? "tide" : "stella", mode: transport.value === "stream" ? "stream" : "http" }));
  const cancel = button("Cancel request", () => { reset("Request canceled."); });
  const audio = element("audio");
  audio.controls = true;
  audio.hidden = true;
  const result = element("textarea");
  result.setAttribute("aria-label", "Recognized text");
  result.rows = 8;
  const filename = element("input");
  filename.setAttribute("aria-label", "Markdown file path");
  filename.value = "Transcript.md";
  const save = button("Save as Markdown", async () => {
    try {
      await api.save(filename.value.trim(), result.value);
      status.textContent = "Markdown saved.";
    } catch (error) { status.textContent = String(error); }
  });
  const exportFields = element("section");
  exportFields.hidden = true;
  exportFields.append(result, filename, save);
  form.append(recognize, transcribe, element("h3", undefined, "Text to speech"), text, voice, transport, speak, cancel, status, audio, exportFields);
  panel.content.append(form);
  let current: string | undefined;
  let url: string | undefined;
  const busy = () => {
    recognize.disabled = transcribe.disabled = speak.disabled = !!current;
    cancel.disabled = !current;
  };
  busy();

  function reset(message = "") {
    const id = current;
    current = undefined;
    if (id) void api.cancel(id).catch(() => {});
    if (url) URL.revokeObjectURL(url);
    url = undefined;
    audio.removeAttribute("src");
    audio.hidden = exportFields.hidden = true;
    status.textContent = message;
    busy();
  }

  async function run(request: MediaRequest) {
    if (current) return;
    reset();
    const id = current = crypto.randomUUID();
    busy();
    status.textContent = "Waiting for DeepSeek…";
    try {
      const response = await api.run(id, request);
      if (current !== id) return;
      if (!response) { status.textContent = "No file selected."; return; }
      if (response.kind === "speak") {
        url = URL.createObjectURL(new Blob([Uint8Array.from(response.bytes).buffer], { type: "audio/wav" }));
        audio.src = url;
        audio.hidden = false;
        status.textContent = "Speech ready.";
      } else {
        result.value = response.text;
        filename.value = response.kind === "ocr" ? "Recognized text.md" : "Transcript.md";
        exportFields.hidden = false;
        status.textContent = response.source + " processed.";
      }
    } catch (error) {
      if (current === id) status.textContent = error instanceof Error ? error.message : String(error);
    } finally {
      if (current === id) { current = undefined; busy(); }
    }
  }
  return { show(request?: MediaRequest) { panel.show(); if (request) void run(request); } };
}
