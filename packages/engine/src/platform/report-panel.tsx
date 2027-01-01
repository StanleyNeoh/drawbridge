import { createRoot } from "react-dom/client";
import { useState } from "react";
import { clearLog, snapshot } from "./diagnostics";
import { cloudJSON } from "./cloud";
import { element, sheet } from "./dialogs";
import { native } from "./runtime";

function Diagnostics() {
  const [history, refresh] = useState(() => snapshot("", 300));
  const [summary, describe] = useState("");
  const [review, preview] = useState(false);
  const [sending, busy] = useState(false);
  const [message, show] = useState("");
  const [include, setInclude] = useState(true);
  const payload = { ...history, entries: include ? history.entries.slice(-100) : [], summary };
  const displayed = JSON.stringify(review ? payload : history, null, 2);
  async function submit() {
    busy(true);
    try {
      const result = await cloudJSON<{ id: string }>("reports", "POST", payload, true);
      show("Report sent. Reference " + result.id);
      preview(false);
      describe("");
    } catch (error) { show(error instanceof Error ? error.message : "The report could not be sent."); }
    finally { busy(false); }
  }
  async function copy() {
    try { await navigator.clipboard.writeText(displayed); show("Copied diagnostic history."); }
    catch { show("Clipboard unavailable. Select and copy the report text."); preview(true); }
  }
  function download() {
    const url = URL.createObjectURL(new Blob([displayed], { type: "application/json" }));
    const link = element("a");
    link.href = url;
    link.download = "drawbridge-diagnostics.json";
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }
  return <>
    <p>Version {history.version} · {history.platform} · The latest 300 operations stay on this device. Diagnostic history excludes file paths, prompts and API keys.</p>
    {!review ? <>
      <div className="db-row">
        <button onClick={() => refresh(snapshot("", 300))}>Refresh</button>
        <button onClick={() => void copy()}>Copy log</button>
        {!native && <button onClick={download}>Export log</button>}
        <button onClick={() => { clearLog(); refresh(snapshot()); show("Local history cleared."); }}>Clear log</button>
      </div>
      <div className="db-log" tabIndex={0}>
        {!history.entries.length ? <p>No operations recorded.</p> : <table>
          <thead><tr><th>Time</th><th>Operation</th><th>Result</th><th>Time taken</th></tr></thead>
          <tbody>{[...history.entries].reverse().map((item, i) => <tr key={i}>
            <td title={new Date(item.at).toISOString()}>{new Date(item.at).toLocaleTimeString()}</td>
            <td>{item.action}</td>
            <td className={item.outcome === "failed" ? "db-alert" : ""}>{item.outcome}
              {item.code && <div>{item.code}</div>}
              {item.frames?.map((value, j) => <small key={j}>{value}</small>)}
            </td>
            <td>{item.duration === undefined ? "–" : item.duration + " ms"}</td>
          </tr>)}</tbody>
        </table>}
      </div>
      <footer><button className="primary" onClick={() => { show(""); preview(true); }}>Review crash report</button></footer>
    </> : <>
      <label className="db-description">What happened? (optional)
        <textarea rows={3} maxLength={1500} value={summary} disabled={sending} onChange={e => describe(e.currentTarget.value)}
          placeholder="Include steps to reproduce the issue. Leave out personal data and secrets." />
      </label>
      <label className="db-report-include"><input type="checkbox" checked={include} disabled={sending}
        onChange={e => setInclude(e.currentTarget.checked)} />Include the last 100 operations</label>
      <p>Only the report below will be sent to Drawbridge. Reports are kept for up to 90 days. Sending once leaves your usage settings unchanged.</p>
      <pre className="db-log" tabIndex={0}>{displayed}</pre>
      <footer>
        <button disabled={sending} onClick={() => { preview(false); show(""); }}>Back</button>
        <button onClick={() => void copy()}>Copy report</button>
        <button className="primary" disabled={sending || (!summary.trim() && !payload.entries.length)} onClick={() => void submit()}>
          {sending ? "Sending…" : "Send report"}
        </button>
      </footer>
    </>}
    <p role="status">{message}</p>
  </>;
}

export function installReports() {
  function show() {
    document.getElementById("db-crash")?.remove();
    if (document.querySelector(".db-diagnostics")) return;
    const modal = sheet("Diagnostics", "db-diagnostics");
    const holder = element("div");
    modal.append(holder);
    const root = createRoot(holder);
    root.render(<Diagnostics />);
    modal.addEventListener("close", () => root.unmount(), { once: true });
    modal.showModal();
  }
  window.addEventListener("drawbridge:diagnostics", show);
  window.addEventListener("drawbridge:crash", () => {
    if (document.getElementById("db-crash")) return;
    const banner = element("aside", "", "db-sheet db-row");
    banner.id = "db-crash";
    banner.role = "alert";
    const inspect = element("button", "Review diagnostics");
    inspect.onclick = show;
    const dismiss = element("button", "Dismiss");
    dismiss.onclick = () => banner.remove();
    banner.append("An unexpected error occurred.", inspect, dismiss);
    document.body.append(banner);
  });
}
