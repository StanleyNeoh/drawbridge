import { connectWorkbench } from "./host/preload";
import { activeRoot, exportLibrary, initializeLibrary } from "./platform/library";
import { messageBox } from "./platform/dialogs";
import { installCloud } from "./platform/cloud-panel";
import { installReports } from "./platform/report-panel";
import { installDiagnostics, record } from "./platform/diagnostics";
import "./platform/shell.css";
import "./platform/cloud.css";
import "./platform/terminal.css";

declare global {
  interface Window {
    drawbridgeStartup?: {
      root: HTMLElement;
      exportFile(bytes: Uint8Array, name: string): Promise<void>;
      failed(error: unknown): void;
    };
  }
}

const startup = window.drawbridgeStartup!;
async function main() {
  installDiagnostics();
  installReports();
  await initializeLibrary();
  await connectWorkbench();
  const { showCheckout } = await import("./renderer/main");
  const button = document.querySelector<HTMLButtonElement>("#export-forest")!;
  button.onclick = async () => {
    const root = activeRoot();
    if (!root) return;
    button.disabled = true;
    try { await exportLibrary(root); record("export", "completed", "export-forest"); }
    catch (error) {
      record("export", "failed", "export-forest", { error });
      await messageBox({ title: "Export failed", message: String(error), buttons: ["Close"] });
    }
    finally { button.disabled = false; }
  };
  const terminal = document.querySelector<HTMLButtonElement>("#terminal")!;
  terminal.onclick = async () => {
    try { (await import("./platform/terminal")).showTerminal(showCheckout); }
    catch (error) { await messageBox({ title: "Could not open the terminal", message: String(error), buttons: ["Close"] }); }
  };
  document.addEventListener("keydown", event => {
    if (event.ctrlKey && event.code === "Backquote" && !event.repeat && !terminal.hidden) {
      event.preventDefault();
      const open = document.querySelector<HTMLDialogElement>("dialog[open]");
      if (open?.classList.contains("db-terminal")) open.close();
      else if (!open) terminal.click();
    }
  });
  installCloud();
  record("launch", "completed", "ready");
}

void main().catch(error => {
  record("launch", "failed", "startup", { error });
  window.dispatchEvent(new Event("drawbridge:crash"));
  console.error(error);
  startup.failed(error);
});
