import cytoscape, { type Core } from "cytoscape";
import { button, element, iconButton } from "../elements";
import type { ForestSession, ForestWorkbenchApi } from "../../chat/conversation";
import type { PassageAnchorV1 } from "../../../shared/forest-contracts";
import { forestGraph, type Link } from "../../../research/discovery/index-data";
import "./panel.css";

interface Controls {
  toolbar: HTMLElement; workspace: HTMLElement; host: ForestWorkbenchApi;
  session(): ForestSession; current(): string | undefined; open(id: string): void; jump(anchor: PassageAnchorV1): void;
  refresh(): Promise<void>;
}

function select(label: string, options: [string, string][]) {
  const control = element("select");
  control.setAttribute("aria-label", label);
  for (const [value, title] of options) {
    const option = element("option", undefined, title);
    option.value = value;
    control.append(option);
  }
  return control;
}

function placeGraph(graph: Core) {
  const separate = graph.nodes().filter(node => node.degree() === 0);
  const connected = graph.elements().not(separate);
  if (connected.length) {
    connected.layout({ name: "breadthfirst", directed: true, nodeDimensionsIncludeLabels: true, spacingFactor: 1.15, fit: false }).run();
  }
  if (separate.length) {
    const bounds = connected.boundingBox();
    const columns = Math.ceil(Math.sqrt(separate.length));
    const rows = Math.ceil(separate.length / columns);
    separate.layout({ name: "grid", cols: columns, nodeDimensionsIncludeLabels: true, fit: false, boundingBox: {
      x1: connected.length ? bounds.x1 : 0, y1: connected.length ? bounds.y2 + 20 : 0,
      w: columns * 136, h: rows * 58,
    } }).run();
  }
  graph.fit(undefined, 24);
}

function graphLabel(label: string) {
  const characters = Array.from(label);
  return characters.length <= 48 ? label : `${characters.slice(0, 26).join("")}…${characters.slice(-20).join("")}`;
}

