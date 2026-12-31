import { Button, Select } from "@fluentui/react-components";
import { FullScreenMaximizeRegular, ZoomInRegular, ZoomOutRegular } from "@fluentui/react-icons";
import cytoscape, { type Core, type StylesheetStyle } from "cytoscape";
import { projectForestDiscovery, type ConversationLink } from "../../../research/discovery/projection";
import type { PassageAnchorV1 } from "../../../shared/forest-contracts";
import { mountFluentSurface, observeAppearance } from "../../components/fluent/theme";
import { element } from "../elements";
import type { ForestSession, ForestWorkbenchApi } from "../../../shared/host-contracts";
import { resourcePathLabel } from "../resource-path";
import { layoutMindMap } from "./mind-map-layout";
import type { Visit } from "./panel";

export interface MindMapOptions {
  toolbar: HTMLElement;
  current?(): string | undefined;
  session(): ForestSession;
  host: Pick<ForestWorkbenchApi, "cheatsheetLinks">;
}

function fitGraph(graph: Core) {
  const nodes = graph.nodes();
  if (!nodes.length) return;
  // Let the branches fill both a narrow dock and a wide detached window.
  let width = 1, height = 1;
  nodes.forEach(node => {
    width = Math.max(width, node.data("x"));
    height = Math.max(height, node.data("y"));
  });
  const scaleX = Math.max(1, graph.width() - 80) / width;
  const scaleY = Math.max(1, graph.height() - 80) / height;
  const zoom = Math.max(graph.minZoom(), Math.min(1.3, scaleX, scaleY));
  const stretchX = Math.min(2.8, scaleX / zoom);
  const stretchY = Math.min(2, scaleY / zoom);
  graph.batch(() => {
    nodes.positions(node => ({ x: node.data("x") * stretchX, y: node.data("y") * stretchY }));
    graph.zoom(zoom);
    graph.center();
  });
}

function graphStyle(style: CSSStyleDeclaration): StylesheetStyle[] {
  const palette = style.colorScheme === "dark"
    ? ["#ab9bff", "#85adfc", "#68cec0", "#efae85", "#ce98ed", "#859eff"]
    : ["#7052cf", "#316eb6", "#0b847c", "#ae5d25", "#994cae", "#515ec0"];
  const tones: StylesheetStyle[] = palette.map((color, index) => ({
    selector: "node[tone = " + index + "]", style: { "background-color": color, "underlay-color": color, "border-color": color },
  }));
  return [
    { selector: "node", style: {
      width: "data(size)", height: "data(size)", "underlay-shape": "ellipse",
      "underlay-opacity": 0.12, "underlay-padding": 7, "border-width": 3, "border-opacity": 0.23,
    } },
    ...tones,
    { selector: "node[size < 10]", style: { "border-width": 0, "underlay-opacity": 0 } },
    { selector: "node:active, node:grabbed, node.highlight", style: { "underlay-opacity": 0.3, "underlay-padding": 9 } },
    { selector: ".missing", style: { opacity: 0.5 } },
    { selector: "edge", style: { width: 1.2, "curve-style": "bezier", "line-opacity": 0.68,
      "line-color": style.colorScheme === "dark" ? "#818ac3" : "#7680ab" } },
    { selector: "edge[?twig]", style: { width: 0.9, "line-opacity": 0.48 } },
    { selector: "edge.highlight", style: { width: 2, "line-opacity": 1, "target-arrow-shape": "triangle",
      "target-arrow-color": style.getPropertyValue("--accent").trim() } },
  ];
}

type Destination = {
  id: string; label: string; target: string; disabled: boolean; description?: string; anchor?: PassageAnchorV1;
};

