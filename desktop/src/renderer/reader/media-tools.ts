import type { MediaRequest, MediaResult } from "../../shared/model-media";
import { button, element } from "../workbench/elements";

export type MediaApi = {
  run(id: string, request: MediaRequest): Promise<MediaResult | null>;
  cancel(id: string): Promise<void>;
  save(path: string, text: string): Promise<void>;
};

export function mountSpeechPage(page: HTMLElement, api: MediaApi) {
  const text = element("textarea");
  text.rows = 5;
  const transport = element("select");
  for (const [value, title] of [["http", "HTTP"], ["stream", "WebSocket"]]) {
    const option = element("option", undefined, title);
    option.value = value;
    transport.append(option);
  }
  const voice = element("select");
  for (const name of ["stella", "tide"]) {
    const option = element("option", undefined, name);
    option.value = name;
    voice.append(option);
  }
  const speak = button("Generate speech", () => void request.run({ kind: "speak", text: text.value,
    voice: voice.value === "tide" ? "tide" : "stella", mode: transport.value === "stream" ? "stream" : "http" }));
  const audio = element("audio");
  audio.controls = true;
  audio.hidden = true;
  let url: string | undefined;
  const request = mediaRequest(api, speak, (response, status) => {
    if (response.kind !== "speak") return;
    url = URL.createObjectURL(new Blob([Uint8Array.from(response.bytes).buffer], { type: "audio/wav" }));
    audio.src = url;
    audio.hidden = false;
    status.textContent = "Speech ready.";
  }, () => {
    if (url) URL.revokeObjectURL(url);
    url = undefined;
    audio.removeAttribute("src");
    audio.hidden = true;
  });
  page.append(label("Text to read", text), label("Voice", voice), label("Speech transport", transport),
    speak, request.cancel, request.status, audio);
  return request;
}

export function mountTextPage(page: HTMLElement, api: MediaApi, kind: "ocr" | "transcribe") {
  const choose = button(kind === "ocr" ? "Choose document or image for OCR" : "Choose audio to transcribe",
    () => void request.run({ kind }));
  const result = element("textarea");
  result.rows = 8;
  const filename = element("input");
  const exportFields = element("section", "wb-provider-tool-fields");
  exportFields.hidden = true;
  let resultVersion = 0;
  const request = mediaRequest(api, choose, (response, status) => {
    if (response.kind === "speak") return;
    result.value = response.text;
    filename.value = kind === "ocr" ? "Recognized text.md" : "Transcript.md";
    exportFields.hidden = false;
    status.textContent = response.source + " processed.";
  }, () => {
    resultVersion += 1;
    exportFields.hidden = true;
  });
  const save = button("Save as Markdown", async () => {
    const version = resultVersion;
    save.disabled = true;
    try {
      await api.save(filename.value.trim(), result.value);
      if (version === resultVersion) request.status.textContent = "Markdown saved.";
    } catch (error) {
      if (version === resultVersion) request.status.textContent = String(error);
    } finally { save.disabled = false; }
  });
  exportFields.append(label(kind === "ocr" ? "Recognized text" : "Transcribed text", result),
    label("Markdown file path", filename), save);
  page.append(choose, request.cancel, request.status, exportFields);
  return request;
}

function label(title: string, control: HTMLElement) {
  const field = element("label", "wb-provider-tool-fields");
  field.append(element("span", undefined, title), control);
  return field;
}

function mediaRequest(api: MediaApi, submit: HTMLButtonElement,
  render: (response: MediaResult, status: HTMLElement) => void, clear: () => void) {
  const status = element("p");
  status.setAttribute("role", "status");
  const cancel = button("Cancel request", () => reset("Request canceled."));
  let current: string | undefined;
  function updateButtons() {
    submit.disabled = Boolean(current);
    cancel.hidden = !current;
  }
  updateButtons();

  function reset(message = "") {
    const id = current;
    current = undefined;
    if (id) void api.cancel(id).catch(() => {});
    clear();
    status.textContent = message;
    updateButtons();
  }

  async function run(request: MediaRequest) {
    if (current) return;
    reset();
    const id = current = crypto.randomUUID();
    updateButtons();
    status.textContent = "Waiting for DeepSeek…";
    try {
      const response = await api.run(id, request);
      if (current !== id) return;
      if (!response) { status.textContent = "No file selected."; return; }
      render(response, status);
    } catch (error) {
      if (current === id) status.textContent = error instanceof Error ? error.message : String(error);
    } finally {
      if (current === id) { current = undefined; updateButtons(); }
    }
  }
  return { status, cancel, run, dispose: reset };
}
