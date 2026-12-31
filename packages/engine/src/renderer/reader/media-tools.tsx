import { Button, Field, Input, Select, Text, Textarea } from "@fluentui/react-components";
import type { MediaRequest, MediaResult } from "../../shared/model-media";
import { FormActions, FormStatus, TaskForm, type FormFeedback } from "../components/fluent/form";
import { CancelToolRequest, ToolPage, ToolResult, toolError, type ToolSurface } from "../provider-tool-page";

export type MediaApi = {
  run(id: string, request: MediaRequest): Promise<MediaResult | null>;
  cancel(id: string): Promise<void>;
  save(path: string, text: string): Promise<void>;
};

export function mountSpeechPage(surface: ToolSurface, api: MediaApi) {
  let text = "";
  let voice: "stella" | "tide" = "stella";
  let mode: "http" | "stream" = "http";
  let url: string | undefined;
  const request = mediaRequest(api, render, response => {
    if (response.kind !== "speak") return;
    url = URL.createObjectURL(new Blob([Uint8Array.from(response.bytes).buffer], { type: "audio/wav" }));
    return "Speech ready.";
  }, () => {
    if (url) URL.revokeObjectURL(url);
    url = undefined;
  });

  function render() {
    surface.render(<ToolPage title="Text to speech" pending={request.pending} feedback={request.feedback}
      result={url ? <ToolResult title="Generated audio">
        <audio controls src={url} aria-label="Generated speech" />
      </ToolResult> : undefined}>
      <TaskForm pending={!!request.pending} onSubmit={event => {
        event.preventDefault();
        void request.run({ kind: "speak", text, voice, mode });
      }}>
        <Field label="Text to read" required>
          <Textarea rows={5} resize="vertical" value={text} onChange={(_, data) => { text = data.value; render(); }} />
        </Field>
        <div className="wb-provider-tool-options">
          <Field label="Voice">
            <Select value={voice} onChange={(_, data) => { voice = data.value === "tide" ? "tide" : "stella"; render(); }}>
              <option value="stella">stella</option>
              <option value="tide">tide</option>
            </Select>
          </Field>
          <Field label="Speech transport">
            <Select value={mode} onChange={(_, data) => { mode = data.value === "stream" ? "stream" : "http"; render(); }}>
              <option value="http">HTTP</option>
              <option value="stream">WebSocket</option>
            </Select>
          </Field>
        </div>
        <FormActions>
          <Button appearance="primary" type="submit" disabled={!!request.pending}>Generate speech</Button>
          {request.pending ? <CancelToolRequest onClick={request.cancel} /> : undefined}
        </FormActions>
      </TaskForm>
    </ToolPage>);
  }

  render();
  return request;
}

export function mountTextPage(surface: ToolSurface, api: MediaApi, kind: "ocr" | "transcribe") {
  const ocr = kind === "ocr";
  const title = ocr ? "OCR" : "Audio transcription";
  const resultLabel = ocr ? "Recognized text" : "Transcribed text";
  let result: { text: string; filename: string } | undefined;
  let saving = false;
  let saveFeedback: FormFeedback | undefined;
  const request = mediaRequest(api, render, response => {
    if (response.kind === "speak") return;
    result = { text: response.text, filename: ocr ? "Recognized text.md" : "Transcript.md" };
    return response.source + " processed.";
  }, () => {
    result = undefined;
    saveFeedback = undefined;
  });

  async function save() {
    if (!result || saving) return;
    const exporting = result;
    saving = true;
    saveFeedback = undefined;
    render();
    try {
      await api.save(exporting.filename.trim(), exporting.text);
      if (result === exporting) saveFeedback = { intent: "success", text: "Markdown saved." };
    } catch (error) {
      if (result === exporting) saveFeedback = toolError(error);
    } finally {
      saving = false;
      if (!request.closed) render();
    }
  }

  function render() {
    const output = result;
    surface.render(<ToolPage title={title} pending={request.pending} feedback={request.feedback}
      result={output ? <ToolResult title={title + " result"} heading="Result">
        <TaskForm pending={saving} onSubmit={event => { event.preventDefault(); void save(); }}>
          <Field label={resultLabel}>
            <Textarea rows={8} resize="vertical" value={output.text}
              onChange={(_, data) => { output.text = data.value; render(); }} />
          </Field>
          <Field label="Markdown file path" required hint="Enter a path relative to the Forest root.">
            <Input value={output.filename} onChange={(_, data) => { output.filename = data.value; render(); }} />
          </Field>
          <FormActions>
            <Button appearance="primary" type="submit" disabled={saving}>Save as Markdown</Button>
          </FormActions>
          <FormStatus pending={saving ? "Saving Markdown…" : undefined} feedback={saveFeedback} />
        </TaskForm>
      </ToolResult> : undefined}>
      <Text>{ocr ? "Extract text from a document or image." : "Convert a local audio file to text."}</Text>
      <FormActions>
        <Button appearance="primary" disabled={!!request.pending} onClick={() => void request.run({ kind })}>
          {ocr ? "Choose document or image for OCR" : "Choose audio to transcribe"}
        </Button>
        {request.pending ? <CancelToolRequest onClick={request.cancel} /> : undefined}
      </FormActions>
    </ToolPage>);
  }

  render();
  return request;
}

function mediaRequest(api: MediaApi, render: () => void, receive: (result: MediaResult) => string | undefined, clear: () => void) {
  let current: string | undefined;
  let feedback: FormFeedback | undefined;
  let closed = false;

  function reset() {
    const id = current;
    current = undefined;
    clear();
    if (id) void api.cancel(id).catch(() => undefined);
  }

  async function run(request: MediaRequest) {
    if (current || closed) return;
    reset();
    const id = current = crypto.randomUUID();
    feedback = undefined;
    render();
    try {
      const response = await api.run(id, request);
      if (current !== id) return;
      const message = response ? receive(response) : "No file selected.";
      if (message) feedback = { text: message, intent: response ? "success" : "info" };
    } catch (error) {
      if (current === id) feedback = toolError(error);
    } finally {
      if (current === id) {
        current = undefined;
        render();
      }
    }
  }

  return {
    get pending() { return current ? "Waiting for the Provider…" : undefined; },
    get feedback() { return feedback; },
    get closed() { return closed; },
    run,
    cancel() {
      reset();
      feedback = { text: "Request canceled.", intent: "info" };
      render();
    },
    dispose() { closed = true; reset(); },
  };
}