export function mountMindMap(content: HTMLElement, options: MindMapOptions, visit: Visit) {
  const toolbar = element("div");
  const error = element("p", "discovery-error");
  error.setAttribute("role", "alert");
  const output = element("div", "discovery-map-output");
  const canvas = element("div", "discovery-canvas");
  canvas.setAttribute("aria-hidden", "true");
  const status = element("p", "discovery-status");
  status.setAttribute("role", "status");
  const zoomHint = element("p", "discovery-zoom-hint", "Zoom in for all labels, or use the node and relationship list.");
  const frame = element("div", "discovery-map-frame");
  const labels = element("div", "discovery-map-labels");
  labels.setAttribute("aria-hidden", "true");
  frame.append(canvas, labels);
  const list = element("details", "discovery-map-list");
  const listHeading = element("summary");
  const totals = element("span", "discovery-map-totals");
  listHeading.append(element("span", "", "Nodes and relationships"), totals);
  const listRows = element("div");
  list.append(listHeading, listRows);
  let focusNode: string | undefined;
  let refreshLabels = () => {};
  zoomHint.hidden = true;
  output.append(frame, zoomHint, list, status);
  content.append(toolbar, error, output);
  const controls = mountFluentSurface(toolbar, "discovery-controls");
  let graph: Core | undefined;
  let graphDocument: Document | undefined;
  let filter = "";
  let autoFit = true;
  function fit() {
    if (graph) fitGraph(graph);
    autoFit = true;
  }
  let destinations: Destination[] = [];
  let linked: ConversationLink[] = [];
  let signature: string | undefined;
  const zoom = (factor: number) => {
    autoFit = false;
    graph?.zoom({ level: graph.zoom() * factor, renderedPosition: { x: graph.width() / 2, y: graph.height() / 2 } });
  };
  const appearance = () => graphStyle(options.toolbar.ownerDocument.defaultView!.getComputedStyle(options.toolbar));
  const releaseAppearance = observeAppearance(() => graph?.style(appearance()).update());

  function paintControls() {
    const empty = !destinations.length;
    controls.render(<>
      <Select size="small" aria-label="Mind map filter" value={filter} onChange={(_, data) => { filter = data.value; render(); }}>
        <option value="">All nodes</option>
        <option value="pdf">PDF</option>
        <option value="markdown">Markdown</option>
        <option value="image">Images</option>
        <option value="chat">Conversations</option>
      </Select>
      <div className="discovery-zoom" role="group" aria-label="Graph zoom">
        <Button size="small" appearance="subtle" aria-label="Zoom out" data-icon-tooltip="Zoom out" icon={<ZoomOutRegular />} disabled={empty} onClick={() => zoom(0.8)} />
        <Button size="small" appearance="subtle" aria-label="Zoom in" data-icon-tooltip="Zoom in" icon={<ZoomInRegular />} disabled={empty} onClick={() => zoom(1.25)} />
        <Button size="small" appearance="subtle" aria-label="Fit graph" data-icon-tooltip="Fit graph" icon={<FullScreenMaximizeRegular />} disabled={empty}
          onClick={fit} />
      </div>
      <Select className="discovery-destinations" size="small" aria-label="Mind map navigation" value="" disabled={empty}
        onChange={(_, data) => {
          const destination = destinations.find(({ id }) => id === data.value);
          if (destination && !destination.disabled) visit(destination.target, destination.anchor);
        }}>
        <option value="">Go to node or relationship…</option>
        {destinations.map(({ id, label, disabled, description }) =>
          <option key={id} value={id} disabled={disabled} aria-description={description}>{label}</option>)}
      </Select>
    </>);
  }

  function render(projection = projectForestDiscovery(options.session())) {
    if (!canvas.clientWidth || !canvas.clientHeight) return;
    const { nodes, edges } = projection.graph(linked);
    const nextSignature = JSON.stringify([filter, nodes, edges]);
    if (nextSignature === signature) {
      if (graphDocument !== canvas.ownerDocument) {
        // Rebind the renderer's input listeners when Dockview moves the canvas to another window.
        graph?.mount(canvas);
        graphDocument = canvas.ownerDocument;
      }
      const refit = autoFit;
      graph?.resize();
      if (refit) fit();
      refreshLabels();
      return;
    }
    signature = nextSignature;
    const visible = nodes.filter(node => !filter || filter === node.kind);
    const ids = new Set(visible.map(node => node.id));
    const filteredEdges = edges.filter(edge => ids.has(edge.source) && ids.has(edge.target));
    const byId = new Map(nodes.map(node => [node.id, node]));
    const labelFor = (id: string) => {
      const node = byId.get(id)!;
      return node.kind === "chat" ? node.label : resourcePathLabel(node.label);
    };
    const relationships = new Map<string, string[]>();
    const describe = (edge: typeof edges[number]) => edge.label + " · " + labelFor(edge.source) + " → " + labelFor(edge.target);
    for (const edge of edges) {
      const description = describe(edge);
      for (const id of [edge.source, edge.target]) {
        const descriptions = relationships.get(id) ?? [];
        descriptions.push(description);
        relationships.set(id, descriptions);
      }
    }
    const edgeDisabled = (edge: typeof edges[number]) => !!byId.get(edge.anchor ? edge.source : edge.target)?.unavailable;
    destinations = [
      ...visible.map(node => ({
        id: node.id, target: node.id, disabled: node.unavailable,
        label: labelFor(node.id) + (node.unavailable ? " (unavailable)" : ""), description: relationships.get(node.id)?.join(". "),
      })),
      ...filteredEdges.map((edge, index) => ({
        id: "edge-" + index, label: describe(edge), target: edge.target, anchor: edge.anchor, disabled: edgeDisabled(edge),
      })),
    ];
    function listDestinations() {
      listRows.replaceChildren();
      if (!list.open) return;
      for (const destination of destinations) {
        const button = element("button", "wb-button", destination.label);
        button.disabled = destination.disabled;
        button.type = "button";
        button.addEventListener("focus", () => { focusNode = destination.target; refreshLabels(); });
        button.addEventListener("blur", () => { focusNode = undefined; refreshLabels(); });
        button.addEventListener("click", () => visit(destination.target, destination.anchor));
        listRows.append(button);
      }
    }
    totals.textContent = visible.length + (visible.length === 1 ? " node" : " nodes") + " · "
      + filteredEdges.length + (filteredEdges.length === 1 ? " link" : " links");
    list.hidden = !destinations.length;
    list.ontoggle = listDestinations;
    listDestinations();
    paintControls();
    status.textContent = visible.length ? "" : "No nodes match the current filter.";
    graph?.destroy();
    graphDocument = canvas.ownerDocument;
    const points = layoutMindMap(visible, filteredEdges);
    const map = graph = cytoscape({
      container: canvas, minZoom: 0.02, maxZoom: 3,
      elements: [
        ...visible.map(node => ({ data: { id: node.id, label: node.label, ...points.get(node.id) }, classes: node.unavailable ? "missing" : node.kind })),
        ...filteredEdges.map((edge, index) => ({ data: { ...edge, id: "edge-" + index, twig: points.get(edge.target)!.size < 10 } })),
      ],
      layout: { name: "preset", fit: false },
      style: appearance(),
    });
    fit();
    // Draw labels at screen size once, independent of zoom. Keep full names available on focus.
    const ordered = [...points.keys()].sort((a, b) => points.get(b)!.size - points.get(a)!.size);
    const measure = canvas.ownerDocument.createElement("canvas").getContext("2d")!;
    measure.font = "13px " + graphDocument.defaultView!.getComputedStyle(labels).fontFamily;
    let hover: string | undefined;
    let scheduled = false;
    const updateLabels = () => {
      scheduled = false;
      if (map !== graph || map.destroyed()) return;
      const overview = map.zoom() < 0.75;
      zoomHint.hidden = !overview || visible.length < 9;
      labels.replaceChildren();
      const priority = [hover, focusNode, options.current?.()].filter((id): id is string => !!id);
      const candidates = new Set([...priority, ...ordered]);
      const w = canvas.clientWidth, h = canvas.clientHeight;
      const boxes: { left: number; right: number; top: number }[] = [];
      for (const id of candidates) {
        const point = points.get(id);
        if (!point || (visible.length > 10 && point.size < 10 && map.zoom() < 1.45 && !priority.includes(id))) continue;
        const node = map.getElementById(id);
        const { x, y } = node.renderedPosition();
        if (x < 0 || x > w || y < 0 || y > h) continue;
        const text = hover === id || focusNode === id ? labelFor(id) : point.caption;
        const width = Math.min(186, w - 8, Math.ceil(measure.measureText(text).width) + 12);
        const left = Math.min(w - width - 4, Math.max(4, x - width / 2));
        const offset = point.size * map.zoom() / 2 + 3;
        const top = Math.max(0, y + offset + 21 > h ? y - offset - 20 : y + offset);
        if (boxes.some(box => box.right + 4 > left && box.left < left + width + 4 && Math.abs(box.top - top) < 22)) continue;
        const label = element("span", node.hasClass("missing") ? "unavailable" : "", text);
        label.title = byId.get(id)!.label;
        if (!node.hasClass("missing")) label.addEventListener("click", () => visit(id));
        Object.assign(label.style, { left: left + "px", top: top + "px", width: width + "px" });
        labels.append(label);
        boxes.push({ left, right: left + width, top });
        if (boxes.length === (overview ? 8 : 100)) break;
      }
    };
    refreshLabels = () => {
      if (scheduled) return;
      scheduled = true;
      (canvas.ownerDocument.defaultView ?? window).requestAnimationFrame(updateLabels);
    };
    updateLabels();
    map.on("dragpan scrollzoom pinchzoom drag", () => { autoFit = false; });
    map.on("zoom pan resize position", refreshLabels);
    map.on("mouseover mouseout", "node, edge", event => {
      const active = event.type === "mouseover";
      event.target.toggleClass("highlight", active);
      hover = active && event.target.isNode() ? event.target.id() : undefined;
      refreshLabels();
    });
    map.on("tap", "node", event => { if (!event.target.hasClass("missing")) visit(event.target.id()); });
    map.on("tap", "edge", event => {
      const edge = filteredEdges[Number(event.target.id().slice(5))];
      if (edge && !edgeDisabled(edge)) visit(edge.target, edge.anchor);
    });
  }

  let disposed = false;
  let previousLinks: string | undefined;
  let request = 0;
  function refresh() {
    const session = options.session();
    const projection = projectForestDiscovery(session);
    render(projection);
    const nextLinks = JSON.stringify([projection.markdownFiles.map(file => [file.id, file.revision]), session.chats.map(chat => chat.id)]);
    if (nextLinks === previousLinks) return;
    previousLinks = nextLinks;
    const version = ++request;
    void options.host.cheatsheetLinks().then(result => {
      if (disposed || version !== request) return;
      linked = result;
      error.textContent = "";
      render();
    }).catch(reason => {
      if (disposed || version !== request) return;
      previousLinks = undefined;
      error.textContent = reason instanceof Error ? reason.message : String(reason);
    });
  }

  paintControls();
  const resize = new ResizeObserver(() => render());
  resize.observe(canvas);
  return {
    refresh,
    onShow() { controls.refresh(); refresh(); },
    dispose() {
      disposed = true;
      resize.disconnect();
      releaseAppearance();
      controls.dispose();
      graph?.destroy();
    },
  };
}
