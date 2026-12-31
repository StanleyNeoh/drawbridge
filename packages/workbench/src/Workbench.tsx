import { useEffect, useRef, useState } from "react";

interface Props {
  exportFile(bytes: Uint8Array, name: string): Promise<void>;
}

declare global {
  interface Window {
    drawbridgeStartup?: Props & { root: HTMLElement; failed(error: unknown): void };
  }
}

// Both shells boot the same offline module. Keep the heavy renderer and
// provider code out of server rendering and the native shell's bundle.
export function Workbench({ exportFile }: Props) {
  const root = useRef<HTMLDivElement>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    if (!root.current || window.drawbridgeStartup) return;
    const failed = (reason: unknown) => setError(reason instanceof Error ? reason.message : String(reason));
    window.drawbridgeStartup = { root: root.current, exportFile, failed };
    const entry = document.querySelector<HTMLMetaElement>('meta[name="drawbridge-script"]')?.content;
    const css = document.querySelector<HTMLMetaElement>('meta[name="drawbridge-style"]')?.content;
    if (!entry || !css) {
      failed(new Error("The Workbench assets are missing. Reload to try again."));
      return;
    }
    for (const name of ["katex.min.css", "assistant-ui.css", css]) {
      const style = document.createElement("link");
      style.rel = "stylesheet";
      style.href = "/runtime/" + name;
      document.head.append(style);
    }
    const script = document.createElement("script");
    script.src = "/runtime/" + entry;
    script.type = "module";
    script.onerror = () => failed(new Error("Could not load the workbench. Reload to try again."));
    document.head.append(script);
  }, [exportFile]);
  return error ? <main className="startup-error" role="alert"><h1>Drawbridge couldn’t start</h1>
    <p>{error}</p><button onClick={() => window.location.reload()}>Retry</button></main>
    : <div className="engine-root" ref={root}><p className="startup-progress" role="status">Opening Drawbridge…</p></div>;
}
