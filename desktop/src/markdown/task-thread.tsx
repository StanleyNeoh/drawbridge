import { ComposerPrimitive, MessagePrimitive, ThreadPrimitive, type ThreadMessageLike } from "@assistant-ui/react";
import { mountAssistantThread } from "../workbench/assistant-thread";

interface TaskSnapshot {
  excerpt: string;
  messages: readonly ThreadMessageLike[];
  isRunning: boolean;
  refining: boolean;
}

export function mountTaskThread(container: HTMLElement, onSend: (text: string) => Promise<boolean | void>, onCancel: () => Promise<void>) {
  const thread = mountAssistantThread(container);
  const inputId = "edit-request-" + crypto.randomUUID();
  const hintId = inputId + "-hint";

  return {
    render({ excerpt, messages, isRunning, refining }: TaskSnapshot) {
      thread.render({
        className: "md-assistant-thread",
        messages,
        isRunning,
        onSend,
        onCancel,
        children: <>
          <ThreadPrimitive.Viewport className="md-task-thread">
            <figure className="md-context">
              <figcaption>Selected text</figcaption>
              <blockquote>{excerpt}</blockquote>
            </figure>
            <ol className="md-turns" aria-label="Task conversation" aria-live="polite">
              <ThreadPrimitive.Messages>
                {({ message }) => message.role === "assistant" && message.metadata.isOptimistic ? null : (
                  <MessagePrimitive.Root asChild>
                    <li>
                      <strong>{message.role === "user" ? "You" : "Drawbridge"}</strong>
                      <p><MessagePrimitive.Parts /></p>
                    </li>
                  </MessagePrimitive.Root>
                )}
              </ThreadPrimitive.Messages>
            </ol>
          </ThreadPrimitive.Viewport>
          <ComposerPrimitive.Root className="md-composer">
            <label htmlFor={inputId}>{refining ? "Refine the edits" : "Edit request"}</label>
            <ComposerPrimitive.Input id={inputId} aria-describedby={hintId} asChild submitMode="ctrlEnter"
              cancelOnEscape={false} placeholder="Describe edits anywhere in this file">
              <textarea rows={3} />
            </ComposerPrimitive.Input>
            <div className="md-composer-actions">
              <ComposerPrimitive.Send className="md-send">{refining ? "Refine" : "Send"}</ComposerPrimitive.Send>
              {isRunning ? <ComposerPrimitive.Cancel className="md-cancel">Cancel request</ComposerPrimitive.Cancel> : null}
            </div>
            <div className="md-hint" id={hintId}>Ctrl+Enter to send</div>
          </ComposerPrimitive.Root>
        </>,
      });
    },
    focus() { container.querySelector("textarea")?.focus(); },
    cancelFocused() { return document.activeElement === container.querySelector(".md-cancel"); },
    dispose: thread.dispose,
  };
}
