import cytoscape, { type Core, type ElementDefinition } from "cytoscape";
import { button, element } from "./elements";
import { forestNodes, nodeById, type ForestNode } from "./forest";

const nodeType = { pdf: "PDF", chat: "Chat", markdown: "Markdown" };

const graphElements: ElementDefinition[] = forestNodes.flatMap((node) => {
  const item: ElementDefinition = {
    data: { id: node.id, label: node.graphLabel },
    position: node.position,
    classes: node.kind,
  };
  if (node.kind === "pdf") return [item];
  return [item, {
    data: {
      id: `edge-${node.id}`,
      source: node.link.target,
      target: node.id,
      label: node.link.relation,
    },
  }];
});

function describeRelationships(node: ForestNode) {
  const descriptions = [];
  if (node.kind !== "pdf") {
    const source = nodeById.get(node.link.target)!;
    descriptions.push(`${node.link.relation} from ${source.title}.`);
  }
  for (const target of forestNodes) {
    if (target.kind !== "pdf" && target.link.target === node.id) {
      descriptions.push(`${target.link.relation} to ${target.title}.`);
    }
  }
  return descriptions.join(" ");
}

export function createGraphPanel(openNode: (id: string) => void) {
  const panel = element("section", "wb-panel wb-map-panel");
  panel.setAttribute("aria-label", "Mind map");
  const stage = element("div", "wb-graph-stage");
  const canvas = element("div", "wb-graph-canvas");
  canvas.setAttribute("aria-hidden", "true");
  let graph: Core | undefined;

  function zoom(factor: number) {
    if (!graph) return;
    graph.zoom({
      level: graph.zoom() * factor,
      renderedPosition: { x: graph.width() / 2, y: graph.height() / 2 },
    });
  }

  const header = element("header", "wb-panel-bar");
  const controls = element("div", "wb-actions");
  const zoomOut = button("−", () => zoom(0.8));
  zoomOut.setAttribute("aria-label", "Zoom out of mind map");
  const zoomIn = button("+", () => zoom(1.25));
  zoomIn.setAttribute("aria-label", "Zoom into mind map");
  controls.append(zoomOut, zoomIn, button("Fit", () => graph?.fit(undefined, 20)));
  header.append(element("h2", "wb-bar-title", "Mind map"), controls);
  stage.append(canvas);

  const links = element("nav", "wb-graph-links");
  links.setAttribute("aria-label", "Mind map nodes");
  for (const node of forestNodes) {
    const row = button(node.title, () => openNode(node.id), `wb-graph-link wb-${node.kind}`);
    row.setAttribute("aria-label", `${nodeType[node.kind]} ${node.title}`);
    row.setAttribute("aria-description", describeRelationships(node));
    row.prepend(element("span", "wb-kind", nodeType[node.kind]));
    links.append(row);
  }
  panel.append(header, stage, links);

  const resize = new ResizeObserver(() => {
    if (canvas.clientWidth === 0 || canvas.clientHeight === 0) return;
    if (graph) {
      graph.resize();
      graph.fit(undefined, 20);
      return;
    }

    graph = cytoscape({
      container: canvas,
      elements: graphElements,
      layout: { name: "preset", padding: 20 },
      autoungrabify: true,
      boxSelectionEnabled: false,
      minZoom: 0.26,
      maxZoom: 2,
      style: [
        { selector: "node", style: {
          label: "data(label)",
          width: 140,
          height: 37,
          shape: "round-rectangle",
          "font-size": 12,
          "font-family": "Segoe UI, sans-serif",
          "font-weight": 600,
          "text-valign": "center",
          "text-halign": "center",
          "background-color": "#e7edf9",
          "border-width": 1,
          "border-color": "#8499bf",
          color: "#243956",
        } },
        { selector: "node.pdf", style: {
          "background-color": "#faeae7",
          "border-color": "#b66a5d",
          color: "#783e36",
        } },
        { selector: "node.markdown", style: {
          "background-color": "#e8f2ec",
          "border-color": "#679480",
          color: "#305a48",
        } },
        { selector: "node:active", style: { "overlay-opacity": 0.05 } },
        { selector: "edge", style: {
          label: "data(label)",
          width: 1.5,
          "curve-style": "bezier",
          "line-color": "#7e8ba0",
          "target-arrow-color": "#7e8ba0",
          "target-arrow-shape": "triangle",
          "font-family": "Segoe UI, sans-serif",
          "font-size": 11,
          color: "#495971",
          "text-background-color": "#f6f8fc",
          "text-background-opacity": 1,
          "text-background-padding": "3px",
        } },
      ],
    });
    graph.on("tap", "node", (event) => openNode(event.target.id()));
  });
  resize.observe(canvas);
  return {
    element: panel,
    dispose() {
      resize.disconnect();
      graph?.destroy();
    },
  };
}
