import type { DesktopBridge } from "../../shared/desktop-bridge";
import { messageBox } from "../../platform/dialogs";

interface ActiveWork {
  hasActiveJobs(): boolean;
  cancelAll(): Promise<void>;
}

export function workspaceLifecycle(prompt: typeof messageBox) {
  let flush: Parameters<DesktopBridge["onFlush"]>[0] = async () => ({ saved: true, dirtyForms: 0, dirtyQuestions: 0 });
  let closing = false;

  const onFlush: DesktopBridge["onFlush"] = handler => { flush = handler; };
  const save = async () => (await flush(false)).saved;

  async function confirmDiscard(forms: number, questions = 0, owner?: Document) {
    if (!(forms || questions)) return true;
    const details = [forms && (forms + " unsaved form" + (forms === 1 ? "" : "s")),
      questions && (questions + " unsent question" + (questions === 1 ? "" : "s"))].filter(Boolean).join(" and ");
    return (await prompt({ title: "Discard changes?", message: "You have " + details + ".",
      buttons: ["Keep editing", "Discard"], defaultId: 0, cancelId: 0 }, owner)).response === 1;
  }

  async function beforeSwitch() {
    let retry = false;
    for (;;) {
      const result = await flush(retry);
      if (result.saved) return confirmDiscard(result.dirtyForms, result.dirtyQuestions);
      const { response } = await prompt({
        title: "Could not save changes", message: "Your changes are still open.",
        detail: "Check the document’s save error, retry the save, or discard unsaved changes.",
        buttons: ["Keep editing", "Retry", "Discard"], defaultId: 0, cancelId: 0,
      });
      if (response !== 1) return response === 2 && confirmDiscard(result.dirtyForms, result.dirtyQuestions);
      retry = true;
    }
  }

  async function requestClose(work: ActiveWork, destroy: () => Promise<void>) {
    if (closing) return false;
    closing = true;
    try {
      if (!await beforeSwitch()) return false;
      if (work.hasActiveJobs() && (await prompt({ title: "Stop running tasks?",
        message: "Closing Drawbridge cancels ongoing requests.", buttons: ["Keep working", "Stop and quit"],
        defaultId: 0, cancelId: 0 })).response !== 1) return false;
      await work.cancelAll();
      await destroy();
      return true;
    } finally { closing = false; }
  }

  return { onFlush, save, confirmDiscard, beforeSwitch, requestClose };
}

export const { onFlush, save, confirmDiscard, beforeSwitch, requestClose } = workspaceLifecycle(messageBox);
