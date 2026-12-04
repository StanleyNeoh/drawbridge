import { createRoot } from "react-dom/client";
import { JsonView, allExpanded, collapseAllNested, darkStyles, defaultStyles } from "react-json-view-lite";
import "react-json-view-lite/dist/index.css";
import type { ChatRequestSnapshot } from "../../shared/forest-contracts";
import { element, iconButton } from "../workbench/elements";
import { floatingWindow } from "../workbench/floating-window";

function parseJson(source: string): unknown {
  try { return JSON.parse(source); }
  catch { return undefined; }
}

type TreeView = "default" | "expanded" | "collapsed";
const allCollapsed = () => false;
const expandNode = { default: collapseAllNested, expanded: allExpanded, collapsed: allCollapsed };

function RawPayload({ source, packet, treeView }: { source: string; packet: unknown; treeView: TreeView }) {
  if (packet === null || typeof packet !== "object") return <pre>{source}</pre>;
  const style = document.documentElement.dataset.theme === "dark" ? darkStyles : defaultStyles;
  return <>
    <JsonView data={packet} style={style} shouldExpandNode={expandNode[treeView]} aria-label="Payload JSON" />
    <details>
      <summary>JSON source</summary>
      <pre>{source}</pre>
    </details>
  </>;
}

export function inspectRaw(root: HTMLElement, requests: ChatRequestSnapshot[], response: boolean, fallback?: string) {
  const entries = response ? requests.filter(request => request.response !== undefined) : requests;
  const title = response ? "Raw response" : "Raw request";
  const overlay = floatingWindow(root, title, "wb-request-dialog", () => viewer.unmount());
  const { dialog } = overlay;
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
  let treeView: TreeView = "default";
  let version = 0;
  function setTreeView(value: TreeView) {
    treeView = value;
    version++;
    display();
  }
  const expand = iconButton("Expand all", "expand-all", () => setTreeView("expanded"));
  const collapse = iconButton("Collapse all", "collapse-all", () => setTreeView("collapsed"));
  if (entries.length > 1 || entries.some(entry => isWeb(entry) || isResolution(entry))) controls.append(requestNumber);
  controls.append(expand, collapse);
  function display() {
    const request = entries[requestNumber.selectedIndex];
    if (!request) {
      expand.hidden = collapse.hidden = true;
      provider.textContent = "Saved reply";
      viewer.render(<pre>{fallback ?? ""}</pre>);
      return;
    }
    provider.textContent = request.provider === "mock" ? "Local mock input" : "DeepSeek · POST /" + (request.endpoint ?? "chat/completions");
    const source = response ? request.response! : JSON.stringify(request.body, null, 2);
    const packet = response ? parseJson(source) : request.body;
    expand.hidden = collapse.hidden = packet === null || typeof packet !== "object";
    viewer.render(<RawPayload key={version} source={source} packet={packet} treeView={treeView} />);
  }
  display();
  requestNumber.addEventListener("change", () => setTreeView("default"));
  dialog.append(controls, provider, payload);
  overlay.show();
  return () => dialog.close();
}