export function mountDiscovery(options: Controls) {
  function show(view: "Search" | "Library" | "Mind map") {
    const dialog = element("dialog", "db-discovery");
    dialog.setAttribute("aria-label", view);
    const header = element("header");
    const close = button("×", () => dialog.close());
    close.setAttribute("aria-label", "Close " + view);
    close.title = "Close";
    header.append(element("h2", undefined, view), close);
    const controls = element("div", "discovery-controls");
    const output = element("div", "discovery-results");
    const error = element("p", "discovery-error");
    error.setAttribute("role", "alert");
    dialog.append(header, controls, error, output);
    options.workspace.append(dialog);
    let graph: Core | undefined;
    dialog.addEventListener("close", () => { graph?.destroy(); dialog.remove(); }, { once: true });
    const visit = (id: string, anchor?: PassageAnchorV1) => {
      dialog.close();
      if (anchor) options.jump(anchor);
      else options.open(id);
    };
    const report = (reason: unknown) => { error.textContent = reason instanceof Error ? reason.message : String(reason); };
    dialog.showModal();
    if (view === "Search") {
      const session = options.session();
      const query = element("input");
      query.type = "search"; query.placeholder = "Search the forest"; query.setAttribute("aria-label", query.placeholder);
      const currentId = options.current();
      const currentChat = session.chats.find(chat => chat.id === currentId);
      const currentTree = session.forest.trees.find(tree => tree.id === currentChat?.treeId);
      const current = currentTree?.root.kind !== "chat" && currentTree?.root.resourceId || currentId;
      const files = select("Search scope", [
        ["", "All forest"],
        ...(session.forest.resources.some(file => file.resourceId === current) ? [["current", "Current resource"] as [string, string]] : []),
        ...session.forest.resources.map(file => [file.resourceId, file.relativePath] as [string, string]),
      ]);
      const classes = select("Match type", ["", "Tree title", "Chat title", "Opening question", "Question", "Answer", "Excerpt"]
        .map(value => [value, value || "All match types"]));
      const unavailable = element("input"); unavailable.type = "checkbox";
      const label = element("label"); label.append(unavailable, "Unavailable sources");
      controls.append(query, files, classes, label, button("Organize library", () => { dialog.close(); show("Library"); }));
      let request = 0;
      let debounce: ReturnType<typeof setTimeout>;
      const render = async () => {
        const version = ++request;
        const value = query.value;
        error.textContent = "";
        const results = await options.host.search(value, (files.value === "current" ? current : files.value) ?? "", classes.value, unavailable.checked)
          .catch(reason => { if (version === request) report(reason); return []; });
        if (version !== request || !dialog.open) return;
        output.replaceChildren();
        if (!results.length && value.trim() && !error.textContent) output.textContent = "No matches.";
        const groups = new Map<string, HTMLDetailsElement>();
        for (const match of results) {
          let group = groups.get(match.treeId);
          if (!group) {
            group = element("details"); group.open = true;
            const title = session.forest.trees.find(tree => tree.id === match.treeId)?.title ?? "Tree";
            group.append(element("summary", undefined, title + (match.unavailable ? " · source unavailable" : "")));
            groups.set(match.treeId, group); output.append(group);
          }
          group.append(button(match.kind + " · " + match.label, () => visit(match.target,
            match.unavailable && match.anchor && "source" in match.anchor ? undefined : match.anchor), "discovery-row"));
        }
      };
      controls.addEventListener("input", () => {
        request++;
        clearTimeout(debounce);
        debounce = setTimeout(() => { void render(); }, 100);
      });
      dialog.addEventListener("close", () => clearTimeout(debounce), { once: true });
      query.focus();
      return;
    }

    if (view === "Library") {
      const render = () => {
        const session = options.session();
        output.replaceChildren();
        const groups = new Map<string, HTMLElement>([["", output]]);
        for (const tree of [...session.forest.trees].sort((a, b) => a.title.localeCompare(b.title))) {
          let parent = output as HTMLElement;
          let path = "";
          for (const folder of tree.libraryFolder?.split("/") ?? []) {
            path += "/" + folder;
            if (!groups.has(path)) {
              const group = element("details"); group.open = true;
              group.append(element("summary", undefined, folder)); parent.append(group); groups.set(path, group);
            }
            parent = groups.get(path)!;
          }
          const row = element("div", "discovery-library-row");
          const chat = session.chats.find(c => c.treeId === tree.id && c.parent?.kind !== "branch");
          const target = tree.root.kind === "chat" ? tree.root.chatId : chat?.id || tree.root.resourceId;
          const edit = button("✎", () => {
            const form = element("form", "discovery-edit");
            const title = element("input"); title.value = tree.title; title.required = true; title.maxLength = 160; title.setAttribute("aria-label", "Tree title");
            const folder = element("input"); folder.value = tree.libraryFolder ?? ""; folder.placeholder = "Library folder"; folder.setAttribute("aria-label", "Library folder");
            const submit = element("button", "wb-button", "Save"); submit.type = "submit";
            form.append(title, folder, submit, button("Cancel", render));
            form.addEventListener("submit", async event => {
              event.preventDefault(); submit.disabled = true;
              try { await options.host.organizeTree(tree.id, title.value, folder.value); await options.refresh(); render(); }
              catch (reason) { report(reason); submit.disabled = false; }
            });
            row.replaceWith(form); title.focus();
          });
          edit.setAttribute("aria-label", "Rename or move " + tree.title); edit.title = "Rename or move";
          row.append(button(tree.title, () => visit(target), "discovery-row"), edit);
          parent.append(row);
        }
        if (!session.forest.trees.length) output.append(element("p", undefined, "No saved trees."));
      };
      render();
      void options.host.prepareLibrary().then(options.refresh).then(() => { if (dialog.open && !output.querySelector("form")) render(); }).catch(report);
      return;
    }

    const filter = select("Mind map filter", [["", "All nodes"], ["pdf", "PDF"], ["markdown", "Markdown"], ["chat", "Conversations"]]);
    const zoom = (factor: number) => graph?.zoom({ level: graph.zoom() * factor, renderedPosition: { x: graph.width() / 2, y: graph.height() / 2 } });
    const scale = (title: string, glyph: string, action: () => void) => {
      const control = button(glyph, action); control.setAttribute("aria-label", title); control.title = title; return control;
    };
    controls.append(filter, scale("Zoom out", "−", () => zoom(0.8)), scale("Zoom in", "+", () => zoom(1.25)),
      scale("Fit graph", "Fit", () => graph?.fit(undefined, 24)));
    const canvas = element("div", "discovery-canvas");
    const links = select("Mind map navigation", []);
    controls.append(links);
    const zoomHint = element("p", "discovery-zoom-hint", "Zoom in to read labels.");
    output.append(canvas, zoomHint);
    let linked: Link[] = [];
    const render = () => {
      const { nodes, edges } = forestGraph(options.session(), linked);
      const visible = nodes.filter(node => !filter.value || filter.value === node.kind);
      const ids = new Set<string>(visible.map(node => node.id));
      const filteredEdges = edges.filter(edge => ids.has(edge.source) && ids.has(edge.target));
      const byId = new Map<string, typeof nodes[number]>(nodes.map(node => [node.id, node]));
      const relationships = new Map<string, string[]>();
      const describe = (edge: typeof edges[number]) => edge.label + " · " + byId.get(edge.source)?.label + " → " + byId.get(edge.target)?.label;
      for (const edge of edges) {
        const description = describe(edge);
        for (const id of [edge.source, edge.target]) {
          const descriptions = relationships.get(id) ?? [];
          descriptions.push(description);
          relationships.set(id, descriptions);
        }
      }
      links.replaceChildren(new Option("Go to node or relationship…",""));
      links.onchange = () => {
        const edge = filteredEdges.find((_, i) => links.value === "edge-" + i);
        if (edge) visit(edge.target, edge.anchor);
        else if (ids.has(links.value)) visit(links.value);
      };
      graph?.destroy();
      const palette = getComputedStyle(dialog);
      const map = graph = cytoscape({
        container: canvas, minZoom: 0.02, maxZoom: 3,
        elements: [
          ...visible.map(node => ({ data: { id: node.id, label: graphLabel(node.label) }, classes: node.unavailable ? "missing" : node.kind })),
          ...filteredEdges.map((edge, index) => ({ data: { ...edge, id: "edge-" + index } })),
        ],
        layout: { name: "preset" },
        style: [
          { selector: "node", style: {
            label: "data(label)", color: palette.color, "font-size": 12, "text-valign": "bottom", "text-margin-y": 4,
            "text-wrap": "wrap", "text-overflow-wrap": "anywhere", "text-max-width": "112px",
            "background-color": palette.getPropertyValue("--accent").trim() || "#477fcb",
          } },
          { selector: "node.label-hidden", style: { "text-opacity": 0 } },
          { selector: ".missing", style: { opacity: 0.5 } },
          { selector: "edge", style: { width: 1, "target-arrow-shape": "triangle", "curve-style": "bezier", "line-color": "#868c94", "target-arrow-color": "#868c94" } },
        ],
      });
      placeGraph(map);
      let labelsVisible: boolean | undefined;
      const updateLabels = () => {
        const visible = map.zoom() >= 0.75;
        if (visible === labelsVisible) return;
        labelsVisible = visible;
        map.nodes().toggleClass("label-hidden", !visible);
        zoomHint.hidden = visible || map.nodes().empty();
      };
      updateLabels();
      map.on("zoom", updateLabels);
      graph.on("tap", "node", event => { if (!event.target.hasClass("missing")) visit(event.target.id()); });
      graph.on("tap", "edge", event => {
        const edge = filteredEdges[Number(event.target.id().slice(5))];
        if (edge && !nodes.find(node => node.id === edge.source)?.unavailable) visit(edge.target, edge.anchor);
      });
      for (const node of visible) {
        const link = new Option(node.label + (node.unavailable ? " (unavailable)" : ""), node.id);
        const related = relationships.get(node.id);
        if (related) link.setAttribute("aria-description", related.join(". "));
        link.disabled = node.unavailable; links.append(link);
      }
      for (const [index,edge] of filteredEdges.entries()) {
        const link = new Option(describe(edge), "edge-" + index);
        link.disabled = Boolean(byId.get(edge.anchor ? edge.source : edge.target)?.unavailable);
        links.append(link);
      }
    };
    render(); filter.addEventListener("change", render);
    void options.host.cheatsheetLinks().then(result => { if (dialog.open) { linked = result; render(); } }).catch(report);
  }
  for (const [name, icon] of [["Search", "search"], ["Mind map", "graph"]] as const) {
    options.toolbar.append(iconButton(name, icon, () => show(name)));
  }
}
