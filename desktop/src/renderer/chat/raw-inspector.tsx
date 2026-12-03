import { createRoot } from "react-dom/client";
import { JsonView, collapseAllNested, darkStyles, defaultStyles } from "react-json-view-lite";
import "react-json-view-lite/dist/index.css";
import type { ChatRequestSnapshot } from "../../shared/forest-contracts";
import { button, element } from "../workbench/elements";

function parseJson(source: string): unknown {
  try { return JSON.parse(source); }
  catch { return undefined; }
}

function RawPayload({ source, packet }: { source: string; packet: unknown }) {
  if (packet === null || typeof packet !== "object") return <pre>{source}</pre>;
  const style = document.documentElement.dataset.theme === "dark" ? darkStyles : defaultStyles;
  return <>
    <JsonView data={packet} style={style} shouldExpandNode={collapseAllNested} aria-label="Payload JSON" />
    <details>
      <summary>JSON source</summary>
      <pre>{source}</pre>
    </details>
  </>;
}

export function inspectRaw(root: HTMLElement, requests: ChatRequestSnapshot[], response: boolean, fallback?: string) {
  const entries = response ? requests.filter(request => request.response !== undefined) : requests;
  const title = response ? "Raw response" : "Raw request";
  const dialog = element("dialog", "wb-note-dialog wb-request-dialog");
  dialog.setAttribute("aria-label", title);
  const heading = element("h2", "wb-bar-title", title);
  const requestNumber = element("select");
  requestNumber.setAttribute("aria-label", response ? "Response" : "Request");
  for (let i = 0; i < entries.length; i++) {
    const purpose = entries[i].purpose;
    const label = purpose === "hosted-answer" ? " · Hosted answer" : purpose === "local-citations" ? " · Local citations"
      : purpose === "citation-clarification" ? " · Citation clarification" : "";
    requestNumber.add(new Option((response ? "Response " : "Request ") + (i + 1) + label, String(i)));
  }
  const hosted = entries.findLastIndex(entry => entry.purpose === "hosted-answer");
  requestNumber.selectedIndex = hosted < 0 ? entries.length - 1 : hosted;
  const provider = element("p"), payload = element("div", "wb-raw-payload");
  const viewer = createRoot(payload);
  function display() {
    const request = entries[requestNumber.selectedIndex];
    if (!request) {
      provider.textContent = "Saved reply";
      viewer.render(<pre>{fallback ?? ""}</pre>);
      return;
    }
    provider.textContent = request.provider === "mock" ? "Local mock input" : "DeepSeek · POST /" + (request.endpoint ?? "chat/completions");
    const source = response ? request.response! : JSON.stringify(request.body, null, 2);
    viewer.render(<RawPayload key={requestNumber.selectedIndex} source={source} packet={response ? parseJson(source) : request.body} />);
  }
  display();
  requestNumber.addEventListener("change", display);
  dialog.append(heading);
  if (entries.length > 1) dialog.append(requestNumber);
  dialog.append(provider, payload, button("Close", () => dialog.close()));
  root.append(dialog);
  dialog.addEventListener("close", () => {
    viewer.unmount();
    dialog.remove();
  }, { once: true });
  dialog.showModal();
}
