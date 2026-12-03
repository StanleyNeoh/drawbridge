import { AssistantRuntimeProvider, ThreadPrimitive, useExternalStoreRuntime, type ThreadMessageLike } from "@assistant-ui/react";
import type { ReactNode } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";

interface AssistantThreadProps {
  className: string;
  messages: readonly ThreadMessageLike[];
  isRunning: boolean;
  isSendDisabled?: boolean;
  onSend(text: string): Promise<boolean | void>;
  onCancel?(): Promise<void>;
  children: ReactNode;
}

function AssistantThread({ className, messages, isRunning, isSendDisabled, onSend, onCancel, children }: AssistantThreadProps) {
  const runtime = useExternalStoreRuntime<ThreadMessageLike>({
    messages,
    convertMessage: message => message,
    isRunning,
    isSendDisabled,
    onCancel,
    async onNew(message) {
      const draft = message.content.find(part => part.type === "text")?.text;
      if (!draft?.trim() || await onSend(draft.trim()) !== false) return;

      // Keep any draft the reader started typing while the request was in flight.
      const composer = runtime.thread.composer;
      if (!composer.getState().text) composer.setText(draft);
    },
  });
  return <AssistantRuntimeProvider runtime={runtime}>
    <ThreadPrimitive.Root className={className}>{children}</ThreadPrimitive.Root>
  </AssistantRuntimeProvider>;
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
