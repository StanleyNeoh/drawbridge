export type ConfirmPublication = (proposal: {
  action: "create" | "ocr" | "extract";
  target: string;
  content: string;
}, signal: AbortSignal) => Promise<boolean>;
