import { AssistantRuntimeProvider, useExternalStoreRuntime, type ThreadMessageLike } from "@assistant-ui/react";
import { useLayoutEffect, useRef, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";

const keepMessage = (message: ThreadMessageLike) => message;

interface AssistantThreadProps {
  messages: readonly ThreadMessageLike[];
  isRunning: boolean;
  isSendDisabled?: boolean;
  initialQuestion?: string;
  onSend(text: string): Promise<boolean | void>;
  onDraftChange(text: string): void;
  onDraftConflict(text: string): void;
  onCancel?(): Promise<void>;
  children: ReactNode;
}

function AssistantThread({ messages, isRunning, isSendDisabled, onSend, onCancel, onDraftChange, onDraftConflict, initialQuestion, children }: AssistantThreadProps) {
  const runtime = useExternalStoreRuntime<ThreadMessageLike>({
    messages,
    convertMessage: keepMessage,
    isRunning,
    isSendDisabled,
    onCancel,
    async onNew(message) {
      const draft = message.content.find(part => part.type === "text")?.text;
      if (!draft?.trim() || await onSend(draft.trim()) !== false) return;

      // Keep any draft the reader started typing while the request was in flight.
      const composer = runtime.thread.composer;
      const next = composer.getState().text;
      if (!next.trim()) composer.setText(draft);
      else if (next !== draft) onDraftConflict(draft);
    },
  });
  useLayoutEffect(() => {
    const composer = runtime.thread.composer;
    const changed = () => onDraftChange(composer.getState().text);
    changed();
    return composer.subscribe(changed);
  }, [runtime, onDraftChange]);
  const initialized = useRef(false);
  useLayoutEffect(() => {
    if (!initialQuestion || initialized.current) return;
    initialized.current = true;
    runtime.thread.composer.setText(initialQuestion);
  }, [runtime, initialQuestion]);
  return <AssistantRuntimeProvider runtime={runtime}>{children}</AssistantRuntimeProvider>;
}

export function mountAssistantThread(container: HTMLElement) {
  const root = createRoot(container);
  return {
    render(props: AssistantThreadProps) {
      // The workbench can navigate to a selected passage in the same call that opens its panel.
      flushSync(() => root.render(<AssistantThread {...props} />));
    },
    dispose() { root.unmount(); },
  };
}
