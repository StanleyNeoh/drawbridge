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

function graphStyles(panel: HTMLElement): cytoscape.StylesheetJson {
  const palette = getComputedStyle(panel);
  const color = (name: string) => palette.getPropertyValue(name).trim();
  return [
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
      "background-color": color("--wb-chat-bg"),
      "border-width": 1,
      "border-color": color("--wb-chat-ink"),
      color: color("--wb-chat-ink"),
    } },
    { selector: "node.pdf", style: {
      "background-color": color("--wb-pdf-bg"),
      "border-color": color("--wb-pdf-ink"),
      color: color("--wb-pdf-ink"),
    } },
    { selector: "node.markdown", style: {
      "background-color": color("--wb-md-bg"),
      "border-color": color("--wb-md-ink"),
      color: color("--wb-md-ink"),
    } },
    { selector: "node:active", style: { "overlay-opacity": 0.05 } },
    { selector: "edge", style: {
      label: "data(label)",
      width: 1.5,
      "curve-style": "bezier",
      "line-color": color("--muted"),
      "target-arrow-color": color("--muted"),
      "target-arrow-shape": "triangle",
      "font-family": "Segoe UI, sans-serif",
      "font-size": 11,
      color: color("--ink"),
      "text-background-color": color("--canvas"),
      "text-background-opacity": 1,
      "text-background-padding": "3px",
    } },
  ];
}

export function createGraphPanel(openNode: (id: string) => void) {
  const panel = element("section", "wb-panel wb-map-panel");
  panel.setAttribute("aria-label", "Mind map");
  const stage = element("div", "wb-graph-stage");
  const canvas = element("div", "wb-graph-canvas");
  canvas.setAttribute("aria-hidden", "true");
  let graph: Core | undefined;
  let renderedTheme = document.documentElement.dataset.theme;

  function refreshTheme() {
    const currentTheme = document.documentElement.dataset.theme;
    if (graph && panel.isConnected && renderedTheme !== currentTheme) {
      graph.style(graphStyles(panel));
      renderedTheme = currentTheme;
    }
  }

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
  zoomOut.title = "Zoom out of mind map";
  zoomOut.setAttribute("aria-label", "Zoom out of mind map");
  const zoomIn = button("+", () => zoom(1.25));
  zoomIn.title = "Zoom into mind map";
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
      refreshTheme();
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
      style: graphStyles(panel),
    });
    renderedTheme = document.documentElement.dataset.theme;
    graph.on("tap", "node", (event) => openNode(event.target.id()));
  });
  resize.observe(canvas);
  const themeChanges = new MutationObserver(refreshTheme);
  themeChanges.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
  return {
    element: panel,
    dispose() {
      resize.disconnect();
      themeChanges.disconnect();
      graph?.destroy();
    },
  };
}
