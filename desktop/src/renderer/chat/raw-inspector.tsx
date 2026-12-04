import { createRoot } from "react-dom/client";
import type { ChatRequestSnapshot } from "../../shared/forest-contracts";
import { element } from "../workbench/elements";
import { workbenchPanel } from "../workbench/workbench-panel";
import { JsonViewer, TextViewer, parseJson } from "./raw-text";

export function inspectRaw(root: HTMLElement, requests: ChatRequestSnapshot[], response: boolean, fallback?: string) {
  const entries = response ? requests.filter(request => request.response !== undefined) : requests;
  const title = response ? "Raw response" : "Raw request";
  const panel = workbenchPanel(root, { title, className: "wb-request-dialog", onClose: () => viewer.unmount() });
  const requestNumber = element("select");
  requestNumber.setAttribute("aria-label", response ? "Response" : "Request");
  const isWeb = (request: ChatRequestSnapshot) => ["web-tool", "hosted-answer"].includes(request.purpose ?? "");
  const isResolution = (request: ChatRequestSnapshot) =>
    ["citation-resolution", "local-citations", "citation-clarification"].includes(request.purpose ?? "");
  for (let i = 0; i < entries.length; i++) {
    const label = isWeb(entries[i]) ? " · Web tool" : isResolution(entries[i]) ? " · Citation resolution" : "";
    requestNumber.add(new Option((response ? "Response " : "Request ") + (i + 1) + label, String(i)));
  }
  const hosted = entries.findLastIndex(isWeb);
  requestNumber.selectedIndex = hosted < 0 ? entries.length - 1 : hosted;
  const provider = element("p"), payload = element("div", "wb-raw-payload");
  const viewer = createRoot(payload);
  const controls = element("div", "wb-raw-toolbar");
  if (entries.length > 1 || entries.some(entry => isWeb(entry) || isResolution(entry))) controls.append(requestNumber);
  controls.hidden = !controls.childElementCount;
  function display() {
    const request = entries[requestNumber.selectedIndex];
    if (!request) {
      provider.textContent = "Saved reply";
      viewer.render(<TextViewer text={fallback ?? ""} />);
      return;
    }
    provider.textContent = request.provider === "mock" ? "Local mock input" : "DeepSeek · POST /" + (request.endpoint ?? "chat/completions");
    const source = response ? request.response! : JSON.stringify(request.body, null, 2);
    const packet = response ? parseJson(source) : request.body;
    const key = requestNumber.selectedIndex;
    viewer.render(packet === undefined ? <TextViewer key={key} text={source} /> : <JsonViewer key={key} data={packet} source={source} />);
  }
  display();
  requestNumber.addEventListener("change", display);
  panel.content.append(controls, provider, payload);
  panel.show();
  return panel.close;
}
