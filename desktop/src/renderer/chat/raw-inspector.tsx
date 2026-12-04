import { createRoot } from "react-dom/client";
import { allExpanded, collapseAllNested } from "react-json-view-lite";
import "react-json-view-lite/dist/index.css";
import type { ChatRequestSnapshot } from "../../shared/forest-contracts";
import { element, iconButton } from "../workbench/elements";
import { workbenchPanel } from "../workbench/workbench-panel";
import { InspectableJson, RawText } from "./raw-text";

function parseJson(source: string): unknown {
  try { return JSON.parse(source); }
  catch { return undefined; }
}

type TreeView = "default" | "expanded" | "collapsed";
const allCollapsed = () => false;
const expandNode = { default: collapseAllNested, expanded: allExpanded, collapsed: allCollapsed };

function RawPayload({ source, packet, treeView, treeVersion }: { source: string; packet: unknown; treeView: TreeView; treeVersion: number }) {
  if (packet === undefined || typeof packet === "string") return <RawText text={packet ?? source} source={source} />;
  if (packet === null || typeof packet !== "object") return <pre>{source}</pre>;
  return <>
    <InspectableJson key={treeVersion} data={packet} shouldExpandNode={expandNode[treeView]} />
    <details>
      <summary>JSON source</summary>
      <pre>{source}</pre>
    </details>
  </>;
}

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
  let treeView: TreeView = "default";
  let version = 0;
  function setTreeView(value: TreeView) {
    treeView = value;
    version++;
    display();
  }
  const expand = iconButton("Expand all", "expand-all", () => setTreeView("expanded"));
  const collapse = iconButton("Collapse all", "collapse-all", () => setTreeView("collapsed"));
  const copyStatus = element("output", "wb-raw-copy-status");
  copyStatus.setAttribute("role", "status");
  let copySource: string | undefined;
  const copy = iconButton("Copy JSON source", "copy", () => {
    const source = copySource;
    if (source === undefined) return;
    const clipboard = payload.ownerDocument.defaultView?.navigator.clipboard;
    if (!clipboard) { copyStatus.value = "Clipboard unavailable."; return; }
    void clipboard.writeText(source).then(
      () => { if (copySource === source) copyStatus.value = "Copied."; },
      () => { if (copySource === source) copyStatus.value = "Could not copy JSON."; },
    );
  });
  if (entries.length > 1 || entries.some(entry => isWeb(entry) || isResolution(entry))) controls.append(requestNumber);
  controls.append(expand, collapse, copy, copyStatus);
  function display() {
    const request = entries[requestNumber.selectedIndex];
    copyStatus.value = "";
    if (!request) {
      expand.hidden = collapse.hidden = copy.hidden = true;
      copySource = undefined;
      provider.textContent = "Saved reply";
      viewer.render(<RawText text={fallback ?? ""} />);
      return;
    }
    provider.textContent = request.provider === "mock" ? "Local mock input" : "DeepSeek · POST /" + (request.endpoint ?? "chat/completions");
    const source = response ? request.response! : JSON.stringify(request.body, null, 2);
    const packet = response ? parseJson(source) : request.body;
    expand.hidden = collapse.hidden = packet === null || typeof packet !== "object";
    copySource = packet === undefined ? undefined : source;
    copy.hidden = copySource === undefined;
    viewer.render(<RawPayload key={requestNumber.selectedIndex} source={source} packet={packet} treeView={treeView} treeVersion={version} />);
  }
  display();
  requestNumber.addEventListener("change", () => setTreeView("default"));
  panel.content.append(controls, provider, payload);
  panel.show();
  return panel.close;
}
