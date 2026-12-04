import { useLayoutEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { BracesIcon, ChevronsDownUpIcon, ChevronsUpDownIcon, CodeXmlIcon, CopyIcon } from "lucide-react";
import { renderResearchPreview } from "../markdown/preview";
import { button, element } from "../workbench/elements";
import { workbenchPanel } from "../workbench/workbench-panel";
import { jsonFragments } from "./text-fragments";
import "./raw-text.css";

export function parseJson(source: string): unknown {
  try { return JSON.parse(source); }
  catch { return undefined; }
}

function preview(value: string) {
  const limit = 88;
  const characters = Array.from(value.slice(0, limit * 2));
  return JSON.stringify(characters.slice(0, limit).join("")) + (characters.length > limit ? "…" : "");
}

function openViewer(trigger: HTMLElement, title: string, render: React.ReactNode) {
  const panel = workbenchPanel(trigger, { title, onClose: () => viewer.unmount() });
  const content = element("div");
  const viewer = createRoot(content);
  panel.content.append(content);
  viewer.render(render);
  panel.show();
}

function PrettyText({ text }: { text: string }) {
  const target = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const article = target.current!;
    const fragments = jsonFragments(text);
    if (!fragments.length) {
      renderResearchPreview(article, text);
      return;
    }
    const marker = "DrawbridgeJson" + crypto.randomUUID().replaceAll("-", "");
    let offset = 0;
    let markdown = "";
    for (const [index, fragment] of fragments.entries()) {
      markdown += text.slice(offset, fragment.from) + marker + index + "End";
      offset = fragment.to;
    }
    renderResearchPreview(article, markdown + text.slice(offset));
    const owner = article.ownerDocument;
    const walker = owner.createTreeWalker(article, NodeFilter.SHOW_TEXT);
    const nodes: Text[] = [];
    while (walker.nextNode()) nodes.push(walker.currentNode as Text);
    for (const node of nodes) {
      const expression = new RegExp(marker + "(\\d+)End", "g");
      const parts = [...node.data.matchAll(expression)];
      if (!parts.length) continue;
      const content = owner.createDocumentFragment();
      let start = 0;
      for (const match of parts) {
        const { from, to, value } = fragments[Number(match[1])];
        const source = text.slice(from, to);
        const caption = Array.isArray(value) ? `JSON array (${value.length})` : `JSON object (${Object.keys(value).length})`;
        const compact = source.trim().replace(/\s+/g, " ");
        const excerpt = compact.length > 64 ? compact.slice(0, 61) + "…" : compact;
        const link = button(excerpt, () => openViewer(link, "JSON viewer", <JsonViewer data={value} source={source} />), "wb-raw-inspect");
        link.setAttribute("aria-label", caption);
        link.setAttribute("aria-description", excerpt);
        link.setAttribute("aria-haspopup", "dialog");
        content.append(node.data.slice(start, match.index), link);
        start = match.index + match[0].length;
      }
      content.append(node.data.slice(start));
      node.replaceWith(content);
    }
  }, [text]);
  return <div ref={target} className="md-preview" />;
}

export function TextViewer({ text }: { text: string }) {
  const [raw, setRaw] = useState(false);
  return <section className="wb-text-contents" aria-label="Text">
    <div className="wb-raw-toolbar"><button type="button" onClick={() => setRaw(!raw)}>{raw ? "Pretty text" : "Raw text"}</button></div>
    {raw ? <pre className="wb-verbatim">{text}</pre> : <PrettyText text={text} />}
  </section>;
}

type Expansion = "default" | "expanded" | "collapsed";

function JsonNode({ name, value, depth, expansion }: { name?: string; value: unknown; depth: number; expansion: Expansion }) {
  const initiallyOpen = expansion === "expanded" || (depth === 0 && expansion === "default");
  const [visited, setVisited] = useState(initiallyOpen);
  const key = name === undefined ? null : <span className="wb-json-key">{JSON.stringify(name)}: </span>;
  if (value !== null && typeof value === "object") {
    const entries = Object.entries(value);
    const array = Array.isArray(value);
    return <details open={initiallyOpen} className="wb-json-node" onToggle={event => {
      if (event.currentTarget.open) setVisited(true);
    }}>
      <summary>{key}{array ? "[ ]" : "{ }"} <span className="wb-json-count">{entries.length}</span></summary>
      {visited && <div className="wb-json-children">{entries.map(([key, child]) =>
        <JsonNode key={key} name={key} value={child} depth={depth + 1} expansion={expansion} />)}</div>}
    </details>;
  }
  return <div className="wb-json-value">{key}
    {typeof value === "string"
      ? <button className="wb-raw-inspect" type="button" aria-haspopup="dialog" aria-label={"Inspect text: " + preview(value)}
        onClick={event => openViewer(event.currentTarget, "Text viewer", <TextViewer text={value} />)}>{preview(value)}</button>
      : JSON.stringify(value)}
  </div>;
}

export function JsonViewer({ data, source = JSON.stringify(data, null, 2) }: { data: unknown; source?: string }) {
  const [raw, setRaw] = useState(false);
  const [tree, setTree] = useState<{ expansion: Expansion; version: number }>({ expansion: "default", version: 0 });
  const [copied, setCopied] = useState("");
  function expand(expansion: Expansion) { setTree(previous => ({ expansion, version: previous.version + 1 })); }
  async function copy(owner: Document) {
    try { await owner.defaultView!.navigator.clipboard.writeText(source); setCopied("Copied."); }
    catch { setCopied("Could not copy JSON."); }
  }
  return <section className="wb-text-contents wb-json-viewer" aria-label="JSON viewer">
    <div className="wb-raw-toolbar">
      <button type="button" className="wb-button wb-icon-button" aria-label={raw ? "Structured JSON" : "Raw JSON"}
        data-icon-tooltip={raw ? "Structured JSON" : "Raw JSON"} onClick={() => setRaw(!raw)}>
        {raw ? <BracesIcon size={17} aria-hidden="true" /> : <CodeXmlIcon size={17} aria-hidden="true" />}
      </button>
      {!raw && data !== null && typeof data === "object" && <>
        <button type="button" className="wb-button wb-icon-button" aria-label="Expand all" data-icon-tooltip="Expand all"
          onClick={() => expand("expanded")}><ChevronsUpDownIcon size={17} aria-hidden="true" /></button>
        <button type="button" className="wb-button wb-icon-button" aria-label="Collapse all" data-icon-tooltip="Collapse all"
          onClick={() => expand("collapsed")}><ChevronsDownUpIcon size={17} aria-hidden="true" /></button>
      </>}
      <button type="button" className="wb-button wb-icon-button" aria-label="Copy JSON source" data-icon-tooltip="Copy JSON source"
        onClick={event => void copy(event.currentTarget.ownerDocument)}><CopyIcon size={17} aria-hidden="true" /></button>
      <output role="status">{copied}</output>
    </div>
    <div hidden={raw} className="wb-json-tree" role="group" aria-label="Payload JSON">
      <JsonNode key={tree.version} value={data} depth={0} expansion={tree.expansion} />
    </div>
    {raw && <pre className="wb-verbatim">{source}</pre>}
  </section>;
}

export function mountJsonViewer(container: HTMLElement, data: unknown, source?: string) {
  const root = createRoot(container);
  root.render(<JsonViewer data={data} source={source} />);
  return () => root.unmount();
}
