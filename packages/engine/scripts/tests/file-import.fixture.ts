import "../../src/renderer/configure-zod";
import { initializeToasts } from "../../src/renderer/components/fluent/toasts";
import { forestHost } from "../../src/renderer/forest-host";
import { mountForestWorkbench } from "../../src/renderer/workbench/forest-workbench";
initializeToasts({ focusedWindow: () => "", onWindowFocus() {} });
const session = await window.drawbridge.restoreForest();
if (!session) throw new Error("Missing test Forest");
mountForestWorkbench(document.querySelector<HTMLElement>("#fixture")!, session, forestHost(window.drawbridge, session.sessionId));
