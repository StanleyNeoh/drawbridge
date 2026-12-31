import { Button, Text } from "@fluentui/react-components";
import type { ReactNode } from "react";
import type { MediaRequest } from "../shared/model-media";
import { FormStatus, type FormFeedback } from "./components/fluent/form";
import type { mountFluentSurface } from "./components/fluent/theme";

export type ToolSurface = ReturnType<typeof mountFluentSurface>;
export type ToolView = { dispose(): void; run?(request: MediaRequest): Promise<void> };

export function ToolPage({ title, pending, feedback, children, result }: {
  title: string; pending?: string; feedback?: FormFeedback; children?: ReactNode; result?: ReactNode;
}) {
  return <div className="wb-provider-tool-page">
    <Text as="h2" size={600} weight="semibold">{title}</Text>
    {children}
    <FormStatus pending={pending} feedback={feedback} />
    {result}
  </div>;
}

export function ToolResult({ title, heading = title, children }: { title: string; heading?: string; children: ReactNode }) {
  return <section className="wb-provider-tool-result" aria-label={title}>
    <Text as="h3" size={400} weight="semibold">{heading}</Text>
    {children}
  </section>;
}

export function CancelToolRequest({ onClick }: { onClick(): void }) {
  return <Button type="button" onClick={onClick}>Cancel request</Button>;
}

export function toolError(error: unknown): FormFeedback {
  return { intent: "error", text: error instanceof Error ? error.message : String(error) };
}
