export type MediaRequest =
  | { kind: "ocr"; screenshotId?: string }
  | { kind: "transcribe" }
  | { kind: "speak"; text: string; voice: "stella" | "tide"; mode: "http" | "stream" };

export type MediaResult =
  | { kind: "ocr" | "transcribe"; text: string; source: string }
  | { kind: "speak"; bytes: Uint8Array };
