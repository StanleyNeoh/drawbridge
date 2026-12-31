import { useEffect, useRef, useState } from "react";
import type { ForestStorage } from "@drawbridge/core";

interface Props {
  storage: Pick<ForestStorage, "load" | "exportFile">;
}

declare global {
  interface Window {
    drawbridgeStartup?: Props & { root: HTMLElement; failed(error: unknown): void };
  }
}

// Both shells boot the same offline module. Keep the heavy renderer and
// provider code out of server rendering and the native shell's bundle.
export function Workbench({ storage }: Props) {
  const root = useRef<HTMLDivElement>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    if (!root.current || window.drawbridgeStartup) return;
    const failed = (reason: unknown) => setError(reason instanceof Error ? reason.message : String(reason));
    window.drawbridgeStartup = { root: root.current, storage, failed };
    for (const name of ["katex.min", "assistant-ui", "main"]) {
      const style = document.createElement("link");
      style.rel = "stylesheet";
      style.href = "/runtime/" + name + ".css";
      document.head.append(style);
    }
    const script = document.createElement("script");
    script.src = "/runtime/main.js";
    script.type = "module";
    script.onerror = () => failed(new Error("Could not load the workbench. Reload to try again."));
    document.head.append(script);
  }, [storage]);
  return error ? <main className="startup-error" role="alert"><h1>Drawbridge couldn’t start</h1>
    <p>{error}</p><button onClick={() => window.location.reload()}>Retry</button></main>
    : <div className="engine-root" ref={root}><p className="startup-progress" role="status">Opening Drawbridge…</p></div>;
}
