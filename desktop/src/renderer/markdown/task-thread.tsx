import type { ThreadMessageLike } from "@assistant-ui/react";
import { Thread, type ThreadComponents } from "@/renderer/components/thread.aui";
import { mountAssistantThread } from "../chat/assistant-thread";

interface TaskSnapshot {
  excerpt: string;
  messages: readonly ThreadMessageLike[];
  isRunning: boolean;
  refining: boolean;
}

const taskThreadComponents: ThreadComponents = {
  Welcome: () => null,
  ComposerExtra: () => <span className="md-task-hint">Ctrl+Enter to send</span>,
};

export function mountTaskThread(container: HTMLElement, onSend: (text: string) => Promise<boolean | void>, onCancel: () => Promise<void>) {
  const thread = mountAssistantThread(container);

  return {
    render({ excerpt, messages, isRunning, refining }: TaskSnapshot) {
      thread.render({
        messages,
        isRunning,
        onSend,
        onCancel,
        children: <Thread autoFocus={false} components={taskThreadComponents} messagesLabel="Task conversation"
          viewport={{ turnAnchor: "bottom" }}
          header={<figure className="md-context">
            <figcaption>Selected text</figcaption>
            <blockquote>{excerpt}</blockquote>
          </figure>}
          composer={{
            input: {
              "aria-label": refining ? "Refine the edits" : "Edit request",
              placeholder: "Describe edits anywhere in this file",
              submitMode: "ctrlEnter",
              cancelOnEscape: false,
              enterKeyHint: "enter",
            },
            sendLabel: refining ? "Refine" : "Send",
            cancelLabel: "Cancel request",
          }} />,
      });
    },
    focus() { container.querySelector("textarea")?.focus(); },
    cancelFocused() { return document.activeElement === container.querySelector(".aui-composer-cancel"); },
    dispose: thread.dispose,
  };
}
